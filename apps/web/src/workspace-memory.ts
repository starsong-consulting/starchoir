import { z } from 'zod';
import { tiles, type WorkspaceLayout } from './workspace-layout.ts';

const KEY = 'starchoir.tab-workspace.v1';
const HASH = '#layout=1.';
const SHORT = /^#layout=([\w-]{12})$/;
const PREFIX = 'starchoir.layout.v1.';
const owned = new WeakMap<Document, string>();
const tree: z.ZodType<WorkspaceLayout> = z.lazy(() => z.discriminatedUnion('type', [
  z.object({ type: z.literal('tabs'), id: z.string(), active: z.string(), views: z.array(z.string()).min(1) }),
  z.object({ type: z.literal('split'), id: z.string(), axis: z.enum(['horizontal', 'vertical']), ratio: z.number().min(.05).max(.95), first: tree, second: tree }),
]));
const preview = z.object({ id: z.string(), session: z.string(), kind: z.enum(['file', 'folder', 'layout', 'attachment']), path: z.string(), fragment: z.string().optional(), minimized: z.boolean(), expanded: z.boolean(), mini: z.boolean(), floating: z.boolean().optional(), position: z.object({ left: z.number(), top: z.number() }).optional(), size: z.object({ width: z.number().positive().max(10000), height: z.number().positive().max(10000) }).optional() });
export type SavedPreview = z.infer<typeof preview>;
export const parsePreview = (value: unknown) => preview.safeParse(value).data;
export type PreviewLocation = Pick<SavedPreview, 'kind' | 'path' | 'fragment'>;
const snapshot = z.object({ mainClosed: z.boolean().optional(), route: z.string(), layout: tree, focus: z.string(), previews: z.array(preview) });
export type TabWorkspace = z.infer<typeof snapshot>;
export const workspaceRoute = () => window.location.pathname + window.location.search;

// Node IDs are internal to the current render. Store each view once, including inactive tabs.
function pack(node: WorkspaceLayout): unknown[] {
  return node.type === 'tabs' ? [node.views.indexOf(node.active), ...node.views]
    : [node.axis === 'horizontal' ? 'h' : 'v', node.ratio, pack(node.first), pack(node.second)];
}
function unpack(node: unknown, id = 'root'): WorkspaceLayout {
  if (!Array.isArray(node)) throw Error('Invalid layout');
  const [kind, ...args] = node;
  if (kind === 'h' || kind === 'v') return { type: 'split', id, axis: kind === 'h' ? 'horizontal' : 'vertical', ratio: args[0], first: unpack(args[1], id + 'l'), second: unpack(args[2], id + 'r') };
  if (!Number.isInteger(kind)) throw Error('Invalid tab index');
  return { type: 'tabs', id, active: args[kind], views: args };
}
function fragment(value: TabWorkspace) {
  if (value.layout.type === 'tabs' && value.layout.views.length === 1 && !value.mainClosed) return '';
  const focus = tiles(value.layout).flatMap(group => group.views).indexOf(value.focus);
  return HASH + encodeURIComponent(JSON.stringify([focus, !!value.mainClosed, pack(value.layout)]));
}
function valid(input: unknown) {
  const value = snapshot.parse(input);
  if (value.route !== workspaceRoute()) return;
  const groups = tiles(value.layout), ids = groups.flatMap(group => group.views);
  if (ids.includes('main') && new Set(ids).size === ids.length && groups.every(group => group.views.includes(group.active))) return value;
}
// Keep preview paths in tab history. Only the panel arrangement belongs in shared browser storage.
function layoutKeys() { return Object.keys(window.localStorage).filter(key => key.startsWith(PREFIX)); }
function compact(current: string, full: string) {
  if (!full) return '';
  try {
    const storage = window.localStorage;
    const previous = SHORT.exec(current)?.[1];
    if (previous && storage.getItem(PREFIX + previous)?.split(':', 2)[1] === full) return current;
    // A duplicated or reopened tab reads the same layout but forks on its first edit.
    let id = owned.get(window.document);
    if (!id) {
      id = crypto.randomUUID().slice(-12);
      const keys = layoutKeys().map(key => ({ key, at: Number(storage.getItem(key)?.split(':', 1)[0]) }));
      for (const old of keys.sort((a, b) => b.at - a.at).slice(99)) storage.removeItem(old.key);
      owned.set(window.document, id);
    }
    const key = PREFIX + id;
    if (storage.getItem(key)?.split(':', 2)[1] !== full) storage.setItem(key, `${Date.now()}:${full}`);
    return '#layout=' + id;
  } catch { return full; }
}
export function readTabWorkspace(): TabWorkspace | undefined {
  const hash = window.location.hash;
  let saved: TabWorkspace | undefined;
  try { saved = valid(JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null')); } catch { /* Firefox may restore only the URL. */ }
  const id = SHORT.exec(hash)?.[1];
  if (!id && !hash.startsWith(HASH)) return saved;
  try {
    const full = id ? window.localStorage.getItem(PREFIX + id)?.split(':', 2)[1] : hash;
    if (!full?.startsWith(HASH)) return window.history.state?.starchoirLayout === hash ? saved : undefined;
    const [index, mainClosed, packed] = JSON.parse(decodeURIComponent(full.slice(HASH.length)));
    const layout = unpack(packed);
    const focus = tiles(layout).flatMap(group => group.views)[index];
    // Only local state can supply file paths. A pasted URL cannot request a file preview.
    const local = window.history.state?.starchoirPreviews;
    const previews = saved && fragment(saved) === full ? saved.previews : local?.hash === hash ? local.previews : [];
    return valid({ route: workspaceRoute(), layout, focus, previews, mainClosed });
  } catch { return window.history.state?.starchoirLayout === hash ? saved : undefined; }
}
export function writeTabWorkspace(value: TabWorkspace | undefined) {
  try { if (value) window.sessionStorage.setItem(KEY, JSON.stringify(value)); else window.sessionStorage.removeItem(KEY); } catch { /* URL persistence is independent. */ }
  try {
    const current = window.location.hash;
    if (!value) {
      owned.delete(window.document);
      for (const key of layoutKeys()) window.localStorage.removeItem(key);
    }
    if (current && !current.startsWith(HASH) && !SHORT.test(current)) return;
    const hash = value ? compact(current, fragment(value)) : '';
    const state = window.history.state;
    const previews = value?.previews.length ? { hash, previews: value.previews } : undefined;
    if (current === hash && JSON.stringify(state?.starchoirPreviews) === JSON.stringify(previews)) return;
    window.history.replaceState({ ...state, starchoirLayout: hash || undefined, starchoirPreviews: previews }, '', workspaceRoute() + hash);
  } catch { /* Browser history limits must not interrupt pane interaction. */ }
}

/** A window opened for one preview starts with only that preview as a tab, its main pane closed. */
export function seedPreviewWorkspace(saved: SavedPreview) {
  const value: TabWorkspace = { route: workspaceRoute(), layout: { type: 'tabs', id: 'root', views: ['main', saved.id], active: saved.id }, focus: saved.id, previews: [{ ...saved, minimized: false, mini: false, floating: undefined }], mainClosed: true };
  try { window.sessionStorage.setItem(KEY, JSON.stringify(value)); } catch { /* Without session storage the window opens its session instead. */ }
}
