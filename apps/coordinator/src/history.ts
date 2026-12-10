import { randomUUID } from 'node:crypto';
import type WebSocket from 'ws';
import type { ContentEntry, HistoryPage } from '../../../packages/protocol/src/index.ts';

export class HistoryRelay {
  private pending = new Map<string, { session: string; resolve: (page: HistoryPage | null) => void; timer: ReturnType<typeof setTimeout> }>();
  request(session: string, ws: WebSocket, before: string | null, anchor?: Pick<ContentEntry, 'at' | 'row'>, compact = false) {
    if (this.pending.size >= 8 || [...this.pending.values()].some(item => item.session === session) || ws.bufferedAmount > 64 * 1024) return Promise.resolve(null);
    return new Promise<HistoryPage | null>(resolve => { const id = randomUUID(); const timer = setTimeout(() => this.finish(id, null), 10_000); this.pending.set(id, { session, resolve, timer }); ws.send(JSON.stringify({ v: 1, type: 'history_request', id, before, ...(anchor ? { anchor } : {}), ...(compact ? { compact: true } : {}) }), error => { if (error) this.finish(id, null); }); });
  }
  response(session: string, id: string, page: HistoryPage | null) { const pending = this.pending.get(id); if (!pending) return; if (pending.session !== session) throw new Error('Wrong history response scope'); this.finish(id, page); }
  disconnect(session: string) { for (const [id, pending] of this.pending) if (pending.session === session) this.finish(id, null); }
  private finish(id: string, page: HistoryPage | null) { const pending = this.pending.get(id); if (!pending) return; clearTimeout(pending.timer); this.pending.delete(id); pending.resolve(page); }
}
