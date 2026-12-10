import { randomUUID } from 'node:crypto';
import type WebSocket from 'ws';
type Match = { rowId: string; excerpt: string };
type Result = { match: Match | null; partial: boolean };
interface Pending { id: string; key: string; session: string; ws: WebSocket; rows: Set<string>; subscribers: Set<(result: Result | undefined) => void>; timer: ReturnType<typeof setTimeout>; }
export class ToolSearchRelay {
  private pending = new Map<string, Pending>();
  private queries = new Map<string, Pending>();
  constructor(private timeoutMs = 10_000) {}
  request(session: string, ws: WebSocket, rows: string[], required: string[], any: string[], signal?: AbortSignal): Promise<Result | undefined> {
    if (signal?.aborted) return Promise.resolve(undefined);
    if (!rows.length) return Promise.resolve({ match: null, partial: false });
    const key = JSON.stringify([session, rows, required, any]); let pending = this.queries.get(key); let created = false;
    if (pending?.ws !== ws) pending = undefined;
    if (!pending) {
      if (this.pending.size >= 64 || [...this.pending.values()].filter(item => item.session === session).length >= 4 || ws.bufferedAmount > 64 * 1024) return Promise.resolve(undefined);
      const id = randomUUID(); pending = { id, key, session, ws, rows: new Set(rows), subscribers: new Set(), timer: setTimeout(() => this.finish(id, undefined), this.timeoutMs) };
      this.pending.set(id, pending); this.queries.set(key, pending); created = true;
    }
    if (pending.subscribers.size >= 16) return Promise.resolve(undefined);
    const target = pending;
    const result = new Promise<Result | undefined>(resolve => {
      const done = (value: Result | undefined) => { if (!target.subscribers.delete(done)) return; signal?.removeEventListener('abort', abort); resolve(value); };
      const abort = () => { done(undefined); if (!target.subscribers.size) this.finish(target.id, undefined); };
      target.subscribers.add(done); signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
    });
    if (created && this.pending.has(target.id)) { try { ws.send(JSON.stringify({ v: 1, type: 'tool_find_request', id: target.id, rows, required, any }), error => { if (error) this.finish(target.id, undefined); }); } catch { this.finish(target.id, undefined); } }
    return result;
  }
  response(session: string, ws: WebSocket, id: string, match: Match | null, partial = false) {
    const pending = this.pending.get(id); if (!pending) return;
    if (pending.session !== session || pending.ws !== ws || match && !pending.rows.has(match.rowId)) throw new Error('Wrong tool search scope');
    this.finish(id, { match, partial });
  }
  disconnect(session: string) { for (const [id, pending] of this.pending) if (pending.session === session) this.finish(id, undefined); }
  private finish(id: string, result: Result | undefined) { const pending = this.pending.get(id); if (!pending) return; clearTimeout(pending.timer); this.pending.delete(id); if (this.queries.get(pending.key) === pending) this.queries.delete(pending.key); for (const subscriber of [...pending.subscribers]) subscriber(result); }
}
