import type { OperatorRelay } from '../../../packages/protocol/src/messages.ts';
import type { Store } from './store.ts';

interface Row { command: string; session: string; user: string; at: number; excerpt: string | null; active: number; turn: string | null }
interface Request { session: string; user: string; at: number; excerpt: string | null; relayed: number; turn: string | null }
type Turn = { state: string; activeTurnId?: string };
export const OPERATOR_INPUT_KINDS = new Set(['prompt', 'steer', 'follow_up', 'redirect']);
/** How long the operator's latest request stays open for a relay from a later turn. */
export const OPEN_REQUEST_MS = 6 * 3_600_000;

/**
 * Which session turns the operator's own dashboard input started. Rows come only from the
 * authenticated control API; the agent's result and summary frames move and clear them.
 */
export class OperatorTurns {
  constructor(private store: Store) {
    // The operator's latest request per session, open until the session relays it or the operator sends something new.
    store.db.exec('CREATE TABLE IF NOT EXISTS operator_requests(session TEXT PRIMARY KEY,user TEXT NOT NULL,at INTEGER NOT NULL,excerpt TEXT,relayed INTEGER NOT NULL DEFAULT 0,turn TEXT)');
  }
  /** Dashboard input from a signed-in user was accepted for the session. */
  accepted(command: string, session: string, user: string, at: number, text: string) {
    const excerpt = text.replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim().slice(0, 200);
    this.store.db.prepare('INSERT OR IGNORE INTO operator_inputs VALUES (?,?,?,?,?,0,NULL)').run(command, session, user, at, excerpt || null);
  }
  /** The agent reported the outcome of an input command: the one it invoked last owns the turn. */
  settled(command: string, session: string, invoked: boolean) {
    if (!invoked) { this.store.db.prepare('DELETE FROM operator_inputs WHERE command=?').run(command); return; }
    this.store.db.prepare('DELETE FROM operator_inputs WHERE session=? AND active=1 AND command<>?').run(session, command);
    this.store.db.prepare('UPDATE operator_inputs SET active=1 WHERE command=?').run(command);
    const input = this.store.db.prepare('SELECT * FROM operator_inputs WHERE command=?').get(command) as unknown as Row | undefined;
    if (input) this.store.db.prepare('INSERT OR REPLACE INTO operator_requests VALUES (?,?,?,?,0,NULL)').run(session, input.user, input.at, input.excerpt);
    else this.store.db.prepare('DELETE FROM operator_requests WHERE session=? AND relayed=1').run(session);
  }
  /** Follow the reported turn: the mark ends with the turn it was bound to. */
  observe(session: string, summary: Turn) {
    const request = this.request(session);
    if (request?.relayed && (summary.state === 'idle' || summary.activeTurnId && request.turn && summary.activeTurnId !== request.turn)) this.store.db.prepare('DELETE FROM operator_requests WHERE session=?').run(session);
    const row = this.active(session); if (!row) return;
    if (summary.activeTurnId && !row.turn) this.store.db.prepare('UPDATE operator_inputs SET turn=? WHERE command=?').run(summary.activeTurnId, row.command);
    else if (summary.activeTurnId ? summary.activeTurnId !== row.turn : summary.state === 'idle') this.store.db.prepare('DELETE FROM operator_inputs WHERE command=?').run(row.command);
  }
  /** The operator input behind the session's current turn, if there is one. */
  current(session: string, summary: Turn): OperatorRelay | undefined {
    const row = this.active(session);
    if (!row || summary.state === 'idle' || row.turn && summary.activeTurnId && row.turn !== summary.activeTurnId) return undefined;
    return { at: row.at, user: row.user, ...(row.excerpt ? { excerpt: row.excerpt } : {}) };
  }
  /**
   * The operator's latest request when the session relays it from a later turn: open until relayed, replaced by new
   * operator input and expired after OPEN_REQUEST_MS. A relayed request stays usable for the rest of that turn.
   */
  open(session: string, summary: Turn, now = Date.now()): OperatorRelay | undefined {
    const row = this.request(session);
    if (!row || summary.state === 'idle' || now - row.at > OPEN_REQUEST_MS) return undefined;
    if (row.relayed && row.turn && summary.activeTurnId && row.turn !== summary.activeTurnId) return undefined;
    return { at: row.at, user: row.user, ...(row.excerpt ? { excerpt: row.excerpt } : {}) };
  }
  /** The session relayed the open request in its current turn. */
  relayed(session: string, summary: Turn) {
    this.store.db.prepare('UPDATE operator_requests SET relayed=1,turn=coalesce(turn,?) WHERE session=?').run(summary.activeTurnId ?? null, session);
  }
  private request(session: string) { return this.store.db.prepare('SELECT * FROM operator_requests WHERE session=?').get(session) as unknown as Request | undefined; }
  private active(session: string) { return this.store.db.prepare('SELECT * FROM operator_inputs WHERE session=? AND active=1').get(session) as unknown as Row | undefined; }
}
