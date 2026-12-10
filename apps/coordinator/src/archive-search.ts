import { randomUUID } from 'node:crypto';
import type WebSocket from 'ws';

export interface ArchiveMatch { at: number; source: 'message' | 'tool'; excerpt: string }
interface Pending { session: string; ws: WebSocket; resolve: (match: ArchiveMatch | null | undefined) => void; timer: ReturnType<typeof setTimeout> }
export class ArchiveSearchRelay {
  private pending = new Map<string, Pending>();
  private sessions = new Map<string, string>();
  constructor(private timeoutMs = 10_000) {}
  request(session: string, ws: WebSocket, required: string[], any: string[], signal?: AbortSignal): Promise<ArchiveMatch | null | undefined> {
    if (signal?.aborted || this.pending.size >= 64 || this.sessions.has(session) || ws.bufferedAmount > 64 * 1024) return Promise.resolve(undefined);
    const id = randomUUID();
    return new Promise<ArchiveMatch | null | undefined>(resolve => {
      const finish = (match: ArchiveMatch | null | undefined) => {
        const pending = this.pending.get(id); if (!pending) return;
        clearTimeout(pending.timer); this.pending.delete(id); this.sessions.delete(session); signal?.removeEventListener('abort', abort); resolve(match);
      };
      const abort = () => finish(undefined);
      const timer = setTimeout(() => finish(undefined), this.timeoutMs);
      this.pending.set(id, { session, ws, resolve: finish, timer }); this.sessions.set(session, id);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      try { ws.send(JSON.stringify({ v: 1, type: 'archive_search_request', id, required, any }), error => { if (error) finish(undefined); }); } catch { finish(undefined); }
    });
  }
  response(session: string, ws: WebSocket, id: string, match: ArchiveMatch | null) {
    const pending = this.pending.get(id); if (!pending) return;
    if (pending.session !== session || pending.ws !== ws) throw new Error('Wrong archive search scope');
    pending.resolve(match);
  }
  disconnect(session: string, ws?: WebSocket) {
    const id = this.sessions.get(session); const pending = id && this.pending.get(id);
    if (pending && (!ws || pending.ws === ws)) pending.resolve(undefined);
  }
}
