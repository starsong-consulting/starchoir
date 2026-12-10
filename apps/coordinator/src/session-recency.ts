import type { ContentRow, Summary } from '../../../packages/protocol/src/index.ts';
import { persistedRows } from './live-content.ts';
import type { Store } from './store.ts';

interface Entry { at: number; state: string; pending: boolean; eventAt: number; awaitingIdle?: boolean; active?: boolean; }
const terminal = (state: string) => state === 'idle';
const running = (state?: string) => state === 'working' || state === 'compacting';
const messageTime = (row: ContentRow, fallback?: number, history = false) => row.kind === 'message' && row.state === 'complete' && row.role === 'assistant' && row.text.trim() ? history ? row.messageAt ?? fallback : fallback ?? row.messageAt : undefined;

export class SessionRecency {
  constructor(private store: Store) {
    const tails = store.db.prepare('SELECT r.machine,r.localId,r.entry,c.rows FROM session_recency r JOIN content_lineage c ON c.lineage=r.machine||\'/\'||r.localId');
    for (const row of tails.iterate() as Iterable<{ machine: string; localId: string; entry: string; rows: string }>) {
      const previous = JSON.parse(row.entry) as Entry;
      let times: number[];
      try { times = persistedRows.parse(JSON.parse(row.rows)).flatMap(entry => { const at = messageTime(entry.row, entry.at, true); return Number.isSafeInteger(at) && at! >= 0 ? [at!] : []; }); }
      catch { continue; }
      const at = Math.max(previous.at, ...times);
      if (at > previous.at) this.write(row.machine, row.localId, { ...previous, at });
    }
  }
  private read(machine: string, localId: string) {
    const row = this.store.db.prepare('SELECT entry FROM session_recency WHERE machine=? AND localId=?').get(machine, localId) as { entry: string } | undefined;
    return row ? JSON.parse(row.entry) as Entry : undefined;
  }
  private write(machine: string, localId: string, entry: Entry) {
    this.store.db.prepare('INSERT INTO session_recency VALUES (?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET entry=excluded.entry').run(machine, localId, JSON.stringify(entry));
  }
  at(machine: string, summary: Summary): number {
    return this.read(machine, summary.localId)?.at ?? summary.createdAt ?? 0;
  }
  snapshot() {
    const entries = this.store.db.prepare('SELECT machine,localId,entry FROM session_recency').all() as { machine: string; localId: string; entry: string }[];
    return new Map(entries.map(row => [JSON.stringify([row.machine, row.localId]), (JSON.parse(row.entry) as Entry).at]));
  }
  register(machine: string, summary: Summary) {
    const previous = this.read(machine, summary.localId);
    const entry: Entry = { at: Math.max(previous?.at ?? 0, summary.createdAt ?? 0), state: summary.state, pending: summary.pending, eventAt: previous?.eventAt ?? 0, awaitingIdle: !!previous?.awaitingIdle && (!terminal(summary.state) || summary.pending), active: !terminal(summary.state) && (!!previous?.active || running(summary.state)) };
    if (JSON.stringify(entry) !== JSON.stringify(previous)) this.write(machine, summary.localId, entry);
  }
  observe(machine: string, summary: Summary, settled = false, now = Date.now()) {
    const previous = this.read(machine, summary.localId);
    const quiet = terminal(summary.state) && !summary.pending;
    const wasActive = previous?.active ?? running(previous?.state);
    const paused = summary.state === 'waiting_for_user' && previous?.state !== 'waiting_for_user';
    const compacted = previous?.state === 'compacting' && summary.state !== 'compacting';
    const resumed = running(summary.state) && previous?.state === 'waiting_for_user';
    const finished = settled || quiet && wasActive && !previous?.awaitingIdle;
    const entry: Entry = {
      at: Math.max(previous?.at ?? 0, summary.createdAt ?? 0, finished || paused || compacted ? now : 0),
      state: summary.state, pending: summary.pending, eventAt: settled ? now : previous?.eventAt ?? 0,
      // A prompt can pause a run, but a prompt or queued message alone is not a run.
      active: !quiet && (wasActive || running(summary.state)),
      // A settled event is authoritative even when its heartbeat still describes the preceding run.
      awaitingIdle: settled || paused || !resumed && !!previous?.awaitingIdle && !quiet,
    };
    if (JSON.stringify(entry) !== JSON.stringify(previous)) this.write(machine, summary.localId, entry);
  }
  sent(machine: string, summary: Summary, now = Date.now()) { this.advance(machine, summary, now); }
  start(machine: string, summary: Summary) {
    const previous = this.read(machine, summary.localId);
    const entry: Entry = { at: Math.max(previous?.at ?? 0, summary.createdAt ?? 0), state: previous?.state ?? summary.state, pending: previous?.pending ?? summary.pending, eventAt: previous?.eventAt ?? 0, awaitingIdle: false, active: true };
    if (JSON.stringify(entry) !== JSON.stringify(previous)) this.write(machine, summary.localId, entry);
  }
  milestone(machine: string, summary: Summary, event: 'waiting_for_user' | 'compacted', now = Date.now()) {
    if (event === 'waiting_for_user') this.observe(machine, { ...summary, state: 'waiting_for_user' }, false, now);
    else this.advance(machine, summary, now);
  }
  private advance(machine: string, summary: Summary, now: number) {
    if (!Number.isSafeInteger(now) || now < 0) return;
    const previous = this.read(machine, summary.localId);
    const entry: Entry = { at: Math.max(previous?.at ?? 0, summary.createdAt ?? 0, now), state: previous?.state ?? summary.state, pending: previous?.pending ?? summary.pending, eventAt: previous?.eventAt ?? 0, awaitingIdle: previous?.awaitingIdle ?? false, active: previous?.active ?? running(summary.state) };
    if (JSON.stringify(entry) !== JSON.stringify(previous)) this.write(machine, summary.localId, entry);
  }
  message(machine: string, summary: Summary, row: ContentRow, history = false, at?: number) {
    // Mid-run replies ("now checking…") don't hand the turn back; the run finishing moves the session up instead.
    if (!history && running(summary.state)) return;
    const timestamp = messageTime(row, at ?? (history ? undefined : Date.now()), history);
    if (timestamp !== undefined) this.advance(machine, summary, timestamp);
  }
}
