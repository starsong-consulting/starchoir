import type { Store } from './store.ts';

type Turn = { state: string; pending?: boolean };
interface Row { session: string; command: string; working: number; started: number }
export const TURN_REPORT_CHARS = 4000;

/**
 * Turns a thread runs for its parent: started by a message from the parent session (its brief included). When such a
 * turn ends without a report of its own, the thread's last reply goes to the parent, so a parent never waits on a
 * report the thread forgot or failed to send.
 */
export class ThreadTurns {
  constructor(private store: Store) {
    store.db.exec('CREATE TABLE IF NOT EXISTS thread_turns(session TEXT PRIMARY KEY,command TEXT NOT NULL,working INTEGER NOT NULL DEFAULT 0,started INTEGER NOT NULL)');
  }
  /** Input from the parent was invoked in the thread's session; a later one replaces an earlier one. */
  started(session: string, command: string, at: number) {
    this.store.db.prepare('INSERT INTO thread_turns VALUES (?,?,0,?) ON CONFLICT(session) DO UPDATE SET command=excluded.command').run(session, command, at);
  }
  /**
   * Follow the session's state; returns the record once a turn it was seen working on has settled. Input that was
   * invoked but never started a turn is dropped after a while without a report.
   */
  observe(session: string, summary: Turn, now = Date.now()): Row | undefined {
    const row = this.store.db.prepare('SELECT * FROM thread_turns WHERE session=?').get(session) as unknown as Row | undefined;
    if (!row) return undefined;
    if (summary.state !== 'idle') { if (!row.working) this.store.db.prepare('UPDATE thread_turns SET working=1 WHERE session=?').run(session); return undefined; }
    if (summary.pending) return undefined;
    if (row.working || now - row.started > 10 * 60_000) this.store.db.prepare('DELETE FROM thread_turns WHERE session=?').run(session);
    return row.working ? row : undefined;
  }
  forget(session: string) { this.store.db.prepare('DELETE FROM thread_turns WHERE session=?').run(session); }
}

/** The end of the reply, where its conclusion is; what came before stays in the thread's transcript. */
export function turnReport(reply: string) {
  const text = reply.trim();
  return text.length > TURN_REPORT_CHARS ? `[Earlier part of the reply omitted]\n\n…${text.slice(-TURN_REPORT_CHARS)}` : text;
}
