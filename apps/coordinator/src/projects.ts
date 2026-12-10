import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readPrivate, writePrivate } from '../../../packages/protocol/src/local.ts';
import type { Store } from './store.ts';
import { projectPlan, type Project, type ProjectAssignment, type ProjectMutation, type ProjectPlan, type ProjectState } from '../../../packages/protocol/src/projects.ts';

interface ProjectRow { id: string; parentId: string | null; name: string; description: string; revision: number; updated: number; source: Project['source']; brettoCardId: string | null; brettoListId: string | null; syncState: Project['syncState'] }
interface AssignmentRow { machine: string; localId: string; projectId: string; source: ProjectAssignment['source']; updated: number }
const projectRow = (row: ProjectRow): Project => ({ id: row.id, parentId: row.parentId, name: row.name, description: row.description, revision: row.revision, updated: row.updated, source: row.source, brettoCardId: row.brettoCardId, syncState: row.syncState });
const assignmentRow = (row: AssignmentRow): ProjectAssignment => ({ machine: row.machine, localId: row.localId, projectId: row.projectId, source: row.source, updated: row.updated });
const norm = (value: string) => value.trim().toLowerCase();

export class Projects {
  constructor(private store: Store) {}
  private tokenPath() { return join(this.store.dir, 'bretto-token'); }
  private token() { return existsSync(this.tokenPath()) ? readPrivate(this.tokenPath()).trim() : undefined; }
  private meta(key: string) { return (this.store.db.prepare('SELECT value FROM project_meta WHERE key=?').get(key) as { value: string } | undefined)?.value; }
  private setMeta(key: string, value: string) { this.store.db.prepare('INSERT INTO project_meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value); }
  private bump() { this.setMeta('revision', String(Number(this.meta('revision') ?? 0) + 1)); }
  revision() { return Number(this.meta('revision') ?? 0); }
  projects() {
    const order = JSON.parse(this.meta('order') ?? '{}') as Record<string, number>;
    return (this.store.db.prepare('SELECT * FROM projects ORDER BY lower(name),id').all() as unknown as ProjectRow[]).map(row => ({ ...projectRow(row), ...(Number.isSafeInteger(order[row.id]) && order[row.id] >= 0 ? { order: order[row.id] } : {}) }));
  }
  assignments() { return (this.store.db.prepare('SELECT * FROM project_assignments ORDER BY machine,localId').all() as unknown as AssignmentRow[]).map(assignmentRow); }
  state(): ProjectState {
    const boardId = this.meta('brettoBoardId'); const boardUrl = this.meta('brettoBoardUrl'); const lastSync = Number(this.meta('brettoLastSync') ?? 0) || undefined; const lastError = this.meta('brettoLastError') || undefined;
    return { projects: this.projects(), assignments: this.assignments(), revision: this.revision(), bretto: { configured: !!this.token(), ...(boardId ? { boardId } : {}), ...(boardUrl ? { boardUrl } : {}), ...(lastSync ? { lastSync } : {}), ...(lastError ? { lastError } : {}), ...(Number(this.meta('brettoPushed') ?? 0) ? { lastPushed: Number(this.meta('brettoPushed')) } : {}), ...(Number(this.meta('brettoPulled') ?? 0) ? { lastPulled: Number(this.meta('brettoPulled')) } : {}) } };
  }
  brettoConfig() { return { token: this.token(), boardId: this.meta('brettoBoardId'), boardUrl: this.meta('brettoBoardUrl') }; }
  setBrettoConfig(token: string | undefined, boardId: string, boardUrl: string) {
    this.store.transaction(() => { if (token !== undefined) writePrivate(this.tokenPath(), token.trim() + '\n'); this.setMeta('brettoBoardId', boardId); this.setMeta('brettoBoardUrl', boardUrl); this.setMeta('brettoLastError', ''); this.bump(); });
  }
  clearBretto() { this.store.transaction(() => { rmSync(this.tokenPath(), { force: true }); this.store.db.exec("DELETE FROM project_meta WHERE key LIKE 'bretto%'"); this.bump(); }); }
  setSyncResult(pushed: number, pulled: number, error: string) { this.store.transaction(() => { this.setMeta('brettoLastSync', String(Date.now())); this.setMeta('brettoPushed', String(pushed)); this.setMeta('brettoPulled', String(pulled)); this.setMeta('brettoLastError', error); }); }
  link(id: string, cardId: string, listId: string, syncState: Project['syncState'] = 'synced') {
    this.store.db.prepare('UPDATE projects SET brettoCardId=?,brettoListId=?,syncState=?,revision=revision+1,updated=? WHERE id=?').run(cardId, listId, syncState, Date.now(), id); this.bump();
  }
  private assertParent(id: string | null, parentId: string | null) {
    if (!parentId) return;
    if (parentId === id) throw new Error('A project cannot be its own parent');
    const rows = this.store.db.prepare('SELECT id,parentId FROM projects').all() as { id: string; parentId: string | null }[];
    const parents = new Map(rows.map(row => [row.id, row.parentId])); let current: string | null | undefined = parentId; const seen = new Set<string>();
    while (current) { if (current === id || seen.has(current)) throw new Error('Project hierarchy cycle'); seen.add(current); current = parents.get(current) ?? null; }
  }
  create(name: string, description = '', parentId: string | null = null, source: Project['source'] = 'manual') {
    this.assertParent(null, parentId); const id = randomUUID(); const now = Date.now();
    this.store.transaction(() => { this.store.db.prepare('INSERT INTO projects(id,parentId,name,description,revision,updated,source,syncState) VALUES (?,?,?,?,1,?,?,?);').run(id, parentId, name.trim(), description, now, source, 'local'); this.bump(); });
    return id;
  }
  update(id: string, changes: { name?: string; description?: string; parentId?: string | null }, source: Project['source'] = 'manual') {
    const row = this.store.db.prepare('SELECT * FROM projects WHERE id=?').get(id) as ProjectRow | undefined; if (!row) throw new Error('Project not found');
    if (changes.parentId !== undefined) this.assertParent(id, changes.parentId);
    const name = changes.name?.trim() ?? row.name; const description = changes.description ?? row.description; const parentId = changes.parentId !== undefined ? changes.parentId : row.parentId;
    this.store.transaction(() => { this.store.db.prepare("UPDATE projects SET name=?,description=?,parentId=?,revision=revision+1,updated=?,source=?,syncState='local' WHERE id=?").run(name, description, parentId, Date.now(), source, id); this.bump(); });
  }
  move(id: string, parentId: string | null, beforeId: string | null, revision: number) {
    this.store.transaction(() => {
      if (revision !== this.revision()) throw new Error('Projects changed. Try moving again.');
      const rows = this.projects(); const row = rows.find(project => project.id === id);
      if (!row || parentId && !rows.some(project => project.id === parentId)) throw new Error('Project not found');
      this.assertParent(id, parentId);
      const siblings = rows.filter(project => project.parentId === parentId && project.id !== id).sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      const index = beforeId === null ? siblings.length : siblings.findIndex(project => project.id === beforeId);
      if (index < 0) throw new Error('Move destination not found');
      siblings.splice(index, 0, row);
      const order = JSON.parse(this.meta('order') ?? '{}') as Record<string, number>;
      siblings.forEach((project, position) => { order[project.id] = position; });
      this.setMeta('order', JSON.stringify(order));
      if (row.parentId !== parentId) this.store.db.prepare("UPDATE projects SET parentId=?,revision=revision+1,updated=?,source='manual',syncState='local' WHERE id=?").run(parentId, Date.now(), id);
      this.bump();
    });
  }
  remove(id: string) {
    const row = this.store.db.prepare('SELECT * FROM projects WHERE id=?').get(id) as ProjectRow | undefined; if (!row) return false;
    this.store.transaction(() => { this.store.db.prepare('UPDATE projects SET parentId=?,revision=revision+1,updated=? WHERE parentId=?').run(row.parentId, Date.now(), id); this.store.db.prepare('DELETE FROM project_assignments WHERE projectId=?').run(id); this.store.db.prepare('DELETE FROM projects WHERE id=?').run(id); this.bump(); });
    return true;
  }
  assign(machine: string, localId: string, projectId: string | null, source: ProjectAssignment['source'] = 'manual') {
    if (projectId && !this.store.db.prepare('SELECT 1 FROM projects WHERE id=?').get(projectId)) throw new Error('Project not found');
    this.store.transaction(() => { if (projectId) this.store.db.prepare('INSERT INTO project_assignments VALUES (?,?,?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET projectId=excluded.projectId,source=excluded.source,updated=excluded.updated').run(machine, localId, projectId, source, Date.now()); else this.store.db.prepare('DELETE FROM project_assignments WHERE machine=? AND localId=?').run(machine, localId); this.bump(); });
  }
  applyPlan(raw: ProjectPlan) {
    const plan = projectPlan.parse(raw);
    if (!this.store.db.prepare('SELECT 1 FROM projects').get() && plan.projects.length > 200) throw new Error('Too many projects');
    const created: string[] = []; const updated: string[] = []; const assignments: string[] = [];
    this.store.transaction(() => {
      const existing = this.projects(); const byId = new Map(existing.map(project => [project.id, project])); const byPath = new Map(existing.map(project => [JSON.stringify([project.parentId, norm(project.name)]), project]));
      const keys = new Map<string, string>();
      for (const item of plan.projects) {
        const key = item.key ?? item.name; const parent = item.parent ? keys.get(item.parent) ?? (byId.get(item.parent)?.id ?? byPath.get(JSON.stringify([null, norm(item.parent)]))?.id ?? null) : null;
        const found = byPath.get(JSON.stringify([parent, norm(item.name)]));
        if (found) { keys.set(key, found.id); if (item.description !== undefined && item.description !== found.description) { this.store.db.prepare('UPDATE projects SET description=?,revision=revision+1,updated=? WHERE id=?').run(item.description, Date.now(), found.id); updated.push(found.id); } }
        else {
          const id = randomUUID(); const now = Date.now(); this.store.db.prepare('INSERT INTO projects(id,parentId,name,description,revision,updated,source,syncState) VALUES (?,?,?,?,1,?,?,?)').run(id, parent, item.name.trim(), item.description ?? '', now, 'llm', 'local'); keys.set(key, id); byId.set(id, { id, parentId: parent, name: item.name, description: item.description ?? '', revision: 1, updated: now, source: 'llm', brettoCardId: null, syncState: 'local' }); byPath.set(JSON.stringify([parent, norm(item.name)]), byId.get(id)!); created.push(id);
        }
      }
      for (const item of plan.assignments) {
        const projectId = keys.get(item.project) ?? byId.get(item.project)?.id ?? byPath.get(JSON.stringify([null, norm(item.project)]))?.id; if (!projectId) continue;
        if (!this.store.db.prepare('SELECT 1 FROM sessions WHERE machine=? AND localId=?').get(item.machine, item.localId)) continue;
        const current = this.store.db.prepare('SELECT source FROM project_assignments WHERE machine=? AND localId=?').get(item.machine, item.localId) as { source: string } | undefined;
        if (current?.source === 'manual') continue;
        this.store.db.prepare('INSERT INTO project_assignments VALUES (?,?,?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET projectId=excluded.projectId,source=excluded.source,updated=excluded.updated').run(item.machine, item.localId, projectId, 'llm', Date.now()); assignments.push(projectId);
      }
      this.bump();
    });
    return { created: created.length, updated: updated.length, assignments: assignments.length };
  }
  mutate(mutation: ProjectMutation) {
    if (mutation.action === 'create') return { id: this.create(mutation.name, mutation.description, mutation.parentId ?? null) };
    if (mutation.action === 'update') { this.update(mutation.id, { name: mutation.name, description: mutation.description, parentId: mutation.parentId }); return { id: mutation.id }; }
    if (mutation.action === 'delete') return { removed: this.remove(mutation.id) };
    if (mutation.action === 'move') { this.move(mutation.id, mutation.parentId, mutation.beforeId, mutation.revision); return { ok: true }; }
    if (mutation.action === 'assign') { this.assign(mutation.machine, mutation.localId, mutation.projectId); return { ok: true }; }
    if (mutation.action === 'apply') return this.applyPlan(mutation.plan);
    return { ok: true };
  }
}
