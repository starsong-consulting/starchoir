import { randomUUID } from 'node:crypto';
import type WebSocket from 'ws';
import type { ProviderUsage } from '../../../packages/protocol/src/usage.ts';
interface Target { session: string; runtime: string; localId: string; provider: string; model: string; ws: WebSocket; provenance?: boolean; }
export class UsageRelay {
  private pending = new Map<string, { target: Target; finish: (result: ProviderUsage | null) => void }>();
  private cache = new Map<string, { session: string; at: number; result: ProviderUsage | null }>();
  private loads = new Map<string, Promise<ProviderUsage | null>>();
  private key(target: Target) { return JSON.stringify([target.session, target.provider, target.model]); }
  request(target: Target, refresh = false): Promise<ProviderUsage | null> {
    const key = this.key(target); const now = Date.now(); const cached = this.cache.get(key);
    if (cached && now - cached.at < (refresh || !cached.result || cached.result.status === 'unavailable' ? 15_000 : 60_000)) return Promise.resolve(cached.result);
    const loading = this.loads.get(key); if (loading) return loading;
    if (this.pending.size >= 8 || target.ws.bufferedAmount > 64 * 1024) return Promise.resolve(null);
    const promise = new Promise<ProviderUsage | null>(resolve => {
      const id = randomUUID(); const timer = setTimeout(() => finish(null), 12_000);
      const finish = (result: ProviderUsage | null) => { if (!this.pending.has(id)) return; clearTimeout(timer); this.pending.delete(id); this.cache.delete(key); this.cache.set(key, { session: target.session, at: Date.now(), result }); while (this.cache.size > 128) this.cache.delete(this.cache.keys().next().value!); resolve(result); };
      this.pending.set(id, { target, finish }); try { target.ws.send(JSON.stringify({ v: 1, type: 'usage_request', id, runtime: target.runtime, localId: target.localId, provider: target.provider, model: target.model, ...(target.provenance ? { provenance: true } : {}) }), error => { if (error) finish(null); }); } catch { finish(null); }
    });
    this.loads.set(key, promise); void promise.then(() => { if (this.loads.get(key) === promise) this.loads.delete(key); }); return promise;
  }
  response(session: string, ws: WebSocket, id: string, result: ProviderUsage | null) {
    const pending = this.pending.get(id); if (!pending) return;
    if (pending.target.session !== session || pending.target.ws !== ws || result && (result.provider !== pending.target.provider || result.model !== pending.target.model)) throw Error('Wrong usage response scope');
    pending.finish(result);
  }
  disconnect(session: string) { for (const pending of [...this.pending.values()]) if (pending.target.session === session) pending.finish(null); for (const [key, cached] of this.cache) if (cached.session === session) this.cache.delete(key); }
}
