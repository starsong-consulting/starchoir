import { z } from 'zod';
import { playbackFormat } from '../../../packages/protocol/src/playback.ts';

/** A composite preview: one window made of frames. Agents author it as a `*.starchoir-preview.json` file (docs/preview-layouts.md). */
// Layouts written before the renames use .conning-preview.json or .pirc-preview.json and a matching marker.
export const LAYOUT_FILE = /\.(?:starchoir|conning|pirc)-preview\.json$/i;
export const LAYOUT_BYTES = 256 * 1024;

// A path on the session's host, absolute or relative to the layout file. No URLs, UNC shares or control characters.
const safePath = (value: string) => !/[\x00-\x1f\x7f]/.test(value) && !/^[\\/]{2}/.test(value) && !/^[A-Za-z][\w+.-]+:/.test(value);
const path = z.string().min(1).max(4096).refine(safePath, 'must be a plain file path');
const IMAGE = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg)$/i;
const comparePath = path.refine(value => !!playbackFormat(value) || IMAGE.test(value), 'must be an audio or video file, or an image');
const title = z.string().max(200).optional();
const id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'must be 1 to 40 letters, digits, "-" or "_"');
const common = { id: id.optional(), title };

/** swipe and onion lay two images over each other. */
export type CompareView = 'grid' | 'single' | 'swipe' | 'onion';
export type FileView = 'source' | 'preview' | 'split';
/** solo: one plays at a time. sync: one at a time, and a take starts where the last one was. together: all play in step. free: independent. */
export type ComparePlayback = 'solo' | 'sync' | 'together' | 'free';
/** `caption`: Markdown shown under the file. */
export interface FileFrame { type: 'file'; id: string; title?: string; path?: string; view?: FileView; caption?: string }
export interface NoteFrame { type: 'note'; id: string; title?: string; text: string }
export interface CompareFrame { type: 'compare'; id: string; title?: string; items: { path: string; title?: string; caption?: string }[]; view?: CompareView; playback?: ComparePlayback }
export interface ListFrame { type: 'list'; id: string; title?: string; target?: string; items: { title?: string; path?: string; open?: Record<string, string> }[] }
export interface FolderFrame { type: 'folder'; id: string; title?: string; path: string; target?: string }
export interface SplitFrame { type: 'row' | 'column'; id: string; children: Frame[]; sizes?: number[] }
export type LeafFrame = FileFrame | NoteFrame | CompareFrame | ListFrame | FolderFrame;
export type Frame = LeafFrame | SplitFrame;
/** Buttons on every file and comparison take; the chosen ones go back to the session as one message. */
export interface LayoutChoices { options: string[]; prompt?: string }
export interface PreviewLayout { title?: string; root: Frame; maximized?: string; choices?: LayoutChoices }
// What a layout file holds: ids are optional and paths are not resolved yet.
type Loose<T> = Omit<T, 'id'> & { id?: string };
interface DraftSplit { type: 'row' | 'column'; id?: string; children: DraftFrame[]; sizes?: number[] }
type DraftFrame = Loose<FileFrame> | Loose<NoteFrame> | Loose<CompareFrame> | Loose<ListFrame> | Loose<FolderFrame> | DraftSplit;

const frame: z.ZodType<DraftFrame> = z.lazy(() => z.discriminatedUnion('type', [
  z.object({ type: z.literal('file'), ...common, path: path.optional(), view: z.enum(['source', 'preview', 'split']).optional(), caption: z.string().max(4000).optional() }),
  z.object({ type: z.literal('note'), ...common, text: z.string().max(20_000) }),
  z.object({ type: z.literal('compare'), ...common, items: z.array(z.object({ path: comparePath, title, caption: z.string().max(4000).optional() })).min(1).max(16), view: z.enum(['grid', 'single', 'swipe', 'onion']).optional(), playback: z.enum(['solo', 'sync', 'together', 'free']).optional() }),
  z.object({ type: z.literal('list'), ...common, target: id.optional(), items: z.array(z.object({ title, path: path.optional(), open: z.record(id, path).optional() }).refine(item => item.path || item.open && Object.keys(item.open).length, 'needs "path" or "open"')).min(1).max(200) }),
  z.object({ type: z.literal('folder'), ...common, path, target: id.optional() }),
  z.object({ type: z.enum(['row', 'column']), id: id.optional(), children: z.array(frame).min(1), sizes: z.array(z.number().positive().max(100)).optional() }),
]));
const document = z.object({ starchoirPreview: z.literal(1), title, root: frame, maximized: id.optional(), choices: z.object({ options: z.array(z.string().min(1).max(40)).min(2).max(6), prompt: z.string().max(400).optional() }).strict().optional() });

export function leaves(root: Frame): LeafFrame[] { return isSplit(root) ? root.children.flatMap(leaves) : [root]; }
function all(root: Frame): Frame[] { return isSplit(root) ? [root, ...root.children.flatMap(all)] : [root]; }
export const isSplit = (value: { type: string }): value is SplitFrame => value.type === 'row' || value.type === 'column';
export const baseName = (value: string) => value.replace(/\/+$/, '').split('/').at(-1) || value;
export const folderOf = (value: string) => { const cut = value.replace(/\/+$/, '').lastIndexOf('/'); return cut < 0 ? '' : cut === 0 ? '/' : value.slice(0, cut); };
/** Resolves a path from a layout against the folder that holds it; "." and ".." segments collapse. */
export function resolvePath(value: string, base: string) {
  const text = value.replace(/\\/g, '/'); const root = /^(?:[A-Za-z]:)?\//.exec(text)?.[0] ?? /^(?:[A-Za-z]:)?\//.exec(base)?.[0] ?? '';
  const parts: string[] = [];
  for (const part of (/^(?:[A-Za-z]:)?\//.test(text) ? text : `${base}/${text}`).slice(root.length).split('/')) {
    if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part);
  }
  return root + parts.join('/');
}
export function nextFrameId(root: Frame) { const used = new Set(all(root).map(item => item.id)); let n = used.size + 1; while (used.has(`f${n}`)) n++; return `f${n}`; }

/** Validates a layout file's text and resolves its paths against the file's folder. Throws with a readable reason. */
export function parseLayout(text: string, file: string): PreviewLayout {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('This preview layout is not valid JSON.'); }
  const { conningPreview, pircPreview, ...rest } = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const parsed = document.safeParse((conningPreview === 1 || pircPreview === 1) && !('starchoirPreview' in rest) ? { starchoirPreview: 1, ...rest } : raw);
  if (!parsed.success) { const issue = parsed.error.issues[0]; throw new Error(`Invalid preview layout at ${issue.path.join('.') || 'top level'}: ${issue.message}.`); }
  const base = folderOf(file); const used = new Set<string>(); let generated = 0;
  const claim = (value?: string) => {
    if (value !== undefined) { if (used.has(value)) throw new Error(`Invalid preview layout: frame id "${value}" is used twice.`); used.add(value); }
  };
  const walk = (value: DraftFrame) => { claim(value.id); if ('children' in value) value.children.forEach(walk); };
  walk(parsed.data.root);
  const fresh = () => { let next: string; do next = `f${++generated}`; while (used.has(next)); used.add(next); return next; };
  const at = (value: string) => resolvePath(value, base);
  const build = (value: DraftFrame): Frame => {
    const frameId = value.id ?? fresh();
    switch (value.type) {
      case 'row': case 'column': if (!('children' in value)) throw new Error('Invalid preview layout.'); return { type: value.type, id: frameId, children: value.children.map(build), ...(value.sizes?.length === value.children.length ? { sizes: value.sizes } : {}) };
      case 'file': return { ...value, id: frameId, ...(value.path ? { path: at(value.path) } : {}) };
      case 'compare': return { ...value, id: frameId, items: value.items.map(item => ({ ...item, path: at(item.path) })) };
      case 'list': return { ...value, id: frameId, items: value.items.map(item => ({ ...item, ...(item.path ? { path: at(item.path) } : {}), ...(item.open ? { open: Object.fromEntries(Object.entries(item.open).map(([key, target]) => [key, at(target)])) } : {}) })) };
      case 'folder': return { ...value, id: frameId, path: at(value.path) };
      default: return { ...value, id: frameId };
    }
  };
  const root = build(parsed.data.root);
  const files = new Set(leaves(root).filter(item => item.type === 'file').map(item => item.id));
  for (const item of leaves(root)) {
    const targets = item.type === 'list' ? [item.target, ...item.items.flatMap(entry => Object.keys(entry.open ?? {}))] : item.type === 'folder' ? [item.target] : [];
    for (const target of targets) if (target !== undefined && !files.has(target)) throw new Error(`Invalid preview layout: "${target}" is not the id of a file frame.`);
  }
  const maximized = parsed.data.maximized;
  if (maximized !== undefined && !leaves(root).some(item => item.id === maximized)) throw new Error(`Invalid preview layout: "${maximized}" is not the id of a frame to maximize.`);
  return { title: parsed.data.title, root, ...(maximized ? { maximized } : {}), ...(parsed.data.choices ? { choices: parsed.data.choices } : {}) };
}
export function serializeLayout(layout: PreviewLayout) { return JSON.stringify({ starchoirPreview: 1, ...(layout.title ? { title: layout.title } : {}), ...(layout.maximized ? { maximized: layout.maximized } : {}), ...(layout.choices ? { choices: layout.choices } : {}), root: layout.root }, null, 2); }

export type FileKind = 'folder' | 'audio' | 'video' | 'image' | 'document';
export function fileKind(value: string): FileKind {
  if (value.endsWith('/')) return 'folder';
  return playbackFormat(value)?.kind ?? (IMAGE.test(value) ? 'image' : 'document');
}
const media = (value?: string) => !!value && !!playbackFormat(value);
/** The file frame a path opens in: the named one, else one showing the same kind of file, else an empty one, else the first. */
export function routeTarget(root: Frame, value: string, preferred?: string) {
  const frames = leaves(root).filter((item): item is FileFrame => item.type === 'file');
  const kind = fileKind(value);
  return (frames.find(item => item.id === preferred) ?? frames.find(item => item.path && fileKind(item.path) === kind) ?? frames.find(item => !item.path) ?? frames.find(item => !!item.path && media(item.path) === media(value)) ?? frames[0])?.id;
}
export function updateFrame(root: Frame, frameId: string, change: (value: Frame) => Frame): Frame {
  if (root.id === frameId) return change(root);
  return isSplit(root) ? { ...root, children: root.children.map(child => updateFrame(child, frameId, change)) } : root;
}
export const openPath = (root: Frame, frameId: string, value: string) => updateFrame(root, frameId, item => item.type === 'file' ? { ...item, path: value } : item);
function parentOf(root: Frame, frameId: string): SplitFrame | undefined {
  if (!isSplit(root)) return;
  if (root.children.some(child => child.id === frameId)) return root;
  for (const child of root.children) { const found = parentOf(child, frameId); if (found) return found; }
}
export const findFrame = (root: Frame, frameId: string) => all(root).find(item => item.id === frameId);
export const frameParent = parentOf;

/** Shares of a row or column, one per child, adding up to 1. Missing or mismatched sizes give equal shares. */
export function normalizeSizes(sizes: readonly number[] | undefined, count: number): number[] {
  const valid = sizes?.length === count && sizes.every(value => Number.isFinite(value) && value > 0);
  const total = valid ? sizes.reduce((sum, value) => sum + value, 0) : count;
  return Array.from({ length: count }, (_, index) => (valid ? sizes[index] : 1) / total);
}
// Sizes are stored as percentages, the same relative weights a layout file may carry.
const percent = (shares: number[]) => shares.map(value => Math.min(100, Math.max(.01, Math.round(value * 10000) / 100)));
const split = (type: 'row' | 'column', id: string, children: Frame[], sizes?: number[]): SplitFrame => ({ type, id, children, ...(sizes?.length === children.length ? { sizes } : {}) });
function withChild(parent: SplitFrame, index: number, added: Frame) {
  const children = [...parent.children]; children.splice(index, 0, added);
  if (!parent.sizes) return split(parent.type, parent.id, children);
  const share = 1 / children.length; const shares = normalizeSizes(parent.sizes, parent.children.length).map(value => value * (1 - share)); shares.splice(index, 0, share);
  return split(parent.type, parent.id, children, percent(shares));
}
// A row or column with one child gives way to it, and one nested in another of the same direction joins it, keeping every frame's share.
function tidy(frame: Frame): Frame {
  if (!isSplit(frame)) return frame;
  const children = frame.children.map(tidy);
  if (children.length === 1) return children[0];
  const nested = (child: Frame): child is SplitFrame => isSplit(child) && child.type === frame.type;
  if (!children.some(nested)) return children.every((child, index) => child === frame.children[index]) ? frame : split(frame.type, frame.id, children, frame.sizes);
  const outer = normalizeSizes(frame.sizes, children.length); const flat: Frame[] = []; const shares: number[] = [];
  children.forEach((child, index) => {
    if (!nested(child)) { flat.push(child); shares.push(outer[index]); return; }
    const inner = normalizeSizes(child.sizes, child.children.length);
    child.children.forEach((item, at) => { flat.push(item); shares.push(outer[index] * inner[at]); });
  });
  return split(frame.type, frame.id, flat, percent(shares));
}

/** Swaps a frame with its neighbor in the same row or column. */
export function moveFrame(root: Frame, frameId: string, delta: -1 | 1): Frame {
  const parent = parentOf(root, frameId); if (!parent) return root;
  const from = parent.children.findIndex(child => child.id === frameId), to = from + delta;
  if (to < 0 || to >= parent.children.length) return root;
  const children = [...parent.children]; [children[from], children[to]] = [children[to], children[from]];
  return updateFrame(root, parent.id, () => split(parent.type, parent.id, children, parent.sizes));
}
/** Removes a frame; its neighbors share the room it leaves. The last frame stays. */
export function removeFrame(root: Frame, frameId: string): Frame {
  const parent = parentOf(root, frameId); if (!parent) return root;
  const index = parent.children.findIndex(child => child.id === frameId);
  const children = parent.children.filter(child => child.id !== frameId);
  const sizes = parent.sizes && percent(normalizeSizes(parent.sizes.filter((_, at) => at !== index), children.length));
  return tidy(updateFrame(root, parent.id, () => split(parent.type, parent.id, children, sizes)));
}
export type Edge = 'left' | 'right' | 'top' | 'bottom';
export type Zone = Edge | 'center';
/** Puts a new frame at an edge of a frame, or of a whole row or column (the root's id docks it to a side of the layout). */
export function insertFrame(root: Frame, targetId: string, edge: Edge, added: Frame): Frame {
  const direction = edge === 'left' || edge === 'right' ? 'row' : 'column'; const before = edge === 'left' || edge === 'top';
  const target = findFrame(root, targetId); if (!target) return root;
  const parent = parentOf(root, targetId);
  let next: Frame;
  if (isSplit(target) && target.type === direction) next = updateFrame(root, target.id, () => withChild(target, before ? 0 : target.children.length, added));
  else if (parent?.type === direction) next = updateFrame(root, parent.id, () => withChild(parent, parent.children.findIndex(child => child.id === targetId) + (before ? 0 : 1), added));
  else {
    const splitId = nextFrameId({ type: 'row', id: added.id, children: [root] });
    next = updateFrame(root, targetId, item => split(direction, splitId, before ? [added, item] : [item, added]));
  }
  return next;
}
/** Puts a new frame beside (row) or below (column) an existing one. */
export const splitFrame = (root: Frame, frameId: string, direction: 'row' | 'column', added: Frame) => insertFrame(root, frameId, direction === 'row' ? 'right' : 'bottom', added);
/** Exchanges the places of two frames; each takes the other's size. */
export function swapFrames(root: Frame, first: string, second: string): Frame {
  const a = findFrame(root, first), b = findFrame(root, second);
  if (!a || !b || a === b || isSplit(a) || isSplit(b)) return root;
  const walk = (item: Frame): Frame => item.id === first ? b : item.id === second ? a : isSplit(item) ? { ...item, children: item.children.map(walk) } : item;
  return walk(root);
}
/** Drops a frame onto another: the center swaps the two, an edge moves the frame to that side of the target. */
export function placeFrame(root: Frame, sourceId: string, targetId: string, zone: Zone): Frame {
  const source = findFrame(root, sourceId);
  if (!source || isSplit(source) || sourceId === targetId) return root;
  if (zone === 'center') return swapFrames(root, sourceId, targetId);
  const rest = removeFrame(root, sourceId); if (rest === root) return root;
  // Removing the frame can dissolve the row or column that was the target; the layout as a whole stands in for it.
  const next = insertFrame(rest, findFrame(rest, targetId) ? targetId : rest.id, zone, source);
  return next === rest ? root : next;
}
/** Turns the row holding a frame into a column, or back. */
export function rotateFrame(root: Frame, frameId: string): Frame {
  const parent = parentOf(root, frameId); if (!parent) return root;
  return tidy(updateFrame(root, parent.id, () => split(parent.type === 'row' ? 'column' : 'row', parent.id, parent.children, parent.sizes)));
}
/** Moves the divider after child `index` by `delta` (a share of the row or column), keeping both neighbors at least `min` wide. */
export function resizeSplit(root: Frame, splitId: string, index: number, shares: readonly number[], delta: number, min = .08): Frame {
  const target = findFrame(root, splitId);
  if (!target || !isSplit(target) || shares.length !== target.children.length || index < 0 || index >= shares.length - 1) return root;
  const pair = shares[index] + shares[index + 1]; const floor = Math.min(min, pair / 2);
  const next = [...shares]; next[index] = Math.min(pair - floor, Math.max(floor, shares[index] + delta)); next[index + 1] = pair - next[index];
  return updateFrame(root, splitId, () => split(target.type, target.id, target.children, percent(next)));
}
export function equalizeSplit(root: Frame, splitId: string): Frame {
  const target = findFrame(root, splitId); if (!target || !isSplit(target)) return root;
  return updateFrame(root, splitId, () => split(target.type, target.id, target.children, percent(normalizeSizes(undefined, target.children.length))));
}
export const canMove = (root: Frame, frameId: string, delta: -1 | 1) => moveFrame(root, frameId, delta) !== root;
export const hasParent = (root: Frame, frameId: string) => !!parentOf(root, frameId);

/** Where things sit, as shares of the layout's width and height. */
export interface Rect { x: number; y: number; w: number; h: number }
export interface Divider { split: string; index: number; direction: 'row' | 'column'; rect: Rect; shares: number[]; /** The row's width or column's height, as a share of the layout. */ extent: number }
export interface Tiling { frames: Map<string, Rect>; dividers: Divider[] }
// Pixels a frame is content with until someone sizes it: players and lists do not need half the window.
function natural(frame: Frame, direction: 'row' | 'column'): number | undefined {
  if (direction === 'row') return frame.type === 'list' ? 240 : frame.type === 'folder' ? 280 : undefined;
  if (frame.type === 'file') return frame.path && fileKind(frame.path) === 'audio' ? 220 : undefined;
  if (frame.type === 'list') return 44 + 34 * Math.min(4, Math.ceil(frame.items.length / 3));
  if (frame.type === 'compare' && frame.items.every(item => fileKind(item.path) === 'audio')) return 250;
}
function sharesOf(frame: SplitFrame, pixels: number): number[] {
  const count = frame.children.length;
  if (frame.sizes?.length === count) return normalizeSizes(frame.sizes, count);
  const wanted = frame.children.map(child => natural(child, frame.type)); const sized = wanted.filter(value => value !== undefined);
  if (!sized.length || pixels <= 0) return normalizeSizes(undefined, count);
  if (sized.length === count) return normalizeSizes(sized, count);
  const total = sized.reduce((sum, value) => sum + value, 0); const scale = Math.min(1, pixels * .55 / total);
  const rest = (pixels - total * scale) / (count - sized.length);
  return normalizeSizes(wanted.map(value => value === undefined ? rest : value * scale), count);
}
/** Lays the tree out in a box of the given pixel size. Frames without sizes get natural ones, which depend on that size. */
export function tileLayout(root: Frame, width = 1100, height = 700): Tiling {
  const frames = new Map<string, Rect>(); const dividers: Divider[] = [];
  const place = (frame: Frame, rect: Rect) => {
    if (!isSplit(frame)) { frames.set(frame.id, rect); return; }
    const row = frame.type === 'row'; const extent = row ? rect.w : rect.h;
    const shares = sharesOf(frame, extent * (row ? width : height)); let offset = 0;
    frame.children.forEach((child, index) => {
      const size = shares[index] * extent;
      place(child, row ? { x: rect.x + offset, y: rect.y, w: size, h: rect.h } : { x: rect.x, y: rect.y + offset, w: rect.w, h: size });
      offset += size;
      if (index < shares.length - 1) dividers.push({ split: frame.id, index, direction: frame.type, shares, extent, rect: row ? { x: rect.x + offset, y: rect.y, w: 0, h: rect.h } : { x: rect.x, y: rect.y + offset, w: rect.w, h: 0 } });
    });
  };
  place(root, { x: 0, y: 0, w: 1, h: 1 });
  return { frames, dividers };
}
// The smallest useful size of a frame in pixels: below it a picture or player turns into a sliver.
function minimum(frame: LeafFrame): [number, number] {
  if (frame.type === 'note') return [180, 100];
  if (frame.type === 'list') return [200, 120];
  if (frame.type === 'folder') return [240, 180];
  const paths = frame.type === 'compare' ? frame.items.map(item => item.path) : frame.path ? [frame.path] : [];
  const audio = paths.length > 0 && paths.every(path => fileKind(path) === 'audio');
  if (audio) return [frame.type === 'compare' ? 280 : 240, 140];
  return frame.type === 'compare' ? [320, 220] : [240, 180];
}
/** How much larger than the box the layout must be so no frame drops below its minimum; the box then scrolls. */
export function minimumScale(root: Frame, tiling: Tiling, width: number, height: number) {
  let x = 1, y = 1;
  if (!width || !height) return { x, y };
  for (const frame of leaves(root)) {
    const rect = tiling.frames.get(frame.id); if (!rect) continue;
    const [w, h] = minimum(frame);
    x = Math.max(x, w / Math.max(1, rect.w * width)); y = Math.max(y, h / Math.max(1, rect.h * height));
  }
  return { x: Math.min(x, 6), y: Math.min(y, 6) };
}
export type Direction = 'left' | 'right' | 'up' | 'down';
/** The frame next to one in a direction: the nearest that faces it, and of those the one sharing most of its edge. */
export function neighborFrame(tiling: Tiling, frameId: string, direction: Direction): string | undefined {
  const from = tiling.frames.get(frameId); if (!from) return;
  const horizontal = direction === 'left' || direction === 'right'; const eps = 1e-6;
  let best: { id: string; gap: number; overlap: number } | undefined;
  for (const [id, rect] of tiling.frames) {
    if (id === frameId) continue;
    const gap = direction === 'right' ? rect.x - (from.x + from.w) : direction === 'left' ? from.x - (rect.x + rect.w) : direction === 'down' ? rect.y - (from.y + from.h) : from.y - (rect.y + rect.h);
    const overlap = horizontal ? Math.min(from.y + from.h, rect.y + rect.h) - Math.max(from.y, rect.y) : Math.min(from.x + from.w, rect.x + rect.w) - Math.max(from.x, rect.x);
    if (gap < -eps || overlap <= eps) continue;
    if (!best || gap < best.gap - eps || Math.abs(gap - best.gap) <= eps && overlap > best.overlap) best = { id, gap, overlap };
  }
  return best?.id;
}
export function frameAt(tiling: Tiling, x: number, y: number): string | undefined {
  for (const [id, rect] of tiling.frames) if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) return id;
}
/** The drop zone under a point inside a frame (both 0 to 1): an edge within a quarter of it, else the center. */
export function zoneAt(x: number, y: number): Zone {
  const edges: [number, Edge][] = [[x, 'left'], [1 - x, 'right'], [y, 'top'], [1 - y, 'bottom']];
  const [distance, edge] = edges.reduce((nearest, item) => item[0] < nearest[0] ? item : nearest);
  return distance < .25 ? edge : 'center';
}
/** The part of a frame a drop on that zone would take. */
export function zoneRect(rect: Rect, zone: Zone): Rect {
  switch (zone) {
    case 'left': return { ...rect, w: rect.w / 2 };
    case 'right': return { ...rect, x: rect.x + rect.w / 2, w: rect.w / 2 };
    case 'top': return { ...rect, h: rect.h / 2 };
    case 'bottom': return { ...rect, y: rect.y + rect.h / 2, h: rect.h / 2 };
    default: return rect;
  }
}

/**
 * Short names for files shown together: the file name where it is unique, and where several files share one the
 * shortest ending of their paths that tells them apart (`foo/file.mp3`, `bar/file.mp3`).
 */
export function distinctNames(paths: readonly string[]): Map<string, string> {
  const unique = [...new Set(paths.filter(Boolean))], parts = new Map(unique.map(path => [path, path.replace(/\/+$/, '').split('/').filter(Boolean)] as const));
  const byName = new Map<string, string[]>();
  for (const path of unique) { const name = parts.get(path)!.at(-1) ?? path; byName.set(name, [...byName.get(name) ?? [], path]); }
  const names = new Map<string, string>();
  for (const [name, group] of byName) {
    for (const path of group) {
      const own = parts.get(path)!; let depth = 1;
      // Each path takes the fewest trailing segments no other path of the same name shares.
      while (group.length > 1 && depth < own.length && group.some(other => other !== path && parts.get(other)!.slice(-depth).join('/') === own.slice(-depth).join('/'))) depth++;
      names.set(path, group.length > 1 ? own.slice(-depth).join('/') || name : name);
    }
  }
  return names;
}
/** The paths a layout's frames name, for `distinctNames`. */
export function framePaths(root: Frame): string[] {
  return leaves(root).flatMap(frame => frame.type === 'file' ? frame.path ? [frame.path] : [] : frame.type === 'compare' ? frame.items.map(item => item.path) : frame.type === 'list' ? frame.items.flatMap(item => item.path ? [item.path] : []) : []);
}

export function frameLabel(frame: LeafFrame, names?: ReadonlyMap<string, string>): string {
  if (frame.title) return frame.title;
  switch (frame.type) {
    case 'file': return frame.path ? names?.get(frame.path) ?? baseName(frame.path) : 'Empty frame';
    case 'compare': return 'Comparison';
    case 'list': return 'Files';
    case 'folder': return `${baseName(frame.path)}/`;
    default: return 'Note';
  }
}

export type Preset = 'single' | 'columns-2' | 'rows-2' | 'columns-3' | 'grid-4' | 'media-text' | 'list-viewer';
export const PRESETS: { id: Preset; label: string; hint: string }[] = [
  { id: 'single', label: 'Single', hint: 'Show only the focused frame' },
  { id: 'columns-2', label: '2 side by side', hint: 'Two columns' },
  { id: 'rows-2', label: '2 stacked', hint: 'Two rows' },
  { id: 'columns-3', label: '3 columns', hint: 'Three columns' },
  { id: 'grid-4', label: '2x2 grid', hint: 'Four frames in a grid' },
  { id: 'media-text', label: 'Media plus text', hint: 'Players and pictures on the left, text on the right' },
  { id: 'list-viewer', label: 'List plus viewer', hint: 'Lists and folders in a narrow column beside the viewers' },
];
const showsMedia = (frame: LeafFrame) => frame.type === 'compare' || frame.type === 'file' && !!frame.path && fileKind(frame.path) !== 'document';
/** Rearranges the frames of a layout into a preset. Every frame is kept; spare ones stack in the last slot and missing ones start empty. */
export function applyPreset(root: Frame, preset: Preset, base = '/'): Frame {
  if (preset === 'single') return root;
  const frames = leaves(root); const used = new Set(frames.map(item => item.id)); let counter = 0;
  const fresh = () => { let next: string; do next = `f${++counter}`; while (used.has(next)); used.add(next); return next; };
  const empty = (): Frame => ({ type: 'file', id: fresh() });
  const group = (items: Frame[], direction: 'row' | 'column'): Frame => items.length === 0 ? empty() : items.length === 1 ? items[0] : split(direction, fresh(), items);
  // One frame per slot, the spare ones together in the last.
  const slots = (count: number, stack: 'row' | 'column') => Array.from({ length: count }, (_, index) => index < count - 1 ? frames[index] ?? empty() : group(frames.slice(index), stack));
  switch (preset) {
    case 'columns-2': return split('row', fresh(), slots(2, 'column'));
    case 'rows-2': return split('column', fresh(), slots(2, 'row'));
    case 'columns-3': return split('row', fresh(), slots(3, 'column'));
    case 'grid-4': { const [a, b, c, d] = slots(4, 'column'); return split('column', fresh(), [split('row', fresh(), [a, b]), split('row', fresh(), [c, d])]); }
    case 'media-text': return split('row', fresh(), [group(frames.filter(showsMedia), 'column'), group(frames.filter(item => !showsMedia(item)), 'column')], [60, 40]);
    default: {
      const lists: Frame[] = frames.filter(item => item.type === 'list' || item.type === 'folder');
      return split('row', fresh(), [lists.length ? group(lists, 'column') : { type: 'folder', id: fresh(), path: base || '/' }, group(frames.filter(item => !lists.includes(item)), 'column')], [28, 72]);
    }
  }
}

function hashText(text: string) { let hash = 2166136261; for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619); return (hash >>> 0).toString(36); }
/** What a rearranged layout is remembered under: its file, or for one composed in the browser the files it started with. */
export function layoutIdentity(layout: PreviewLayout, file?: string) {
  if (file) return `file:${file}`;
  const paths = leaves(layout.root).flatMap(item => item.type === 'compare' ? item.items.map(entry => entry.path) : item.type === 'file' || item.type === 'folder' ? item.path ?? [] : []);
  return `set:${hashText([...new Set(paths)].sort().join('\n'))}`;
}
/** Changes when the layout a rearrangement started from changes, so an edited file wins over a remembered arrangement. */
export const layoutSource = (layout: PreviewLayout) => hashText(serializeLayout(layout));

/** A starting layout for files opened together: media to compare, the other files in a list beside a viewer, folders to browse. */
export function layoutFromFiles(paths: string[], current?: string): PreviewLayout {
  const unique = [...new Set(paths)]; let n = 0; const next = () => `f${++n}`;
  const folders = unique.filter(item => item.endsWith('/')).slice(0, 2);
  const files = unique.filter(item => !item.endsWith('/'));
  const comparable = (items: string[]) => items.length >= 2 && items.length <= 16;
  // Takes to compare: the audio and video, or without those the pictures.
  const players = files.filter(item => media(item)); const pictures = files.filter(item => fileKind(item) === 'image');
  const takes = comparable(players) ? players : comparable(pictures) && !players.length ? pictures : []; const compare = takes.length > 0;
  const rest = files.filter(item => !takes.includes(item));
  const parts: Frame[] = [];
  if (compare) parts.push({ type: 'compare', id: next(), items: takes.map(item => ({ path: item })) });
  if (rest.length === 1) parts.push({ type: 'file', id: next(), path: rest[0] });
  else if (rest.length) {
    const viewer = next();
    parts.push({ type: 'column', id: next(), children: [{ type: 'file', id: viewer, path: current && rest.includes(current) ? current : rest[0] }, { type: 'list', id: next(), target: viewer, items: rest.slice(0, 200).map(item => ({ path: item })) }] });
  }
  for (const folder of folders) parts.push({ type: 'folder', id: next(), path: folder.replace(/(.)\/+$/, '$1') });
  // A lone file gets its folder beside it, so more files can be pulled in.
  if (files.length === 1 && !folders.length) parts.push({ type: 'folder', id: next(), path: folderOf(files[0]) || '/' });
  if (!parts.length) parts.push({ type: 'file', id: next() });
  return { root: parts.length === 1 ? parts[0] : { type: 'row', id: next(), children: parts } };
}

/** A grid of up to 16 of the files, like a survey in a photo browser: `count` files starting at `current`, or all of them. */
export function nUpLayout(paths: readonly string[], count: number | 'all', current?: string): PreviewLayout {
  const files = [...new Set(paths.filter(item => !item.endsWith('/')))];
  const n = Math.max(1, Math.min(count === 'all' ? files.length : count, files.length, 16));
  const start = count === 'all' ? 0 : Math.min(Math.max(0, current ? files.indexOf(current) : 0), files.length - n);
  const chosen = files.slice(start, start + n); let id = 0; const next = () => `f${++id}`;
  const columns = n <= 3 ? n : n === 4 ? 2 : n <= 6 ? 3 : n === 8 ? 4 : n === 9 ? 3 : 4;
  const rows: Frame[] = [];
  for (let at = 0; at < chosen.length; at += columns) {
    const cells: Frame[] = chosen.slice(at, at + columns).map(path => ({ type: 'file' as const, id: next(), path }));
    rows.push(cells.length === 1 ? cells[0] : { type: 'row' as const, id: next(), children: cells });
  }
  const root: Frame = rows.length === 1 ? rows[0] : { type: 'column', id: next(), children: rows };
  return { title: `${chosen.length} files`, root };
}
