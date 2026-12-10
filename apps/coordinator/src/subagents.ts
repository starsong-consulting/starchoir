import type { SubagentMeta, SubagentSnapshot, SubagentView } from '../../../packages/protocol/src/subagents.ts';
export class SubagentStore {
  private rows = new Map<string, { snapshot: SubagentSnapshot; receivedAt: number }>();
  set(session: string, snapshot: SubagentSnapshot, continued = false) {
    const prior = this.rows.get(session);
    if (continued && prior) prior.snapshot = { ...prior.snapshot, entries: [...prior.snapshot.entries, ...snapshot.entries] };
    else if (prior || this.rows.size < 1000) this.rows.set(session, { snapshot, receivedAt: Date.now() });
  }
  delete(session: string) { this.rows.delete(session); }
  meta(session: string, now = Date.now()): SubagentMeta | undefined { const row = this.rows.get(session); if (!row) return; return { status: row.snapshot.status === 'unavailable' ? 'unavailable' : now - row.receivedAt > 15_000 ? 'stale' : 'live', totalActive: row.snapshot.totalActive, omitted: row.snapshot.omitted, receivedAt: row.receivedAt }; }
  view(session: string): SubagentView { const row = this.rows.get(session); return { ...(row ?? {}), available: this.meta(session)?.status === 'live' }; }
}
