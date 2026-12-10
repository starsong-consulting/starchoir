import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { MAX_FRAME } from '../../../packages/protocol/src/index.ts';
import type { DirectoryOperation, DirectoryResult } from '../../../packages/protocol/src/launch-directory-schema.ts';

type Endpoint = { session: string; runtime: string; localId: string; ws: WebSocket };
export class LaunchDirectoryRelay {
  private pending = new Map<string, { session: string; ws: WebSocket; create: boolean; resolve: (result: DirectoryResult) => void; timer: ReturnType<typeof setTimeout> }>();
  request(endpoint: Endpoint, operation: DirectoryOperation): Promise<DirectoryResult> {
    if (this.pending.size >= 16 || [...this.pending.values()].filter(item => item.session === endpoint.session).length >= 2 || endpoint.ws.readyState !== WebSocket.OPEN || endpoint.ws.bufferedAmount > MAX_FRAME * 2) return Promise.resolve({ status: 'unavailable' });
    return new Promise(resolve => {
      const id = randomUUID(); const finish = () => this.finish(id, { status: operation.create ? 'uncertain' : 'unavailable' });
      const timer = setTimeout(finish, 15_000); this.pending.set(id, { session: endpoint.session, ws: endpoint.ws, create: operation.create, resolve, timer });
      endpoint.ws.send(JSON.stringify({ v: 1, type: 'directory_request', id, runtime: endpoint.runtime, localId: endpoint.localId, operation }), error => { if (error) finish(); });
    });
  }
  response(session: string, ws: WebSocket, id: string, result: DirectoryResult) { const pending = this.pending.get(id); if (!pending) return; if (pending.session !== session || pending.ws !== ws) throw new Error('Wrong directory response scope'); this.finish(id, result); }
  disconnect(session: string, ws: WebSocket) { for (const [id, pending] of this.pending) if (pending.session === session && pending.ws === ws) this.finish(id, { status: pending.create ? 'uncertain' : 'unavailable' }); }
  close() { for (const [id, pending] of this.pending) this.finish(id, { status: pending.create ? 'uncertain' : 'unavailable' }); }
  private finish(id: string, result: DirectoryResult) { const pending = this.pending.get(id); if (!pending) return; this.pending.delete(id); clearTimeout(pending.timer); pending.resolve(result); }
}
