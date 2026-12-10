import { parseLayout, serializeLayout, type Frame, type PreviewLayout } from './preview-layout.ts';

/** Rearranged preview layouts, remembered per conversation in this browser. */
const KEY = 'starchoir-preview-layouts'; const LIMIT = 60;
const POPOUT = 'starchoir-preview-popout:'; const POPOUT_AGE = 30 * 24 * 3600 * 1000;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
interface Entry { source: string; root: Frame; maximized?: string; at: number }
export interface Arrangement { root: Frame; maximized?: string }
export interface Popout { session: string; title?: string; root: Frame; maximized?: string; base: string; file?: string; identity: string; source: string; flags: { folderApproval?: boolean; sessionGrant?: boolean; largeFileReads?: boolean }; at: number }

const local = (): Store | undefined => { try { return window.localStorage; } catch { return undefined; } };
function entries(store: Store): Record<string, Entry> {
  try { const value: unknown = JSON.parse(store.getItem(KEY) ?? '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, Entry> : {}; } catch { return {}; }
}
// A stored arrangement is checked like a layout file before it is shown.
function checked(root: unknown, maximized: unknown): Arrangement | undefined {
  try { const layout = parseLayout(JSON.stringify({ starchoirPreview: 1, root, ...(typeof maximized === 'string' ? { maximized } : {}) }), '/layout.starchoir-preview.json'); return { root: layout.root, maximized: layout.maximized }; } catch { return undefined; }
}
const name = (session: string, identity: string) => `${session}\n${identity}`;

/** The remembered arrangement of a layout, unless the layout it started from has changed since. */
export function loadArrangement(session: string, identity: string, source: string, store = local()): Arrangement | undefined {
  if (!store) return;
  const entry = entries(store)[name(session, identity)];
  return entry?.source === source ? checked(entry.root, entry.maximized) : undefined;
}
export function saveArrangement(session: string, identity: string, source: string, arrangement: Arrangement | undefined, store = local(), now = Date.now()) {
  if (!store) return;
  const all = entries(store); const key = name(session, identity);
  if (arrangement) all[key] = { source, root: arrangement.root, ...(arrangement.maximized ? { maximized: arrangement.maximized } : {}), at: now }; else delete all[key];
  const kept = Object.entries(all).sort((a, b) => (b[1].at ?? 0) - (a[1].at ?? 0)).slice(0, LIMIT);
  try { store.setItem(KEY, JSON.stringify(Object.fromEntries(kept))); } catch { /* A full store only loses the arrangement. */ }
}

/** Hands a layout to a browser window of its own; returns the address to open. */
export function storePopout(popout: Omit<Popout, 'at'>, store = local(), now = Date.now()) {
  if (!store) return;
  const id = crypto.randomUUID();
  try {
    const stale = Object.keys(window.localStorage).filter(key => key.startsWith(POPOUT) && now - (JSON.parse(window.localStorage.getItem(key) ?? '{}').at ?? 0) > POPOUT_AGE);
    for (const key of stale) store.removeItem(key);
    store.setItem(POPOUT + id, JSON.stringify({ ...popout, at: now }));
  } catch { return; }
  return `/?preview-layout=${id}`;
}
export function loadPopout(id: string, store = local()): Popout | undefined {
  if (!store || !/^[a-f0-9-]{36}$/i.test(id)) return;
  try {
    const value = JSON.parse(store.getItem(POPOUT + id) ?? 'null') as Popout | null;
    const arrangement = value && typeof value.session === 'string' && checked(value.root, value.maximized);
    return value && arrangement ? { ...value, ...arrangement, base: String(value.base || '/'), flags: value.flags ?? {} } : undefined;
  } catch { return undefined; }
}
export const layoutFileText = (layout: PreviewLayout) => `${serializeLayout(layout)}\n`;
