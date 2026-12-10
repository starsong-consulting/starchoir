import { randomUUID } from 'node:crypto';
import type WebSocket from 'ws';
import type { ContentRow } from '../../../packages/protocol/src/index.ts';
type ToolRow = Extract<ContentRow, { kind: 'tool' }>;
export class ToolDetailRelay {
  private pending = new Map<string, { session: string; row: string; resolve: (row: ToolRow | null | undefined) => void; timer: ReturnType<typeof setTimeout> }>();
  request(session: string, ws: WebSocket, row: string) {
    if (this.pending.size >= 16 || [...this.pending.values()].filter(item => item.session === session).length >= 4 || ws.bufferedAmount > 64 * 1024) return Promise.resolve(undefined);
    return new Promise<ToolRow | null | undefined>(resolve => { const id = randomUUID(); const timer = setTimeout(() => this.finish(id, undefined), 10_000); this.pending.set(id, { session, row, resolve, timer }); ws.send(JSON.stringify({ v: 1, type: 'tool_request', id, rowId: row }), error => { if (error) this.finish(id, undefined); }); });
  }
  response(session: string, id: string, row: ToolRow | null) {
    const pending = this.pending.get(id); if (!pending) return;
    if (pending.session !== session || row && row.id !== pending.row) throw new Error('Wrong tool response scope');
    this.finish(id, row);
  }
  disconnect(session: string) { for (const [id, pending] of this.pending) if (pending.session === session) this.finish(id, undefined); }
  private finish(id: string, row: ToolRow | null | undefined) { const pending = this.pending.get(id); if (!pending) return; clearTimeout(pending.timer); this.pending.delete(id); pending.resolve(row); }
}
