import type { WorkerRole } from '../../../packages/protocol/src/agent-profiles.ts';
import type { Store } from './store.ts';
import { copyInheritableTags } from './tags.ts';
import type { ThinkingLevel } from '../../../packages/protocol/src/thinking.ts';
import type { ThreadInfo } from '../../../packages/protocol/src/threads.ts';

/**
 * The catalog entry a requested startup model means. Callers name models the way their vendor does
 * (`anthropic/claude-opus-5-5`, `google/gemini-4-neon`) while a harness lists them under its own provider
 * (`claude/claude-opus-5-5`, `agy/gemini-4-neon`), so a model ID that exactly one entry carries is that entry.
 */
export function resolveStartupModel(requested: string, known: readonly string[]) {
  if (known.includes(requested)) return requested;
  const alias = requested.replace(/^agy\/gemini-(neon|carbon|hydrogen)$/, 'agy/gemini-4-$1');
  if (known.includes(alias)) return alias;
  const id = alias.slice(alias.indexOf('/') + 1);
  const matches = known.filter(entry => entry.slice(entry.indexOf('/') + 1) === id);
  return matches.length === 1 ? matches[0] : requested;
}

export interface Conversation { machine: string; localId: string }
interface Row {
  workerRole: WorkerRole | null; repoProfile: string | null;
  machine: string; localId: string; parentMachine: string | null; parentLocalId: string | null; title: string | null; forkPoint: string | null;
  creator: 'operator' | 'agent'; creatorMachine: string | null; creatorLocalId: string | null; archived: number; created: number;
  ephemeral: number; done: number; endArchive: string | null; startupModelError: string | null;
  reportId: string | null; reportAt: number | null; reportExcerpt: string | null; reportSeen: number;
}
export interface ThreadLaunch {
  workerRole?: WorkerRole | null; repoProfile?: string | null;
  ephemeral: number;
  id: string; machine: string; parentMachine: string; parentLocalId: string; title: string | null; forkPoint: string | null;
  creator: 'operator' | 'agent'; creatorMachine: string | null; creatorLocalId: string | null; brief: string | null; model: string | null; thinking: ThinkingLevel | null; user: string | null; applied: number; created: number;
}
export class ThreadError extends Error { constructor(public status: number, message: string) { super(message); } }
export const threadKey = (row: Conversation) => JSON.stringify([row.machine, row.localId]);
const same = (a: Conversation, b: Conversation) => a.machine === b.machine && a.localId === b.localId;

/** Parent pointer, title, fork point, creator, archive flag and latest report per conversation (machine plus localId). */
export class Threads {
  constructor(private store: Store) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS threads(machine TEXT NOT NULL,localId TEXT NOT NULL,parentMachine TEXT,parentLocalId TEXT,title TEXT,forkPoint TEXT,creator TEXT NOT NULL DEFAULT 'operator',creatorMachine TEXT,creatorLocalId TEXT,archived INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL,reportId TEXT,reportAt INTEGER,reportExcerpt TEXT,reportSeen INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(machine,localId));
      CREATE INDEX IF NOT EXISTS threads_parent ON threads(parentMachine,parentLocalId);
      CREATE TABLE IF NOT EXISTS thread_launches(id TEXT PRIMARY KEY,machine TEXT NOT NULL,parentMachine TEXT NOT NULL,parentLocalId TEXT NOT NULL,title TEXT,forkPoint TEXT,creator TEXT NOT NULL,creatorMachine TEXT,creatorLocalId TEXT,brief TEXT,model TEXT,user TEXT,thinking TEXT,applied INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL);`);
    for (const [table, column, type] of [['threads','workerRole','TEXT'], ['thread_launches','workerRole','TEXT'], ['threads','repoProfile','TEXT'], ['thread_launches','repoProfile','TEXT'], ['threads','ephemeral','INTEGER NOT NULL DEFAULT 0'], ['threads','done','INTEGER NOT NULL DEFAULT 0'], ['threads','endArchive','TEXT'], ['threads','startupModelError','TEXT'], ['thread_launches','ephemeral','INTEGER NOT NULL DEFAULT 0']]) {
      if (!store.db.prepare(`PRAGMA table_info(${table})`).all().some(row => row.name === column)) store.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
    store.db.exec('CREATE INDEX IF NOT EXISTS threads_ending ON threads(endArchive) WHERE endArchive IS NOT NULL');
    if (!store.db.prepare('PRAGMA table_info(thread_launches)').all().some(column => column.name === 'thinking')) store.db.exec('ALTER TABLE thread_launches ADD COLUMN thinking TEXT');
  }
  get(row: Conversation) { return this.store.db.prepare('SELECT * FROM threads WHERE machine=? AND localId=?').get(row.machine, row.localId) as unknown as Row | undefined; }
  parent(row: Conversation): Conversation | undefined {
    const found = this.get(row);
    return found?.parentMachine && found.parentLocalId ? { machine: found.parentMachine, localId: found.parentLocalId } : undefined;
  }
  /** The conversation and its ancestors, nearest first. A corrupt loop ends the walk. */
  lineage(row: Conversation): Conversation[] {
    const path = [{ machine: row.machine, localId: row.localId }]; const seen = new Set([threadKey(row)]);
    for (let next = this.parent(row); next && !seen.has(threadKey(next)); next = this.parent(next)) { path.push(next); seen.add(threadKey(next)); }
    return path;
  }
  root(row: Conversation) { return this.lineage(row).at(-1)!; }
  depth(row: Conversation) { return this.lineage(row).length - 1; }
  children(row: Conversation) { return this.store.db.prepare('SELECT machine,localId FROM threads WHERE parentMachine=? AND parentLocalId=? ORDER BY created,localId').all(row.machine, row.localId) as unknown as Conversation[]; }
  descendants(row: Conversation): Conversation[] {
    const found: Conversation[] = []; const seen = new Set([threadKey(row)]);
    for (let queue = this.children(row); queue.length;) {
      const next = queue.shift()!; if (seen.has(threadKey(next))) continue;
      seen.add(threadKey(next)); found.push(next); queue.push(...this.children(next));
    }
    return found;
  }
  private ensure(row: Conversation, creator: Pick<Row, 'creator' | 'creatorMachine' | 'creatorLocalId'> = { creator: 'operator', creatorMachine: null, creatorLocalId: null }) {
    this.store.db.prepare('INSERT OR IGNORE INTO threads(machine,localId,creator,creatorMachine,creatorLocalId,created) VALUES (?,?,?,?,?,?)').run(row.machine, row.localId, creator.creator, creator.creatorMachine, creator.creatorLocalId, Date.now());
  }
  /** Reparent, or detach with no parent. A conversation never becomes its own ancestor. */
  setParent(row: Conversation, parent: Conversation | null) {
    if (parent && same(row, parent)) throw new ThreadError(409, 'A session cannot be its own thread.');
    if (parent && this.lineage(parent).some(item => same(item, row))) throw new ThreadError(409, 'A session cannot move under one of its own threads.');
    this.store.transaction(() => {
      this.ensure(row);
      this.store.db.prepare('UPDATE threads SET parentMachine=?,parentLocalId=? WHERE machine=? AND localId=?').run(parent?.machine ?? null, parent?.localId ?? null, row.machine, row.localId);
    });
  }
  /**
   * `target` takes the place of the thread `source` after a new session or harness switch: it gets the parent, title, fork point,
   * creator and child threads, and `source` is archived. Only a harness switch continues an entire root family.
   */
  replace(source: Conversation, target: Conversation, switching = false) {
    const row = this.get(source);
    if (same(source, target) || !switching && !row?.parentMachine) return false;
    this.store.transaction(() => {
      // A root has no record of its own, but its threads still move to the conversation that continues it.
      this.store.db.prepare('UPDATE threads SET parentMachine=?,parentLocalId=? WHERE parentMachine=? AND parentLocalId=?').run(target.machine, target.localId, source.machine, source.localId);
      if (!row) return;
      this.ensure(target);
      this.store.db.prepare('UPDATE threads SET parentMachine=?,parentLocalId=?,title=?,forkPoint=?,creator=?,creatorMachine=?,creatorLocalId=?,ephemeral=?,workerRole=?,repoProfile=?,done=0,endArchive=NULL,archived=0 WHERE machine=? AND localId=?')
        .run(row.parentMachine, row.parentLocalId, row.title, row.forkPoint, row.creator, row.creatorMachine, row.creatorLocalId, row.ephemeral, row.workerRole, row.repoProfile, target.machine, target.localId);
      if (switching) this.store.db.prepare('UPDATE threads SET reportId=?,reportAt=?,reportExcerpt=?,reportSeen=? WHERE machine=? AND localId=?')
        .run(row.reportId, row.reportAt, row.reportExcerpt, row.reportSeen, target.machine, target.localId);
      this.store.db.prepare('UPDATE threads SET archived=1 WHERE machine=? AND localId=?').run(source.machine, source.localId);
    });
    return true;
  }
  rename(row: Conversation, title: string | null) { this.store.transaction(() => { this.ensure(row); this.store.db.prepare('UPDATE threads SET title=? WHERE machine=? AND localId=?').run(title, row.machine, row.localId); }); }
  archive(row: Conversation, archived: boolean) { this.store.transaction(() => { this.ensure(row); this.store.db.prepare('UPDATE threads SET archived=?,done=0,endArchive=NULL WHERE machine=? AND localId=?').run(Number(archived), row.machine, row.localId); }); }
  trackEnd(row: Conversation, id: string) {
    this.store.transaction(() => {
      this.ensure(row);
      this.store.db.prepare('UPDATE threads SET endArchive=? WHERE machine=? AND localId=?').run(id, row.machine, row.localId);
    });
  }
  cancelTrackedEnd(row: Conversation) { this.store.db.prepare('UPDATE threads SET endArchive=NULL,done=0 WHERE machine=? AND localId=?').run(row.machine, row.localId); }
  settleEnds() {
    this.store.db.prepare("UPDATE threads SET archived=1,endArchive=NULL WHERE endArchive IS NOT NULL AND EXISTS (SELECT 1 FROM commands c WHERE c.id=threads.endArchive AND c.kind='end' AND c.status='invoked')").run();
  }
  report(row: Conversation, id: string, at: number, text: string, done = false) {
    const excerpt = text.replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim().slice(0, 200);
    this.store.transaction(() => { this.ensure(row); this.store.db.prepare(`UPDATE threads SET reportId=?,reportAt=?,reportExcerpt=?,reportSeen=0,done=?,endArchive=CASE WHEN EXISTS (SELECT 1 FROM commands WHERE id=threads.endArchive AND status LIKE 'rejected_%') THEN NULL ELSE endArchive END WHERE machine=? AND localId=?`).run(id, at, excerpt, Number(done), row.machine, row.localId); });
  }
  /** The recorded startup model failure is acknowledged: the warning goes away. */
  dismissStartup(row: Conversation) { this.store.db.prepare('UPDATE threads SET startupModelError=NULL WHERE machine=? AND localId=?').run(row.machine, row.localId); }
  seen(row: Conversation) { this.store.db.prepare('UPDATE threads SET reportSeen=1 WHERE machine=? AND localId=?').run(row.machine, row.localId); }
  /** A thread that is starting: the record is written when the launch registers its conversation. */
  plan(launch: Omit<ThreadLaunch, 'applied' | 'created' | 'thinking' | 'ephemeral'> & { thinking?: ThinkingLevel; ephemeral?: boolean }) {
    this.store.db.prepare('INSERT INTO thread_launches(id,machine,parentMachine,parentLocalId,title,forkPoint,creator,creatorMachine,creatorLocalId,brief,model,user,thinking,ephemeral,workerRole,repoProfile,created) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(launch.id, launch.machine, launch.parentMachine, launch.parentLocalId, launch.title, launch.forkPoint, launch.creator, launch.creatorMachine, launch.creatorLocalId, launch.brief, launch.model, launch.user, launch.thinking ?? null, Number(!!launch.ephemeral), launch.workerRole ?? null, launch.repoProfile ?? null, Date.now());
  }
  cancel(id: string) { this.store.db.prepare('DELETE FROM thread_launches WHERE id=? AND applied=0').run(id); }
  /** Bind a registered launch to its thread record. Returns the launch while its first message or handoff is still owed. */
  applyLaunch(id: string, row: Conversation): ThreadLaunch | undefined {
    return this.store.transaction(() => {
      const launch = this.store.db.prepare('SELECT * FROM thread_launches WHERE id=? AND machine=?').get(id, row.machine) as unknown as ThreadLaunch | undefined;
      if (!launch || launch.applied === 2) return undefined;
      const parent = { machine: launch.parentMachine, localId: launch.parentLocalId };
      // The parent itself, or a conversation that already has a record, is not the thread this launch started.
      if (!launch.applied && (same(parent, row) || this.get(row))) return undefined;
      if (!launch.applied) {
        this.store.db.prepare('INSERT INTO threads(machine,localId,parentMachine,parentLocalId,title,forkPoint,creator,creatorMachine,creatorLocalId,ephemeral,workerRole,repoProfile,created) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(row.machine, row.localId, parent.machine, parent.localId, launch.title, launch.forkPoint, launch.creator, launch.creatorMachine, launch.creatorLocalId, launch.ephemeral, launch.workerRole ?? null, launch.repoProfile ?? null, launch.created);
        copyInheritableTags(this.store, parent, row);
        this.store.db.prepare(`INSERT OR IGNORE INTO project_assignments(machine,localId,projectId,source,updated)
          SELECT ?,?,projectId,source,updated FROM project_assignments WHERE machine=? AND localId=? AND EXISTS (SELECT 1 FROM projects WHERE id=project_assignments.projectId)`).run(row.machine, row.localId, parent.machine, parent.localId).changes
          && this.store.db.prepare("INSERT INTO project_meta(key,value) VALUES('revision','1') ON CONFLICT(key) DO UPDATE SET value=CAST(value AS INTEGER)+1").run();
      }
      if (!launch.brief && !launch.model && !launch.thinking && !this.store.db.prepare('SELECT 1 FROM launch_handoffs WHERE id=?').get(id)) { this.store.db.prepare('DELETE FROM thread_launches WHERE id=?').run(id); return undefined; }
      this.store.db.prepare('UPDATE thread_launches SET applied=1 WHERE id=?').run(id);
      return launch;
    });
  }
  failModel(launch: ThreadLaunch, child: Conversation) {
    this.store.transaction(() => {
      // Retain the brief without replaying it on registration after a failed model selection.
      this.store.db.prepare('UPDATE thread_launches SET applied=2 WHERE id=?').run(launch.id);
      this.store.db.prepare('UPDATE threads SET startupModelError=? WHERE machine=? AND localId=?').run(launch.model, child.machine, child.localId);
    });
  }
  delivered(id: string) { this.store.db.prepare('DELETE FROM thread_launches WHERE id=?').run(id); }
  /** Thread starts still waiting for their conversation, per parent. */
  starting(parent: Conversation, since: number) { return (this.store.db.prepare('SELECT COUNT(*) n FROM thread_launches WHERE parentMachine=? AND parentLocalId=? AND applied=0 AND created>?').get(parent.machine, parent.localId, since) as { n: number }).n; }
  /** A deleted conversation hands its threads to its own parent. */
  forget(row: Conversation) {
    this.store.transaction(() => {
      const parent = this.parent(row);
      this.store.db.prepare('UPDATE threads SET parentMachine=?,parentLocalId=? WHERE parentMachine=? AND parentLocalId=?').run(parent?.machine ?? null, parent?.localId ?? null, row.machine, row.localId);
      this.store.db.prepare('DELETE FROM threads WHERE machine=? AND localId=?').run(row.machine, row.localId);
      this.store.db.prepare('DELETE FROM thread_launches WHERE parentMachine=? AND parentLocalId=?').run(row.machine, row.localId);
    });
  }
  info(row: Row): ThreadInfo {
    return {
      ...(row.parentMachine && row.parentLocalId ? { parent: { machine: row.parentMachine, localId: row.parentLocalId } } : {}),
      ...(row.title ? { title: row.title } : {}), ...(row.forkPoint ? { forkPoint: row.forkPoint } : {}),
      creator: row.creator, ...(row.creatorMachine && row.creatorLocalId ? { createdBy: { machine: row.creatorMachine, localId: row.creatorLocalId } } : {}),
      ...(row.ephemeral ? { ephemeral: true } : {}), ...(row.done ? { done: true } : {}),
      ...(row.startupModelError ? { startupModelError: row.startupModelError } : {}),
      archived: !!row.archived, createdAt: row.created,
      ...(row.reportId && row.reportAt !== null ? { report: { id: row.reportId, at: row.reportAt, excerpt: row.reportExcerpt ?? '', seen: !!row.reportSeen } } : {}),
    };
  }
  snapshot() { return new Map((this.store.db.prepare('SELECT * FROM threads').all() as unknown as Row[]).map(row => [threadKey(row), this.info(row)])); }
}
