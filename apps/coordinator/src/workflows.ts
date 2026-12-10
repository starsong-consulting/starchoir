import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import type { Store } from './store.ts';
import type { Workspaces } from './workspaces.ts';
import {
  MAX_WORKFLOWS, SCOPE_PRECEDENCE, renderWorkflow, sessionTarget, workflowMutation, workflowOperation,
  type Workflow, type WorkflowAuthor, type WorkflowContent, type WorkflowResult, type WorkflowScope, type WorkflowSummary, type WorkflowVersion,
} from '../../../packages/protocol/src/workflows.ts';

export class WorkflowError extends Error { constructor(public status: number, message: string) { super(message); } }
const MAX_VERSIONS = 100;

interface Row { id: string; scope: WorkflowScope; target: string; name: string; description: string; body: string; parameters: string; enabled: number; revision: number; created: number; updated: number; updatedBy: string }
interface VersionRow { workflowId: string; version: number; name: string; description: string; body: string; parameters: string; scope: WorkflowScope; target: string; enabled: number; author: string; created: number }
/** Where a session sits: the scope targets it can see. */
export interface WorkflowContext { machine: string; localId: string; name?: string; key: string; label?: string; project?: string; workspace: string }
type Draft = WorkflowContent & { id?: string; revision: number; scope: WorkflowScope; target: string; enabled: boolean };
/** An agent's save that adds, changes or removes a global workflow; commit writes it once the operator approves. */
export interface GlobalWorkflowRequest { session: string; context: WorkflowContext; workflow: WorkflowContent & { name: string }; existing: boolean; commit: () => WorkflowResult }

const workflowOf = (row: Row): Workflow => ({ id: row.id, name: row.name, description: row.description, body: row.body, parameters: JSON.parse(row.parameters), scope: row.scope, target: row.target, enabled: !!row.enabled, revision: row.revision, created: row.created, updated: row.updated, updatedBy: JSON.parse(row.updatedBy) });
const summaryOf = ({ body: _body, created: _created, ...rest }: Workflow): WorkflowSummary => rest;
const versionOf = (row: VersionRow): WorkflowVersion => ({ version: row.version, name: row.name, description: row.description, body: row.body, parameters: JSON.parse(row.parameters), scope: row.scope, target: row.target, enabled: !!row.enabled, author: JSON.parse(row.author), created: row.created });

export class Workflows {
  constructor(private store: Store, private workspaces: Workspaces, private requestGlobal: (request: GlobalWorkflowRequest) => boolean = () => false) {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS workflows(id TEXT PRIMARY KEY,scope TEXT NOT NULL,target TEXT NOT NULL,name TEXT NOT NULL,description TEXT NOT NULL,body TEXT NOT NULL,parameters TEXT NOT NULL,enabled INTEGER NOT NULL,revision INTEGER NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL,updatedBy TEXT NOT NULL,UNIQUE(scope,target,name));
      CREATE TABLE IF NOT EXISTS workflow_versions(workflowId TEXT NOT NULL,version INTEGER NOT NULL,name TEXT NOT NULL,description TEXT NOT NULL,body TEXT NOT NULL,parameters TEXT NOT NULL,scope TEXT NOT NULL,target TEXT NOT NULL,enabled INTEGER NOT NULL,author TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(workflowId,version));
    `);
  }

  context(session: string): WorkflowContext | undefined {
    const row = this.store.db.prepare('SELECT machine,localId,summary FROM sessions WHERE id=?').get(session) as { machine: string; localId: string; summary: string } | undefined;
    if (!row) return;
    const label = this.store.db.prepare('SELECT label FROM conversation_labels WHERE machine=? AND localId=?').get(row.machine, row.localId) as { label: string } | undefined;
    const project = this.store.db.prepare('SELECT projectId FROM project_assignments WHERE machine=? AND localId=?').get(row.machine, row.localId) as { projectId: string } | undefined;
    let name: string | undefined; try { name = (JSON.parse(row.summary) as { name?: string }).name || undefined; } catch { /* name is optional */ }
    return { machine: row.machine, localId: row.localId, name: name?.slice(0, 200), key: sessionTarget(row.machine, row.localId), label: label?.label, project: project?.projectId, workspace: this.workspaces.get(row) };
  }

  private visible(context: WorkflowContext, item: { scope: WorkflowScope; target: string }) {
    switch (item.scope) {
      case 'session': return item.target === context.key;
      case 'label': return !!context.label && item.target === context.label;
      case 'project': return !!context.project && item.target === context.project;
      case 'workspace': return item.target === context.workspace;
      case 'global': return true;
    }
  }

  private agentTarget(context: WorkflowContext, scope: WorkflowScope): string {
    const target = scope === 'session' ? context.key : scope === 'label' ? context.label : scope === 'project' ? context.project : scope === 'workspace' ? context.workspace : '';
    if (target === undefined) throw new WorkflowError(403, `This session has no ${scope}, so it cannot save a ${scope} workflow.`);
    return target;
  }

  private rows() { return this.store.db.prepare('SELECT * FROM workflows ORDER BY name,scope').all() as unknown as Row[]; }
  private row(id: string) { return this.store.db.prepare('SELECT * FROM workflows WHERE id=?').get(id) as Row | undefined; }

  /** All workflows, or those a session can see with narrower same-name entries marking broader ones shadowed. */
  list(context?: WorkflowContext): WorkflowSummary[] {
    const all = this.rows().map(row => summaryOf(workflowOf(row)));
    if (!context) return all;
    const items = all.filter(item => this.visible(context, item));
    const winners = this.resolve(items);
    return items.map(item => item.enabled && winners.get(item.name) !== item ? { ...item, shadowed: true } : item);
  }

  private resolve<T extends WorkflowSummary>(items: T[]) {
    const winners = new Map<string, T>();
    for (const item of items) {
      if (!item.enabled) continue;
      const current = winners.get(item.name);
      if (!current || SCOPE_PRECEDENCE[item.scope] < SCOPE_PRECEDENCE[current.scope]) winners.set(item.name, item);
    }
    return winners;
  }

  get(id: string): Workflow {
    const row = this.row(id);
    if (!row) throw new WorkflowError(404, 'Workflow not found. It may have been deleted.');
    return workflowOf(row);
  }

  versions(id: string): WorkflowVersion[] {
    this.get(id);
    return (this.store.db.prepare('SELECT * FROM workflow_versions WHERE workflowId=? ORDER BY version DESC').all(id) as unknown as VersionRow[]).map(versionOf);
  }

  private checkTarget(scope: WorkflowScope, target: string) {
    const exists = (sql: string) => !!this.store.db.prepare(sql).get(target);
    const ok = scope === 'global' ? target === ''
      : scope === 'session' ? (() => { try { const value = JSON.parse(target); return Array.isArray(value) && value.length === 2 && value.every(part => typeof part === 'string' && part.length > 0) && target === sessionTarget(value[0], value[1]); } catch { return false; } })()
      : scope === 'label' ? exists('SELECT 1 FROM labels WHERE id=?')
      : scope === 'project' ? exists('SELECT 1 FROM projects WHERE id=?')
      : this.workspaces.has(target);
    if (!ok) throw new WorkflowError(409, `The ${scope} for this workflow is no longer available. Choose another scope.`);
  }

  private write(draft: Draft, author: WorkflowAuthor): Workflow {
    return this.store.transaction(() => {
      const existing = draft.id ? this.row(draft.id) : undefined;
      if (draft.id && !existing && draft.revision > 0) throw new WorkflowError(409, 'Workflow was deleted elsewhere. Reload the library.');
      if ((existing?.revision ?? 0) !== draft.revision) throw new WorkflowError(409, 'Workflow changed elsewhere. Reload it before saving.');
      this.checkTarget(draft.scope, draft.target);
      const id = existing?.id ?? draft.id ?? randomUUID();
      if (this.store.db.prepare('SELECT 1 FROM workflows WHERE scope=? AND target=? AND name=? AND id<>?').get(draft.scope, draft.target, draft.name, id)) throw new WorkflowError(409, `A workflow named ${draft.name} already exists in that scope.`);
      if (!existing && (this.store.db.prepare('SELECT count(*) AS n FROM workflows').get() as { n: number }).n >= MAX_WORKFLOWS) throw new WorkflowError(409, `Delete an unused workflow before saving more than ${MAX_WORKFLOWS}.`);
      const now = Date.now(); const revision = draft.revision + 1; const parameters = JSON.stringify(draft.parameters); const by = JSON.stringify(author);
      this.store.db.prepare(`INSERT INTO workflows VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET scope=excluded.scope,target=excluded.target,name=excluded.name,description=excluded.description,body=excluded.body,parameters=excluded.parameters,enabled=excluded.enabled,revision=excluded.revision,updated=excluded.updated,updatedBy=excluded.updatedBy`)
        .run(id, draft.scope, draft.target, draft.name, draft.description, draft.body, parameters, draft.enabled ? 1 : 0, revision, existing?.created ?? now, now, by);
      this.store.db.prepare('INSERT INTO workflow_versions VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id, revision, draft.name, draft.description, draft.body, parameters, draft.scope, draft.target, draft.enabled ? 1 : 0, by, now);
      this.store.db.prepare('DELETE FROM workflow_versions WHERE workflowId=? AND version<=?').run(id, revision - MAX_VERSIONS);
      return workflowOf(this.row(id)!);
    });
  }

  /** Dashboard mutations. Every change except delete appends a version. */
  mutate(input: unknown): Workflow | null {
    const data = workflowMutation.parse(input); const user: WorkflowAuthor = { kind: 'user' };
    if (data.action === 'save') { const { action: _action, ...draft } = data; return this.write({ ...draft, enabled: draft.enabled ?? this.row(draft.id ?? '')?.enabled !== 0 }, user); }
    const current = this.get(data.id);
    if (data.action === 'set_enabled') return this.write({ ...current, revision: data.revision, enabled: data.enabled }, user);
    if (data.action === 'restore') {
      const version = this.store.db.prepare('SELECT * FROM workflow_versions WHERE workflowId=? AND version=?').get(data.id, data.version) as VersionRow | undefined;
      if (!version) throw new WorkflowError(404, 'That version is no longer kept.');
      const old = versionOf(version);
      return this.write({ id: data.id, revision: data.revision, name: old.name, description: old.description, body: old.body, parameters: old.parameters, scope: old.scope, target: old.target, enabled: old.enabled }, user);
    }
    this.store.transaction(() => {
      if (this.get(data.id).revision !== data.revision) throw new WorkflowError(409, 'Workflow changed elsewhere. Reload it before deleting.');
      this.store.db.prepare('DELETE FROM workflow_versions WHERE workflowId=?').run(data.id);
      this.store.db.prepare('DELETE FROM workflows WHERE id=?').run(data.id);
    });
    return null;
  }

  /** Agent tool operations for one live session. */
  apply(session: string, input: unknown): WorkflowResult {
    const parsed = workflowOperation.safeParse(input);
    if (!parsed.success) return { kind: 'error', error: 'invalid', message: parsed.error.issues[0]?.message.slice(0, 500) };
    const context = this.context(session);
    if (!context) return { kind: 'error', error: 'unavailable' };
    const op = parsed.data;
    try {
      // Disabled workflows are listed and readable so agents can update them; only the operator enables them.
      const visible = () => { const items = this.list(context); return { items, winners: this.resolve(items) }; };
      const disabled = (items: WorkflowSummary[], winners: Map<string, WorkflowSummary>) => items.filter(item => !item.enabled && !winners.has(item.name)).sort((a, b) => SCOPE_PRECEDENCE[a.scope] - SCOPE_PRECEDENCE[b.scope]);
      if (op.action === 'list') { const { items, winners } = visible(); return { kind: 'workflows', workflows: [...winners.values(), ...disabled(items, winners)] }; }
      if (op.action === 'get') {
        const { items, winners } = visible();
        const found = winners.get(op.name);
        if (!found) {
          const off = disabled(items, winners).find(item => item.name === op.name);
          if (off) return { kind: 'workflow', workflow: this.get(off.id) };
          return { kind: 'error', error: 'not_found', message: `No workflow named ${op.name} is visible to this session. Call list_workflows.` };
        }
        const item = this.get(found.id);
        const { text, missing, errors } = renderWorkflow(item.body, item.parameters, op.params ?? {});
        if (errors.length) return { kind: 'error', error: 'invalid', message: errors.join(' ').slice(0, 500) };
        return { kind: 'workflow', workflow: item, ...(missing.length ? { missing } : { rendered: text }) };
      }
      const { action: _action, id, revision, scope: requested, ...content } = op;
      const author: WorkflowAuthor = { kind: 'session', machine: context.machine, localId: context.localId, ...(context.name ? { name: context.name } : {}) };
      const existing = id ? this.row(id) : undefined;
      if (id && !existing) return { kind: 'error', error: 'not_found', message: 'No workflow with that id.' };
      const scope = requested ?? existing?.scope ?? 'session';
      const target = this.agentTarget(context, scope);
      const current = existing ?? this.store.db.prepare('SELECT * FROM workflows WHERE scope=? AND target=? AND name=?').get(scope, target, content.name) as Row | undefined;
      if (current) {
        if (!this.visible(context, current)) return { kind: 'error', error: 'denied', message: 'This session cannot see that workflow.' };
        if (existing && existing.scope !== scope) this.agentTarget(context, existing.scope);
        if (revision === undefined) return { kind: 'error', error: 'conflict', message: `A workflow named ${current.name} already exists in ${current.scope} scope. Read it with get_workflow and pass its revision to update it.` };
      }
      const draft: Draft = { ...content, parameters: content.parameters ?? (current ? JSON.parse(current.parameters) : []), id: current?.id, revision: current ? revision! : 0, scope, target, enabled: current ? !!current.enabled : true };
      const commit = (): WorkflowResult => { try { return { kind: 'saved', workflow: summaryOf(this.write(draft, author)) }; } catch (error) { return failure(error); } };
      if (scope !== 'global' && current?.scope !== 'global') return commit();
      // Global workflows reach every workspace, so the operator approves each agent change in the dashboard.
      this.checkTarget(scope, target);
      if (!this.requestGlobal({ session, context, workflow: draft, existing: !!current, commit })) return { kind: 'error', error: 'limited' };
      return { kind: 'error', error: 'approval_pending', message: 'Global workflows need the user\'s approval in the dashboard. The change is saved once approved; the request expires after 5 minutes. Check list_workflows later.' };
    } catch (error) { return failure(error); }
  }
}

function failure(error: unknown): WorkflowResult {
  if (error instanceof WorkflowError) return { kind: 'error', error: error.status === 404 ? 'not_found' : error.status === 403 ? 'denied' : 'conflict', message: error.message.slice(0, 500) };
  throw error;
}

type Respond = (res: ServerResponse, status: number, data: unknown) => void;
/** HTTP routes under /api/workflows. Returns false when the path is not a workflow route. */
export async function workflowApi(workflows: Workflows, req: IncomingMessage, res: ServerResponse, deps: {
  permit(permission: 'view' | 'admin'): void; read(limit: number): Promise<unknown>; json: Respond;
}): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://local');
  const match = /^\/api\/workflows(?:\/([0-9a-f-]{36})(\/versions)?)?$/.exec(url.pathname);
  if (!match) return false;
  const [, id, versions] = match;
  try {
    if (req.method === 'GET') {
      deps.permit('view');
      if (!id) {
        const session = url.searchParams.get('session');
        const context = session ? workflows.context(z.string().min(1).max(400).parse(session)) : undefined;
        if (session && !context) throw new WorkflowError(404, 'Session not found.');
        deps.json(res, 200, { workflows: workflows.list(context) });
      } else deps.json(res, 200, versions ? { versions: workflows.versions(id) } : { workflow: workflows.get(id) });
      return true;
    }
    if (req.method === 'POST' && !id) { deps.permit('admin'); deps.json(res, 200, { workflow: workflows.mutate(await deps.read(256 * 1024)) }); return true; }
    deps.json(res, 405, { status: 'Method not allowed.' });
  } catch (error) {
    if (error instanceof WorkflowError) deps.json(res, error.status, { status: error.message });
    else if (error instanceof z.ZodError) { const issue = error.issues[0]; deps.json(res, 400, { status: issue ? `${issue.path.join('.') || 'workflow'}: ${issue.message}` : 'Invalid workflow.' }); }
    else throw error;
  }
  return true;
}
