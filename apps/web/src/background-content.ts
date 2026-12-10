import { ContentCache, fetchContent, retainAgyView, matchesContent, type ContentSnapshot } from './content-cache.ts';
import type { LiveContent } from '../../../packages/protocol/src/index.ts';

export interface BackgroundSession { id: string; localId?: string; content?: { mode: LiveContent['mode']; connected: boolean; generation: string; revision?: string }; }
export class BackgroundContent {
  private wanted = new Map<string, { key: string; meta: NonNullable<BackgroundSession['content']> }>();
  private done = new Map<string, string>();
  private running = new Map<string, { controller: AbortController; generation: string }>();
  private selected = '';
  private stopped = false;
  private starts: number[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private cache: ContentCache, private fetch = fetchContent, private concurrency = 3) {}
  update(sessions: BackgroundSession[], selected: string) {
    this.selected = selected;
    const ids = new Set(sessions.map(session => session.id));
    for (const id of this.done.keys()) if (!ids.has(id)) this.done.delete(id);
    for (const id of this.wanted.keys()) if (!ids.has(id) || id === selected) this.wanted.delete(id);
    for (const [id, flight] of this.running) if (!ids.has(id) || id === selected) flight.controller.abort();
    for (const session of sessions) {
      const meta = session.content; const cached = this.cache.peek(session.id);
      if (cached && !matchesContent(cached, meta) && !retainAgyView(session.localId, cached, meta)) this.cache.delete(session.id);
      if (!meta?.connected || meta.mode !== 'live' || meta.revision === undefined) { this.wanted.delete(session.id); this.done.delete(session.id); this.running.get(session.id)?.controller.abort(); continue; }
      const key = JSON.stringify([meta.generation, meta.revision]);
      if (session.id === selected) continue;
      const flight = this.running.get(session.id); if (flight && flight.generation !== meta.generation) flight.controller.abort();
      if (this.done.get(session.id) !== key) this.wanted.set(session.id, { key, meta });
      else this.wanted.delete(session.id);
    }
    this.drain();
  }
  private drain() {
    if (this.stopped) return;
    for (const [id, job] of this.wanted) {
      if (this.running.size >= this.concurrency) break;
      if (this.running.has(id)) continue;
      const now = Date.now(); this.starts = this.starts.filter(at => now - at < 1000);
      if (this.starts.length >= 4) {
        if (!this.timer) this.timer = setTimeout(() => { this.timer = undefined; this.drain(); }, Math.max(1, 1000 - (now - this.starts[0])));
        break;
      }
      this.wanted.delete(id);
      if (this.done.get(id) === job.key) continue;
      this.starts.push(now); const controller = new AbortController(); this.running.set(id, { controller, generation: job.meta.generation });
      const cached = this.cache.peek(id); const candidate = matchesContent(cached, job.meta) ? cached : undefined;
      void this.fetch(id, candidate, controller.signal).then((snapshot: ContentSnapshot) => {
        if (this.stopped || controller.signal.aborted || !matchesContent(snapshot, job.meta)) return;
        if (this.selected) this.cache.get(this.selected);
        this.cache.put(snapshot); this.done.set(id, job.key);
      }).catch(() => { /* Retry on the next inventory poll. */ }).finally(() => { this.running.delete(id); this.drain(); });
    }
  }
  dispose() { this.stopped = true; clearTimeout(this.timer); this.wanted.clear(); this.done.clear(); for (const flight of this.running.values()) flight.controller.abort(); this.running.clear(); }
}
