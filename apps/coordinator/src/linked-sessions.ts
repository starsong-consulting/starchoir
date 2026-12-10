import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import type { LinkedSessionsResult } from '../../../packages/protocol/src/linked-sessions.ts';
export class LinkedSessionsRelay {
  private pending = new Map<string, { ws: WebSocket; session: string; resolve: (result: LinkedSessionsResult | null) => void; timer: ReturnType<typeof setTimeout> }>();
  request(endpoint: { ws: WebSocket; session: string; runtime: string; localId: string }, offset: number): Promise<LinkedSessionsResult | null> {
    if (this.pending.size >= 16 || endpoint.ws.readyState !== WebSocket.OPEN) return Promise.resolve(null);
    return new Promise(resolve => { const id = randomUUID(); const timer = setTimeout(() => this.finish(id, null), 12000); this.pending.set(id, { ws: endpoint.ws, session: endpoint.session, resolve, timer }); endpoint.ws.send(JSON.stringify({ v: 1, type: 'linked_sessions_request', id, runtime: endpoint.runtime, localId: endpoint.localId, offset }), error => { if (error) this.finish(id, null); }); });
  }
  response(session: string, ws: WebSocket, id: string, result: LinkedSessionsResult | null) { const item = this.pending.get(id); if (!item) return; if (item.ws !== ws || item.session !== session) throw Error('Wrong linked session response scope'); this.finish(id, result); }
  disconnect(session: string, ws: WebSocket) { for (const [id, item] of this.pending) if (item.session === session && item.ws === ws) this.finish(id, null); }
  close() { for (const id of this.pending.keys()) this.finish(id, null); }
  private finish(id: string, result: LinkedSessionsResult | null) { const item = this.pending.get(id); if (!item) return; this.pending.delete(id); clearTimeout(item.timer); item.resolve(result); }
}
