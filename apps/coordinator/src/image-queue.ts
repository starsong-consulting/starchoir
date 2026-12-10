// One image relay per session leaves the other file slot available for folder pages.
// A click can go next without interrupting the version-bound transfer already in progress.
export class ImageQueue {
  constructor(private readonly limit = 1) {}
  private sessions = new Map<string, { active:number; preview: (() => void)[]; thumb: (() => void)[] }>();
  async acquire(session: string, small: boolean) {
    let queue = this.sessions.get(session);
    if (!queue) { queue = { active:0, preview: [], thumb: [] }; this.sessions.set(session, queue); }
    if (queue.active >= this.limit) await new Promise<void>(resolve => queue![small ? 'thumb' : 'preview'].push(resolve));
    else queue.active++;
    return () => {
      const next = queue.preview.shift() ?? queue.thumb.shift();
      if (next) next(); else if (--queue.active===0) this.sessions.delete(session);
    };
  }
}
