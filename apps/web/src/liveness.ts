/**
 * Tells the coordinator when a page died without a word, such as a renderer killed for memory while typing.
 * A visible page writes a heartbeat; a page that unloads normally marks it clean. The next load of the same tab
 * finds a heartbeat that stayed unclean and reports what it last knew.
 */
const TAB = 'starchoir.tab-id';
const BEAT_MS = 5000;
/** A heartbeat this recent when the page next loads means it died while in use, not that the tab sat in the background. */
const RECENT_MS = 60_000;
interface Heartbeat { at: number; clean: boolean; visible: boolean; typing: boolean; heapUsed?: number; heapLimit?: number; nodes: number; path: string; error?: string; id: string }
export interface UncleanExit { kind: 'unclean-exit'; ago: number; typing: boolean; heapUsedMb?: number; heapLimitMb?: number; nodes: number; path: string; error?: string }

const mb = (bytes?: number) => bytes === undefined ? undefined : Math.round(bytes / 1_048_576);
export function startLiveness(): UncleanExit | undefined {
  let report: UncleanExit | undefined;
  try {
    const tab = window.sessionStorage.getItem(TAB) ?? crypto.randomUUID(); window.sessionStorage.setItem(TAB, tab);
    const key = `starchoir.liveness.${tab}`; const id = crypto.randomUUID();
    // Every tab leaves a heartbeat key behind; drop those of tabs not seen for a day.
    for (const other of Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i) ?? '')) {
      if (!other.startsWith('starchoir.liveness.') || other === key) continue;
      try { if (Date.now() - ((JSON.parse(window.localStorage.getItem(other) ?? '{}') as { at?: number }).at ?? 0) > 86_400_000) window.localStorage.removeItem(other); } catch { window.localStorage.removeItem(other); }
    }
    const previous = JSON.parse(window.localStorage.getItem(key) ?? 'null') as Heartbeat | null;
    if (previous && !previous.clean && previous.visible && previous.id !== id && Date.now() - previous.at < RECENT_MS + BEAT_MS) {
      report = { kind: 'unclean-exit', ago: Math.round((Date.now() - previous.at) / 1000), typing: previous.typing, heapUsedMb: mb(previous.heapUsed), heapLimitMb: mb(previous.heapLimit), nodes: previous.nodes, path: previous.path.replace(/[A-Za-z0-9_-]{20,}/g, '…'), ...(previous.error ? { error: previous.error } : {}) };
    }
    let error: string | undefined;
    const beat = (clean = false) => {
      const memory = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
      const active = document.activeElement;
      const value: Heartbeat = { at: Date.now(), clean, visible: document.visibilityState === 'visible', typing: active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement, heapUsed: memory?.usedJSHeapSize, heapLimit: memory?.jsHeapSizeLimit, nodes: document.getElementsByTagName('*').length, path: window.location.pathname.replace(/\/[^/]*$/, '/…'), error, id };
      try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* A full store only loses the report. */ }
    };
    window.addEventListener('error', event => { error = String(event.message).slice(0, 160); });
    window.addEventListener('unhandledrejection', event => { error = String((event.reason as Error | undefined)?.message ?? event.reason).slice(0, 160); });
    window.addEventListener('pagehide', () => beat(true));
    document.addEventListener('visibilitychange', () => beat());
    beat(); window.setInterval(() => { if (document.visibilityState === 'visible') beat(); }, BEAT_MS);
  } catch { /* Without storage there is nothing to compare against. */ }
  return report;
}

/** Sends what a dead page left behind. The coordinator only writes it to its log. */
export function reportUncleanExit(report: UncleanExit | undefined) {
  if (!report) return;
  void fetch('/api/client-report', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report), keepalive: true }).catch(() => {});
}
