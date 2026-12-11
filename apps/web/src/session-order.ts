import { conversationKey } from './conversation-key.ts';
interface OrderableSession {
  id: string; machine: string; localId: string; status: string; orderAt?: number;
  summary: { state: string; pending: boolean; name?: string; cwd: string; createdAt?: number };
  activity: { id?: string; at: number; event?: string }[];
}
const KEY = 'starchoir-session-order-v1';
type Entry = { at: number; state: string; pending?: boolean; terminalEventId?: string; interactionEventId?: string; awaitingIdle?: boolean; active?: boolean };
const running = (state?: string) => state === 'working' || state === 'compacting';
const scope = (row: OrderableSession) => conversationKey(row);
const label = (row: OrderableSession) => row.summary.name || row.summary.cwd.split(/[\\/]/).filter(Boolean).at(-1) || row.summary.cwd;
const collate = new Intl.Collator('en').compare;
// Each poll sorts nearly the same list again; starting from the previous order lets the sort finish in about one pass.
let previousRank = new Map<string, number>();
/** Sorts by `first` (larger first), then online first, label, conversation and id; the tie keys are computed once per row. */
function ordered<T extends OrderableSession>(sessions: T[], first: (row: T) => number) {
  const result = sessions.map(row => ({ row, rank: previousRank.get(row.id) ?? Number.MAX_SAFE_INTEGER, first: first(row), online: Number(row.status === 'online'), label: label(row), scope: scope(row) }))
    .sort((a, b) => a.rank - b.rank)
    .sort((a, b) => b.first - a.first || b.online - a.online || collate(a.label, b.label) || collate(a.scope, b.scope) || collate(a.row.id, b.row.id)).map(item => item.row);
  previousRank = new Map(result.map((row, index) => [row.id, index]));
  return result;
}
export class SessionOrder {
  private entries = new Map<string, Entry>();
  private saved = '';
  constructor(private storage?: Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>) {
    try {
      const raw = storage?.getItem(KEY);
      if (!raw || raw.length > 512_000) return;
      const rows: unknown = JSON.parse(raw);
      if (!Array.isArray(rows) || rows.length > 1000) return;
      for (const row of rows) if (Array.isArray(row) && row.length === 2 && typeof row[0] === 'string' && row[0].length <= 512 && row[1] && Number.isFinite(row[1].at) && row[1].at >= 0 && row[1].at <= Date.now() + 60_000 && typeof row[1].state === 'string' && row[1].state.length <= 32) this.entries.set(row[0], { at: row[1].at, state: row[1].state, ...(typeof row[1].pending === 'boolean' ? { pending: row[1].pending } : {}), ...(typeof row[1].terminalEventId === 'string' && row[1].terminalEventId.length <= 128 ? { terminalEventId: row[1].terminalEventId } : {}), ...(typeof row[1].interactionEventId === 'string' && row[1].interactionEventId.length <= 128 ? { interactionEventId: row[1].interactionEventId } : {}), ...(typeof row[1].awaitingIdle === 'boolean' ? { awaitingIdle: row[1].awaitingIdle } : {}), ...(typeof row[1].active === 'boolean' ? { active: row[1].active } : {}) });
    } catch { /* Storage is optional; activity timestamps and label ties remain deterministic. */ }
  }
  clear() {
    this.entries.clear(); this.saved = '';
    try { this.storage?.removeItem?.(KEY); } catch { /* Browser storage can be revoked independently of logout. */ }
  }
  sort<T extends OrderableSession>(sessions: T[], now = Date.now()): T[] {
    if (sessions.every(row => Number.isFinite(row.orderAt))) return ordered(sessions, row => row.orderAt!);
    const conversations = new Map<string, T>();
    for (const row of [...sessions].sort((a, b) => Number(a.status === 'online') - Number(b.status === 'online') || collate(a.id, b.id))) conversations.set(scope(row), row);
    for (const row of conversations.values()) {
      const key = scope(row); const previous = this.entries.get(key);
      const terminalEvent = [...row.activity].reverse().find(event => ['run_settled', 'waiting_for_user', 'compacted'].includes(event.event ?? ''));
      const interaction = [...row.activity].reverse().find(event => event.event === 'run_started');
      const quiet = row.summary.state === 'idle' && !row.summary.pending;
      const wasActive = previous?.active ?? running(previous?.state);
      const newTerminalEvent = !!terminalEvent?.id && terminalEvent.id !== previous?.terminalEventId;
      const started = interaction?.event === 'run_started' && interaction.id !== previous?.interactionEventId;
      const resumed = running(row.summary.state) && previous?.state === 'waiting_for_user';
      const paused = row.summary.state === 'waiting_for_user' && previous?.state !== 'waiting_for_user';
      const compacted = previous?.state === 'compacting' && row.summary.state !== 'compacting';
      const finished = quiet && wasActive && !previous?.awaitingIdle && row.status === 'online';
      const created = Number.isFinite(row.summary.createdAt) ? row.summary.createdAt! : 0;
      const completion = (!previous || newTerminalEvent) && terminalEvent && Number.isFinite(terminalEvent.at) ? terminalEvent.at : finished || previous && (paused || compacted) && row.status === 'online' ? now : 0;
      this.entries.set(key, {
        at: Math.max(previous?.at ?? 0, created, completion),
        active: !newTerminalEvent && started || !quiet && (wasActive || running(row.summary.state)),
        state: row.summary.state, pending: row.summary.pending, awaitingIdle: paused || newTerminalEvent && !quiet || !started && !resumed && !!previous?.awaitingIdle && !quiet,
        ...((terminalEvent?.id ?? previous?.terminalEventId) ? { terminalEventId: terminalEvent?.id ?? previous?.terminalEventId } : {}),
        ...((interaction?.id ?? previous?.interactionEventId) ? { interactionEventId: interaction?.id ?? previous?.interactionEventId } : {}),
      });
    }
    const result = ordered(sessions, row => this.entries.get(scope(row))?.at ?? 0);
    if (this.entries.size > 1000) this.entries = new Map([...this.entries].sort((a, b) => b[1].at - a[1].at || a[0].localeCompare(b[0], 'en')).slice(0, 1000));
    const saved = JSON.stringify([...this.entries]);
    if (saved !== this.saved) { try { this.storage?.setItem(KEY, saved); this.saved = saved; } catch { /* Ordering still works without persistence. */ } }
    return result;
  }
}
