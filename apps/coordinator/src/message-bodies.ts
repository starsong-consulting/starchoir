import { randomUUID } from 'node:crypto';
import type WebSocket from 'ws';
import type { BodyCursor, BodyPage } from '../../../packages/protocol/src/message-body.ts';

export class MessageBodyRelay {
  private pending = new Map<string, { session: string; cursor: BodyCursor; finish(page?: BodyPage | null): void }>();
  /** Resolves with the page, null when the host no longer holds that body, or undefined when it didn't answer. */
  request(session: string, ws: WebSocket, cursor: BodyCursor) {
    if (ws.bufferedAmount > 64 * 1024 || this.pending.size >= 16 || [...this.pending.values()].filter(p => p.session === session).length >= 4) return;
    return new Promise<BodyPage | null | undefined>(resolve => {
      const id = randomUUID();
      const finish = (page?: BodyPage | null) => { clearTimeout(timer); this.pending.delete(id); resolve(page); };
      const timer = setTimeout(finish, 10_000);
      this.pending.set(id, { session, cursor, finish });
      ws.send(JSON.stringify({ v: 1, type: 'body_request', id, cursor }), error => { if (error) finish(); });
    });
  }
  response(session: string, id: string, page: BodyPage | null) {
    const p = this.pending.get(id); if (!p) return;
    if (p.session !== session || page && (page.rowId !== p.cursor.rowId || page.version !== p.cursor.version || page.offset !== p.cursor.offset)) throw Error('Wrong message body scope');
    p.finish(page);
  }
  disconnect(session: string) { for (const p of this.pending.values()) if (p.session === session) p.finish(); }
}
