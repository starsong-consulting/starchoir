import { randomUUID } from 'node:crypto';
import type { Store } from './store.ts';
import { WAKEUP_EXPIRY_MS, WAKEUP_MAX_ACTIVE, WAKEUP_MAX_AHEAD_MS, WAKEUP_MAX_NOTE, WAKEUP_MAX_PER_CONVERSATION, nextWakeup, wakeupText, type Wakeup, type WakeupRepeat } from '../../../packages/protocol/src/wakeups.ts';

export interface WakeTarget {
  session: string;
  runtime: string;
  machine: string;
  localId: string;
  connected: boolean;
  /** Idle with no queued messages and no open prompt: safe to end or prompt. */
  ready: boolean;
  endSupported: boolean;
  seen: number;
  name: string;
}
export interface WakeDispatch { status: string; reason?: string }
export interface WakeDeps {
  /** The connected conversation for a machine/localId, if any. */
  conversation(machine: string, localId: string): WakeTarget | undefined;
  end(session: string, id: string, owner: string): WakeDispatch;
  resume(machine: string, localId: string): WakeDispatch;
  prompt(session: string, id: string, owner: string, text: string): WakeDispatch;
}
export class WakeupError extends Error {
  constructor(readonly status: number) { super('Wake-up request denied'); }
}
interface StoredWake extends Omit<Wakeup, 'end' | 'repeat'> { endSession: number; owner: string; runtime: string; command: string | null; attempts: number; repeatMs: number | null; repeatLeft: number | null; repeatUntil: number | null; runs: number; missed: number }

/**
 * Durable "suspend until" jobs. A session schedules one, the coordinator ends it when idle, relaunches
 * the same conversation at the due time and delivers the recorded note as the waking prompt. A repeating
 * job keeps its row: each delivered run moves it to the next due time until its runs or end time are used up.
 */
export class Wakeups {
  constructor(private store: Store, private deps: WakeDeps, private owner: string, private clock: () => number = Date.now) {}
  private get(id: string) { return this.store.db.prepare('SELECT * FROM wakeups WHERE id=?').get(id) as unknown as StoredWake | undefined; }
  private view(row: StoredWake): Wakeup {
    const { id, session, machine, localId, note, dueAt, endSession, status, reason, created, updated } = row;
    const repeat = row.repeatMs ? { everyMs: row.repeatMs, runs: row.runs, ...(row.repeatLeft ? { left: row.repeatLeft } : {}), ...(row.repeatUntil ? { until: row.repeatUntil } : {}) } : undefined;
    return { id, session, machine, localId, note, dueAt, end: !!endSession, status, ...(reason ? { reason } : {}), ...(repeat ? { repeat } : {}), created, updated };
  }
  list(): Wakeup[] {
    return (this.store.db.prepare("SELECT * FROM wakeups ORDER BY status IN ('ending','waiting','resuming','delivering') DESC, dueAt LIMIT 500").all() as unknown as StoredWake[]).map(row => this.view(row));
  }
  /** Non-terminal wake-ups only: small enough to ship with every inventory poll. */
  active(): Wakeup[] {
    return (this.store.db.prepare("SELECT * FROM wakeups WHERE status IN ('ending','waiting','resuming','delivering') ORDER BY dueAt LIMIT 200").all() as unknown as StoredWake[]).map(row => this.view(row));
  }
  /** Cancel wake-ups by id for the dashboard, without a session-scoped selection. */
  cancelAny(ids: string[], owner: string): string[] {
    const cancelled: string[] = [];
    this.store.transaction(() => {
      for (const id of [...new Set(ids)]) {
        const row = this.get(id);
        if (!row || row.owner !== owner || !['ending', 'waiting', 'resuming'].includes(row.status)) continue;
        this.store.db.prepare("UPDATE wakeups SET status='cancelled',reason=?,command=NULL,updated=? WHERE id=?").run('Cancelled from the dashboard.', this.clock(), row.id);
        cancelled.push(row.id);
      }
    });
    return cancelled;
  }
  // A restarted host registers the same conversation under a new runtime, so a session sees and cancels
  // the wake-ups of its conversation (machine and localId), the same key delivery uses.
  private conversation(session: string) {
    const row = this.store.db.prepare('SELECT machine,localId,runtime FROM sessions WHERE id=?').get(session) as { machine: string; localId: string; runtime: string } | undefined;
    if (!row) throw new WakeupError(404);
    return row;
  }
  private ours(row: StoredWake, scope: { machine: string; localId: string }) { return row.machine === scope.machine && row.localId === scope.localId; }
  activeFor(session: string): Wakeup[] {
    const scope = this.conversation(session);
    return (this.store.db.prepare("SELECT * FROM wakeups WHERE machine=? AND localId=? AND status IN ('ending','waiting','resuming','delivering') ORDER BY dueAt LIMIT 200").all(scope.machine, scope.localId) as unknown as StoredWake[]).map(row => this.view(row));
  }
  submit(session: string, request: { id: string; dueAt: number; note?: string; end?: boolean; repeat?: WakeupRepeat }, owner: string): { wakeup: Wakeup; active: Wakeup[] } {
    const row = this.conversation(session);
    const previous = this.get(request.id);
    if (previous) {
      if (previous.owner !== owner || !this.ours(previous, row)) throw new WakeupError(409);
      return { wakeup: this.view(previous), active: this.activeFor(session) };
    }
    const now = this.clock();
    const note = (request.note ?? '').slice(0, WAKEUP_MAX_NOTE);
    if (request.dueAt <= now || request.dueAt > now + WAKEUP_MAX_AHEAD_MS) throw new WakeupError(400);
    const repeat = request.repeat;
    if (repeat?.until !== undefined && repeat.until < request.dueAt) throw new WakeupError(400);
    const count = (sql: string, ...args: (string | number)[]) => (this.store.db.prepare(sql).get(...args) as { n: number }).n;
    const pending = count("SELECT COUNT(*) n FROM wakeups WHERE status IN ('ending','waiting','resuming','delivering')");
    const mine = count("SELECT COUNT(*) n FROM wakeups WHERE machine=? AND localId=? AND status IN ('ending','waiting','resuming','delivering')", row.machine, row.localId);
    if (pending >= WAKEUP_MAX_ACTIVE || mine >= WAKEUP_MAX_PER_CONVERSATION) throw new WakeupError(429);
    const end = request.end !== false;
    this.store.db.prepare('INSERT INTO wakeups(id,machine,localId,runtime,session,owner,note,dueAt,endSession,status,command,reason,created,updated,attempts,repeatMs,repeatLeft,repeatUntil) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(request.id, row.machine, row.localId, row.runtime, session, owner, note, request.dueAt, end ? 1 : 0, end ? 'ending' : 'waiting', null, null, now, now, 0, repeat?.everyMs ?? null, repeat?.count ?? null, repeat?.until ?? null);
    this.tick();
    return { wakeup: this.view(this.get(request.id)!), active: this.activeFor(session) };
  }
  cancel(session: string, selection: { ids?: string[]; all?: boolean }, owner: string): { cancelled: string[]; active: Wakeup[] } {
    const scope = this.conversation(session);
    const rows = selection.all
      ? this.store.db.prepare("SELECT * FROM wakeups WHERE machine=? AND localId=? AND status IN ('ending','waiting','resuming')").all(scope.machine, scope.localId) as unknown as StoredWake[]
      : (selection.ids ?? []).map(id => this.get(id)).filter((row): row is StoredWake => !!row);
    if (!selection.all && rows.length !== (selection.ids ?? []).length) throw new WakeupError(404);
    if (rows.some(row => row.owner !== owner || !this.ours(row, scope))) throw new WakeupError(404);
    const cancelled: string[] = [];
    this.store.transaction(() => {
      for (const row of rows) {
        if (!['ending', 'waiting', 'resuming'].includes(row.status)) continue;
        this.store.db.prepare("UPDATE wakeups SET status='cancelled',reason=?,command=NULL,updated=? WHERE id=?").run('Cancelled before it woke the session.', this.clock(), row.id);
        cancelled.push(row.id);
      }
    });
    return { cancelled, active: this.activeFor(session) };
  }
  tick() {
    const now = this.clock();
    const rows = this.store.db.prepare("SELECT * FROM wakeups WHERE status IN ('ending','waiting','resuming','delivering') ORDER BY dueAt LIMIT 500").all() as unknown as StoredWake[];
    for (const row of rows) { try { this.advance(row, now); } catch { /* The next tick retries; no wake-up is lost by a transient failure. */ } }
    if (now - this.lastPrune > 3_600_000) { this.lastPrune = now; this.prune(now); }
  }
  private lastPrune = 0;
  private prune(now: number) {
    this.store.db.prepare("DELETE FROM wakeups WHERE status IN ('done','cancelled','failed') AND updated<?").run(now - 30 * 86_400_000);
  }
  private commandStatus(id: string) { return (this.store.db.prepare('SELECT status FROM commands WHERE id=?').get(id) as { status: string } | undefined)?.status; }
  private update(id: string, status: Wakeup['status'], fields: { command?: string | null; reason?: string | null } = {}) {
    const sets = ['status=?', 'updated=?']; const values: (string | number | null)[] = [status, this.clock()];
    if ('command' in fields) { sets.push('command=?'); values.push(fields.command ?? null); }
    if ('reason' in fields) { sets.push('reason=?'); values.push(fields.reason ?? null); }
    values.push(id);
    this.store.db.prepare(`UPDATE wakeups SET ${sets.join(',')} WHERE id=?`).run(...values);
  }
  private expire(row: StoredWake) {
    if (this.clock() > row.dueAt + WAKEUP_EXPIRY_MS) this.update(row.id, 'failed', { command: null, reason: 'The wake-up expired before the machine could resume the session.' });
  }
  private advance(row: StoredWake, now: number) {
    const target = this.deps.conversation(row.machine, row.localId);
    if (row.status === 'ending') { this.end(row, target); this.expire(row); return; }
    if (row.status === 'waiting') {
      if (now < row.dueAt) { this.expire(row); return; }
      if (target && !target.ready) { this.expire(row); return; }
      if (target) { this.deliver(row, target); return; }
      const result = this.deps.resume(row.machine, row.localId);
      if (['accepted', 'invoked', 'launching'].includes(result.status)) this.update(row.id, 'resuming', { reason: null });
      else this.update(row.id, 'waiting', { reason: (result.reason ?? `Resume not dispatched (${result.status}).`).slice(0, 200) });
      return;
    }
    if (row.status === 'resuming') {
      if (target?.ready) { this.deliver(row, target); return; }
      this.expire(row);
      return;
    }
    // delivering: wait for the waking prompt to be confirmed.
    const status = row.command ? this.commandStatus(row.command) : 'accepted';
    if (status === 'invoked') { this.delivered(row, target, now); return; }
    if (status === 'accepted' || status === 'uncertain') { this.expire(row); return; }
    if (status === 'rejected_busy' || status === 'rejected_expired') { this.update(row.id, 'waiting', { command: null, reason: 'Waiting for the resumed session to become idle.' }); return; }
    if (status === 'rejected_offline') { this.update(row.id, 'resuming', { command: null, reason: 'The resumed session disconnected before it could be woken.' }); return; }
    this.update(row.id, 'failed', { command: null, reason: `Wake prompt rejected (${status ?? 'unknown'}).` });
  }
  /** A delivered run finishes a one-shot wake-up and re-arms a repeating one for its next due time. */
  private delivered(row: StoredWake, target: WakeTarget | undefined, now: number) {
    const next = row.repeatMs ? nextWakeup(row.dueAt, row.repeatMs, now) : undefined;
    const left = row.repeatLeft === null ? null : row.repeatLeft - 1;
    // Runs skipped beyond those the prompt already reported (it was sent at `updated`) go into the next prompt.
    const missed = next === undefined ? 0 : Math.max(0, (next - row.dueAt) / row.repeatMs! - 1 - this.lapsed(row, row.updated));
    if (next === undefined || left === 0 || row.repeatUntil !== null && next > row.repeatUntil) {
      this.store.db.prepare("UPDATE wakeups SET status='done',command=NULL,reason=NULL,repeatLeft=?,runs=runs+1,updated=? WHERE id=?").run(left, now, row.id);
      return;
    }
    // Ending again needs the conversation as it runs now, not the runtime that scheduled the wake-up.
    this.store.db.prepare('UPDATE wakeups SET status=?,dueAt=?,repeatLeft=?,runs=runs+1,missed=?,session=?,runtime=?,command=NULL,reason=NULL,attempts=0,updated=? WHERE id=?')
      .run(row.endSession ? 'ending' : 'waiting', next, left, missed, target?.session ?? row.session, target?.runtime ?? row.runtime, now, row.id);
  }
  private end(row: StoredWake, target: WakeTarget | undefined) {
    if (row.command) {
      const status = this.commandStatus(row.command);
      const settled = status === 'uncertain' && (!target || target.runtime !== row.runtime);
      if (status === 'invoked' || settled) { this.update(row.id, 'waiting', { command: null, reason: null }); return; }
      if (status && status !== 'accepted' && status !== 'uncertain') { this.update(row.id, 'ending', { command: null }); }
      return;
    }
    if (!target) { this.update(row.id, 'waiting', { reason: null }); return; }
    if (!target.endSupported) { this.update(row.id, 'waiting', { reason: 'This Pi version cannot be ended remotely; it will be woken in place.' }); return; }
    // Several wake-ups can be scheduled in one turn; only one end has to be in flight.
    if (this.store.db.prepare("SELECT id FROM commands WHERE session=? AND kind='end' AND status IN ('accepted','uncertain') LIMIT 1").get(row.session)) return;
    if (!target.ready) { this.expire(row); return; }
    const id = randomUUID();
    const result = this.deps.end(target.session, id, this.owner);
    if (result.status === 'accepted' || result.status === 'invoked') this.store.db.prepare('UPDATE wakeups SET command=?,attempts=attempts+1,updated=? WHERE id=?').run(id, this.clock(), row.id);
    else this.update(row.id, 'ending', { reason: (result.reason ?? `End refused (${result.status}).`).slice(0, 200) });
  }
  /** Scheduled runs of a repeating wake-up that fell due between its current run and `at`. */
  private lapsed(row: StoredWake, at: number) { return row.repeatMs ? Math.max(0, Math.floor((at - row.dueAt) / row.repeatMs)) : 0; }
  private deliver(row: StoredWake, target: WakeTarget) {
    if (!target.connected) { this.expire(row); return; }
    const id = randomUUID();
    const result = this.deps.prompt(target.session, id, this.owner, wakeupText(row, row.missed + this.lapsed(row, this.clock())));
    if (result.status === 'accepted' || result.status === 'invoked') this.store.db.prepare("UPDATE wakeups SET status='delivering',command=?,attempts=attempts+1,updated=? WHERE id=?").run(id, this.clock(), row.id);
    else this.update(row.id, 'waiting', { reason: (result.reason ?? `Wake prompt refused (${result.status}).`).slice(0, 200) });
  }
}
