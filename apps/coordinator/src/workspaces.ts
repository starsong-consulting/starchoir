import { randomUUID } from 'node:crypto';
import { DEFAULT_WORKSPACE, type Workspace, type WorkspaceAccess, type WorkspaceRule } from '../../../packages/protocol/src/workspaces.ts';
import type { Store } from './store.ts';

type Conversation = { machine: string; localId: string };
const key = (row: Conversation) => JSON.stringify([row.machine, row.localId]);

export class Workspaces {
  constructor(private store: Store) {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE COLLATE NOCASE);
      INSERT OR IGNORE INTO workspaces VALUES ('default','Default');
      CREATE TABLE IF NOT EXISTS workspace_access(source TEXT NOT NULL,target TEXT NOT NULL,access TEXT NOT NULL,PRIMARY KEY(source,target));
      CREATE TABLE IF NOT EXISTS workspace_crosstalk(workspaceId TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS workspace_memberships(machine TEXT NOT NULL,localId TEXT NOT NULL,workspaceId TEXT NOT NULL,PRIMARY KEY(machine,localId));
      CREATE TABLE IF NOT EXISTS workspace_launches(id TEXT PRIMARY KEY,machine TEXT NOT NULL,workspaceId TEXT NOT NULL);
    `);
  }
  list(): Workspace[] {
    const enabled = this.crosstalk();
    return (this.store.db.prepare("SELECT * FROM workspaces ORDER BY id<>'default', name COLLATE NOCASE").all() as unknown as Workspace[]).map(row => enabled.has(row.id) ? { ...row, crosstalk: true } : row);
  }
  rules() { return this.store.db.prepare('SELECT * FROM workspace_access ORDER BY source,target').all() as unknown as WorkspaceRule[]; }
  setAccess(source: string, target: string, access: WorkspaceAccess | null) {
    if (access === null) this.store.db.prepare('DELETE FROM workspace_access WHERE source=? AND target=?').run(source, target);
    else this.store.db.prepare('INSERT INTO workspace_access VALUES (?,?,?) ON CONFLICT(source,target) DO UPDATE SET access=excluded.access').run(source, target, access);
  }
  /** Widens the rule from source to target so it also allows `kind`, keeping what it already allowed. */
  grantAccess(source: string, target: string, kind: 'message' | 'history' | 'file') {
    const current = (this.store.db.prepare('SELECT access FROM workspace_access WHERE source=? AND target=?').get(source, target) as { access?: WorkspaceAccess } | undefined)?.access ?? '';
    const message = kind === 'message' || current.includes('message'), files = kind === 'file' || current.includes('files'), history = files || kind === 'history' || current.startsWith('history');
    const access = (history ? ['history', files && 'files', message && 'message'] : ['message']).filter(Boolean).join('_') as WorkspaceAccess;
    this.setAccess(source, target, access);
    return access;
  }
  peerAccess(source: string) {
    const rules = new Map((this.store.db.prepare('SELECT target,access FROM workspace_access WHERE source=?').all(source) as unknown as WorkspaceRule[]).map(row => [row.target, row.access]));
    const crosstalk = this.crosstalk();
    return (target: string) => {
      const access = rules.get(target) ?? (source === target ? undefined : rules.get('*'));
      return {
        message: source === target || (access ? access.includes('message') : crosstalk.has(source) || crosstalk.has(target)),
        history: !!access?.startsWith('history'), files: !!access?.includes('files'),
      };
    };
  }
  has(id: string) { return !!this.store.db.prepare('SELECT 1 FROM workspaces WHERE id=?').get(id); }
  create(name: string) {
    if (this.list().length >= 100) return undefined;
    const id = randomUUID();
    if (this.store.db.prepare('INSERT OR IGNORE INTO workspaces VALUES (?,?)').run(id, name).changes) return { id, name };
  }
  crosstalk() { return new Set(this.store.db.prepare('SELECT workspaceId FROM workspace_crosstalk').all().map(row => row.workspaceId as string)); }
  setCrosstalk(id: string, enabled: boolean) {
    return enabled ? this.store.db.prepare('INSERT OR IGNORE INTO workspace_crosstalk VALUES (?)').run(id).changes > 0
      : this.store.db.prepare('DELETE FROM workspace_crosstalk WHERE workspaceId=?').run(id).changes > 0;
  }
  get(row: Conversation) {
    return (this.store.db.prepare('SELECT workspaceId FROM workspace_memberships WHERE machine=? AND localId=?').get(row.machine, row.localId) as { workspaceId: string } | undefined)?.workspaceId ?? DEFAULT_WORKSPACE;
  }
  snapshot() {
    const rows = this.store.db.prepare('SELECT * FROM workspace_memberships').all() as unknown as (Conversation & { workspaceId: string })[];
    const map = new Map(rows.map(row => [key(row), row.workspaceId]));
    return (row: Conversation) => map.get(key(row)) ?? DEFAULT_WORKSPACE;
  }
  assign(row: Conversation, workspace: string) {
    this.store.db.prepare('INSERT INTO workspace_memberships VALUES (?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET workspaceId=excluded.workspaceId').run(row.machine, row.localId, workspace);
  }
  inherit(source: Conversation, target: Conversation) {
    const workspace = this.get(source);
    if (workspace !== DEFAULT_WORKSPACE) this.store.db.prepare('INSERT OR IGNORE INTO workspace_memberships VALUES (?,?,?)').run(target.machine, target.localId, workspace);
  }
  bindLaunch(id: string, machine: string, workspace: string) {
    if (workspace !== DEFAULT_WORKSPACE) this.store.db.prepare('INSERT INTO workspace_launches VALUES (?,?,?)').run(id, machine, workspace);
  }
  applyLaunch(id: string, row: Conversation) {
    this.store.transaction(() => {
      const launch = this.store.db.prepare('SELECT workspaceId FROM workspace_launches WHERE id=? AND machine=?').get(id, row.machine) as { workspaceId: string } | undefined;
      if (!launch) return;
      this.store.db.prepare('INSERT OR IGNORE INTO workspace_memberships VALUES (?,?,?)').run(row.machine, row.localId, launch.workspaceId);
      this.store.db.prepare('DELETE FROM workspace_launches WHERE id=?').run(id);
    });
  }
}
