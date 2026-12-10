import { randomUUID } from 'node:crypto';
import { DEFERRED_RELOAD_OWNER_PREFIX, type Store } from './store.ts';
import { hash } from '../../../packages/protocol/src/local.ts';
import type { ReloadJob } from '../../../packages/protocol/src/reloads.ts';

export interface ReloadTarget { id: string; machine: string; runtime: string; localId: string; seen: number; connected: boolean; supported: boolean; restart?: boolean; ready: boolean; }
interface StoredJob extends ReloadJob { machine: string; runtime: string; localId: string; owner: string; command: string | null; lastSeen: number; attempts: number; }
const RECENT = 86_400_000;
const REFUSAL_RETRY_MS = 60_000;
export class ReloadQueueError extends Error {
  constructor(readonly status: number) { super('Reload request denied'); }
}
export class ReloadQueue {
  constructor(private store: Store, private target: (id: string) => ReloadTarget | undefined, private dispatch: (session: string, id: string, owner: string, kind: 'reload' | 'restart') => { status: string }) {}
  private get(id: string) { return this.store.db.prepare('SELECT * FROM reload_jobs WHERE id=?').get(id) as unknown as StoredJob | undefined; }
  private view(row: StoredJob): ReloadJob { const { id, session, status, created, updated } = row; return { id, session, kind: row.kind ?? 'reload', status, created, updated }; }
  list(): ReloadJob[] {
    // Open jobs plus a day of finished ones: older outcomes only inflate every inventory; older() pages through the rest.
    return (this.store.db.prepare("SELECT * FROM reload_jobs WHERE status IN ('waiting','sending','uncertain') OR updated>? ORDER BY status IN ('waiting','sending','uncertain') DESC,updated DESC LIMIT 1100").all(Date.now() - RECENT) as unknown as StoredJob[]).map(row => this.view(row));
  }
  /** Finished jobs the inventory leaves out, newest first, one page after the given job. */
  older(after?: { updated: number; id: string }, size = 100): { jobs: ReloadJob[]; next: { updated: number; id: string } | null } {
    const rows = this.store.db.prepare(`SELECT * FROM reload_jobs WHERE status NOT IN ('waiting','sending','uncertain') AND updated<=?
      AND (? IS NULL OR updated<? OR updated=? AND id<?) ORDER BY updated DESC,id DESC LIMIT ?`).all(Date.now() - RECENT, after?.id ?? null, after?.updated ?? 0, after?.updated ?? 0, after?.id ?? '', size + 1) as unknown as StoredJob[];
    const page = rows.slice(0, size), last = page.at(-1);
    return { jobs: page.map(row => this.view(row)), next: rows.length > size && last ? { updated: last.updated, id: last.id } : null };
  }
  enqueue(id: string, sessions: string[], owner: string, kind: 'reload' | 'restart' = 'reload'): ReloadJob[] {
    const selected = [...new Set(sessions)].sort(); const fingerprint = hash(JSON.stringify([kind, selected]));
    const previous = this.store.db.prepare('SELECT owner,requestHash,jobs FROM reload_batches WHERE id=?').get(id) as { owner: string; requestHash: string; jobs: string } | undefined;
    if (previous) {
      if (previous.owner !== owner || previous.requestHash !== fingerprint) throw new ReloadQueueError(409);
      return (JSON.parse(previous.jobs) as string[]).flatMap(id => { const row = this.get(id); return row ? [this.view(row)] : []; });
    }
    const targets = selected.map(id => this.target(id));
    if (targets.some(target => !target?.connected || !(kind === 'restart' ? target.restart : target.supported))) throw new ReloadQueueError(409);
    const existing = targets.map(target => this.store.db.prepare("SELECT id,kind FROM reload_jobs WHERE session=? AND owner=? AND status IN ('waiting','sending','uncertain')").get(target!.id, owner) as { id: string; kind?: string } | undefined);
    if (existing.some(job => job && (job.kind ?? 'reload') !== kind)) throw new ReloadQueueError(409);
    const added = existing.filter(row => !row).length;
    const count = (table: string, where = '') => (this.store.db.prepare(`SELECT COUNT(*) n FROM ${table} ${where}`).get() as { n: number }).n;
    if (count('reload_batches') >= 10000 || count('reload_jobs', "WHERE status IN ('waiting','sending','uncertain')") + added > 1000) throw new ReloadQueueError(429);
    const ids = this.store.transaction(() => {
      const jobs = targets.map((target, index) => {
        if (existing[index]) return existing[index]!.id;
        const job = randomUUID(); const now = Date.now();
        this.store.db.prepare('INSERT INTO reload_jobs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(job, target!.id, target!.machine, target!.runtime, target!.localId, owner, 'waiting', null, now, now, 0, 0, kind);
        return job;
      });
      this.store.db.prepare('INSERT INTO reload_batches VALUES (?,?,?,?,?)').run(id, owner, fingerprint, JSON.stringify(jobs), Date.now());
      return jobs;
    });
    this.tick();
    return ids.map(id => this.view(this.get(id)!));
  }
  cancel(ids: string[], owner: string): ReloadJob[] {
    return this.store.transaction(() => {
      const rows = [...new Set(ids)].map(id => this.get(id));
      if (rows.some(row => !row || row.owner !== owner)) throw new ReloadQueueError(404);
      for (const row of rows) if (row!.status === 'waiting') this.update(row!.id, 'cancelled');
      return rows.map(row => this.view(this.get(row!.id)!));
    });
  }
  private update(id: string, status: ReloadJob['status'], clearCommand = false) {
    this.store.db.prepare(`UPDATE reload_jobs SET status=?,updated=?${clearCommand ? ',command=NULL' : ''} WHERE id=?`).run(status, Date.now(), id);
  }
  tick() {
    const rows = this.store.db.prepare("SELECT * FROM reload_jobs WHERE status IN ('waiting','sending','uncertain') ORDER BY created LIMIT 1000").all() as unknown as StoredJob[];
    for (const row of rows) {
      if (row.command) {
        const command = this.store.db.prepare('SELECT status FROM commands WHERE id=?').get(row.command) as { status: string } | undefined;
        if (command?.status === 'invoked') { this.update(row.id, 'invoked'); continue; }
        if (['rejected_busy', 'rejected_offline', 'rejected_expired'].includes(command?.status ?? '')) {
          // A heartbeat can still say idle after a refusal. Require a fresh heartbeat after a cooldown on this runtime.
          const now = Date.now(); row.lastSeen = now + REFUSAL_RETRY_MS;
          this.store.db.prepare("UPDATE reload_jobs SET status='waiting',command=NULL,attempts=MAX(0,attempts-1),lastSeen=?,updated=? WHERE id=?").run(row.lastSeen, now, row.id);
          row.status = 'waiting'; row.command = null; row.attempts = Math.max(0, row.attempts - 1);
        }
        else if (!command) { if (row.status !== 'uncertain') this.update(row.id, 'uncertain'); continue; }
        else if (command.status === 'uncertain') {
          const target = this.target(row.session);
          if (!target || target.runtime !== row.runtime) this.update(row.id, 'failed');
          else if (row.status !== 'uncertain') this.update(row.id, 'uncertain');
          continue;
        }
        else if (command.status === 'accepted') continue;
        else { this.update(row.id, 'failed'); continue; }
      }
      if (row.status !== 'waiting') continue;
      const target = this.target(row.session);
      if (!target || target.machine !== row.machine || target.localId !== row.localId) { this.update(row.id, 'failed'); continue; }
      if (target.runtime !== row.runtime) { this.store.db.prepare('UPDATE reload_jobs SET session=?,runtime=?,lastSeen=0 WHERE id=?').run(target.id, target.runtime, row.id); row.session = target.id; row.runtime = target.runtime; row.lastSeen = 0; }
      if (!target.connected) continue;
      if (!(row.kind === 'restart' ? target.restart : target.supported)) { this.update(row.id, 'failed'); continue; }
      if (!target.ready || target.seen <= row.lastSeen) continue;
      if (row.attempts >= 5) { this.update(row.id, 'failed'); continue; }
      const command = randomUUID();
      // Persist dispatch intent before the command ledger or socket can have an effect.
      this.store.db.prepare("UPDATE reload_jobs SET status='sending',command=?,lastSeen=?,updated=? WHERE id=?").run(command, target.seen, Date.now(), row.id);
      try { this.dispatch(row.session, command, `${DEFERRED_RELOAD_OWNER_PREFIX}${row.owner}`, row.kind === 'restart' ? 'restart' : 'reload'); this.store.db.prepare('UPDATE reload_jobs SET attempts=attempts+1 WHERE id=?').run(row.id); }
      catch {
        const recorded = this.store.db.prepare('SELECT id FROM commands WHERE id=?').get(command);
        this.update(row.id, recorded ? 'uncertain' : 'waiting', !recorded);
      }
    }
  }
}
