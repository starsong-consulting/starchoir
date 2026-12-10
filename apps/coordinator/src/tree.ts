import { randomUUID } from 'node:crypto';
import type WebSocket from 'ws';
import type { TreePage } from '../../../packages/protocol/src/tree.ts';

type Request = { id: string; session: string; ws: WebSocket; offset: number; promise: Promise<TreePage | null>; resolve: (page: TreePage | null) => void; timer: ReturnType<typeof setTimeout>; active: boolean };
export class TreeRelay {
  private requests = new Map<string, Request>();
  private active = new Map<string, Request>();
  request(session: string, ws: WebSocket, offset: number) {
    const existing = [...this.requests.values()].find(item => item.session === session && item.ws === ws && item.offset === offset);
    if (existing) return existing.promise;
    if (this.requests.size >= 128 || ws.bufferedAmount > 64 * 1024) return Promise.resolve(null);
    const id = randomUUID(); let resolve!: (page: TreePage | null) => void;
    const promise = new Promise<TreePage | null>(done => { resolve = done; });
    const timer = setTimeout(() => this.finish(id, null), 10_000);
    this.requests.set(id, { id, session, ws, offset, promise, resolve, timer, active: false });
    this.pump(); return promise;
  }
  response(session: string, id: string, page: TreePage | null) { const pending = this.active.get(id); if (!pending) return; if (pending.session !== session) throw new Error('Wrong tree response scope'); this.finish(id, page); }
  disconnect(session: string) { for (const [id, pending] of [...this.requests]) if (pending.session === session) this.finish(id, null, false); this.pump(); }
  private pump() {
    for (const item of this.requests.values()) {
      if (this.active.size >= 8) break;
      if (item.active || [...this.active.values()].some(active => active.session === item.session)) continue;
      if (item.ws.readyState !== 1 || item.ws.bufferedAmount > 64 * 1024) { this.finish(item.id, null, false); continue; }
      item.active = true; this.active.set(item.id, item);
      try { item.ws.send(JSON.stringify({ v: 1, type: 'tree_request', id: item.id, offset: item.offset }), error => { if (error) this.finish(item.id, null); }); }
      catch { this.finish(item.id, null, false); }
    }
  }
  private finish(id: string, page: TreePage | null, pump = true) {
    const pending = this.requests.get(id); if (!pending) return;
    clearTimeout(pending.timer); this.requests.delete(id); this.active.delete(id); pending.resolve(page); if (pump) this.pump();
  }
}
