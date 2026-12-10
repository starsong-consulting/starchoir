import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { MAX_MEDIA_FRAME } from '../../../packages/protocol/src/index.ts';
import { RELAY_READS_AHEAD } from './download.ts';
import type { FileOperation, FileResult } from '../../../packages/protocol/src/files.ts';
export class FileRelay {
  private pending = new Map<string, { session: string; thumbnail:boolean; resolve: (result: FileResult) => void; timer: ReturnType<typeof setTimeout> }>();
  request(session: string, runtime: string, localId: string, ws: WebSocket, operation: FileOperation): Promise<FileResult> {
    const thumbnail = operation.kind === 'thumbnail';
    if (this.pending.size >= 32 || [...this.pending.values()].filter(item => item.session === session && item.thumbnail === thumbnail).length >= (thumbnail ? 4 : 2 * RELAY_READS_AHEAD + 2) || ws.bufferedAmount > MAX_MEDIA_FRAME * 2) return Promise.resolve({ error: 'unavailable' as const });
    return new Promise<FileResult>(resolve => {
      const id = randomUUID(); const timer = setTimeout(() => this.finish(id, { error: 'unavailable' }), 15_000);
      this.pending.set(id, { session, thumbnail, resolve, timer });
      ws.send(JSON.stringify({ v: 1, type: 'file_request', id, runtime, localId, operation }), error => { if (error) this.finish(id, { error: 'unavailable' }); });
    });
  }
  response(session: string, id: string, result: FileResult) {
    const pending = this.pending.get(id);
    // A late reply after timeout is harmless; a different runtime cannot satisfy a request.
    if (!pending) return;
    if (pending.session !== session) throw new Error('Wrong file response scope');
    this.finish(id, result);
  }
  expects(session: string, id: string) { return this.pending.get(id)?.session === session; }
  disconnect(session: string) { for (const [id, pending] of this.pending) if (pending.session === session) this.finish(id, { error: 'unavailable' }); }
  private finish(id: string, result: FileResult) { const pending = this.pending.get(id); if (!pending) return; clearTimeout(pending.timer); this.pending.delete(id); pending.resolve(result); }
}
