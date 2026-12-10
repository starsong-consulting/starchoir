import { Marked } from 'marked';
import type { ContentEntry } from '../../../packages/protocol/src/index.ts';
import { linkExcerpt, localFileReference } from '../../../packages/protocol/src/file-links.ts';

const markdown = new Marked({ gfm: true });
export const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|avif|bmp)$/i;
export const MEDIA_EXT = /\.(?:png|jpe?g|gif|webp|avif|bmp|mp4|webm|mov|m4v|mp3|wav|ogg|m4a|flac)$/i;

export type ShareOrigin = 'assistant' | 'user' | 'message' | 'tool';
/** One place a file or link turned up. `key` is the file path or the link address. */
export interface Share { key: string; at: number; entryId?: string; origin: ShareOrigin; excerpt?: string; /** Link text. */ label?: string; /** Link host. */ host?: string }
export interface Shares { files: Share[]; links: Share[] }

export type GroupBy = 'message' | 'type' | 'day' | 'none';
export type SortBy = 'time' | 'name' | 'type';
/** `reverse` flips the usual direction of a sort: newest first for time, A to Z for name and type. */
export interface ShareView { group: GroupBy; sort: SortBy; reverse: Record<SortBy, boolean>; lists: { media: boolean; files: boolean } }
export interface ShareGroup { id: string; kind: 'message' | 'tools' | 'type' | 'day' | 'all'; at: number; label?: string; entryId?: string; origin?: ShareOrigin; excerpt?: string; items: Share[] }

export const SHARE_VIEW_KEY = 'starchoir-shared-files-view-v1';
const GROUPS: readonly GroupBy[] = ['message', 'type', 'day', 'none'], SORTS: readonly SortBy[] = ['time', 'name', 'type'];
export function parseShareView(raw: string | null | undefined): ShareView {
  let saved: Partial<ShareView> = {};
  try { const value: unknown = JSON.parse(raw ?? 'null'); if (value && typeof value === 'object') saved = value as Partial<ShareView>; } catch { /* Defaults apply. */ }
  return {
    group: GROUPS.includes(saved.group!) ? saved.group! : 'message',
    sort: SORTS.includes(saved.sort!) ? saved.sort! : 'time',
    reverse: { time: saved.reverse?.time === true, name: saved.reverse?.name === true, type: saved.reverse?.type === true },
    lists: { media: saved.lists?.media === true, files: saved.lists?.files !== false },
  };
}

function safeHttpLink(value: string): { href: string; host: string } | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    return { href: url.toString(), host: url.host };
  } catch { return undefined; }
}

/** Local files and external links the messages in these rows link, once per message. */
export function rowShares(rows: ContentEntry[]): Shares {
  const files: Share[] = [], links: Share[] = [];
  for (const { row, at } of rows) {
    if (row.kind !== 'message' || row.failure) continue;
    const seen = new Set<string>(); let excerpt: string | undefined;
    const share = (key: string): Share | undefined => {
      if (seen.has(key)) return undefined; seen.add(key);
      excerpt ??= linkExcerpt(row.text);
      return { key, at, entryId: row.id, origin: row.role === 'custom' ? 'message' : row.role, ...(excerpt ? { excerpt } : {}) };
    };
    markdown.walkTokens(markdown.lexer(row.text), token => {
      if (token.type !== 'link' && token.type !== 'image') return;
      const ref = localFileReference(token.href);
      if (ref) { const item = share(ref.path); if (item) files.push(item); return; }
      if (token.type !== 'link') return;
      const http = safeHttpLink(token.href); const item = http && share(http.href); if (!item) return;
      const text = 'text' in token && typeof token.text === 'string' ? token.text.trim() : '';
      links.push({ ...item, label: text || http!.href, host: http!.host });
    });
  }
  return { files, links };
}

const messageLike = (share: Share) => share.origin !== 'tool';
/**
 * One list from several sources, earlier sources first. A share is the same when its file and entry match, or when its file,
 * time and kind match: some harnesses give a live row and its replayed copy different IDs.
 */
export function mergeShares(...lists: Share[][]) {
  const byEntry = new Map<string, Share>(), byTime = new Map<string, Share>(); const merged: Share[] = [];
  for (const list of lists) for (const share of list) {
    const kind = messageLike(share) ? 'message' : 'tool';
    const entryKey = `${share.key}\0${share.entryId ?? kind}`, timeKey = `${share.key}\0${kind}\0${share.at}`;
    const known = byEntry.get(entryKey) ?? byTime.get(timeKey);
    if (!known) { const copy = { ...share }; merged.push(copy); byEntry.set(entryKey, copy); byTime.set(timeKey, copy); continue; }
    if (known.origin === 'message' && messageLike(share)) known.origin = share.origin;
    if (kind === 'tool') known.at = Math.max(known.at, share.at);
    known.entryId ??= share.entryId; known.excerpt ??= share.excerpt;
    byEntry.set(entryKey, known);
  }
  return merged;
}

/** Each file or link once, at the time it was last shared or written. */
export function uniqueShares(shares: Share[]) {
  const unique = new Map<string, Share>();
  for (const share of shares) { const known = unique.get(share.key); if (!known || known.at < share.at) unique.set(share.key, share); }
  return [...unique.values()];
}

export const shareName = (share: Share) => share.label ?? (share.key.split('/').filter(Boolean).at(-1)?.replace(/^[a-f0-9-]{36}-/i, '') || share.key);
/** What "type" means for an item: the host of a link, otherwise the file extension. */
export function shareType(share: Share) {
  if (share.host) return share.host;
  if (share.key.endsWith('/')) return 'Folders';
  const name = share.key.split('/').at(-1) ?? '', dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot).toLowerCase() : 'No extension';
}

const text = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const byName = (a: Share, b: Share) => text(shareName(a), shareName(b)) || text(a.key, b.key);
const COMPARE: Record<SortBy, (a: Share, b: Share) => number> = {
  time: (a, b) => b.at - a.at || byName(a, b),
  name: byName,
  type: (a, b) => text(shareType(a), shareType(b)) || byName(a, b),
};
const dayStart = (at: number) => new Date(at).setHours(0, 0, 0, 0);
// Writes further apart than this belong to different stretches of work.
const TOOL_RUN_GAP_MS = 10 * 60_000;

function messageGroups(shares: Share[]) {
  const groups: ShareGroup[] = [], messages = new Map<string, ShareGroup>(); let run: { group: ShareGroup; items: Map<string, Share> } | undefined;
  for (const share of [...shares].sort((a, b) => a.at - b.at)) {
    if (share.origin === 'tool') {
      if (!run || share.at - run.group.at > TOOL_RUN_GAP_MS) { run = { group: { id: `tools:${share.at}:${share.key}`, kind: 'tools', at: share.at, items: [] }, items: new Map() }; groups.push(run.group); }
      run.items.set(share.key, share); run.group.at = share.at; run.group.items = [...run.items.values()];
      continue;
    }
    const id = share.entryId ?? `at:${share.at}`; let group = messages.get(id);
    if (!group) { group = { id: `message:${id}`, kind: 'message', at: share.at, entryId: share.entryId, origin: share.origin, excerpt: share.excerpt, items: [] }; messages.set(id, group); groups.push(group); run = undefined; }
    if (!group.items.some(item => item.key === share.key)) group.items.push(share);
  }
  return groups;
}

/**
 * Groups and orders shares for display. Items follow the chosen sort and direction. Groups follow their own dimension (time for
 * messages and days, the label for types) and take the chosen direction when the sort uses that same dimension.
 * Grouped by message, a file appears under every message that links it; otherwise it appears once.
 */
export function arrangeShares(shares: Share[], view: Pick<ShareView, 'group' | 'sort' | 'reverse'>): ShareGroup[] {
  const reverse = view.reverse[view.sort];
  const order = <T>(list: T[], compare: (a: T, b: T) => number, flip: boolean) => { list.sort(compare); return flip ? list.reverse() : list; };
  let groups: ShareGroup[];
  if (view.group === 'message') groups = order(messageGroups(shares), (a, b) => b.at - a.at, reverse && view.sort === 'time');
  else if (view.group === 'none') groups = shares.length ? [{ id: 'all', kind: 'all', at: 0, items: uniqueShares(shares) }] : [];
  else {
    const byGroup = new Map<string | number, ShareGroup>();
    for (const share of uniqueShares(shares)) {
      const key = view.group === 'type' ? shareType(share) : dayStart(share.at);
      const group = byGroup.get(key) ?? { id: `${view.group}:${key}`, kind: view.group, at: typeof key === 'number' ? key : 0, label: typeof key === 'string' ? key : undefined, items: [] };
      byGroup.set(key, group); group.items.push(share);
      if (view.group === 'type') group.at = Math.max(group.at, share.at);
    }
    groups = view.group === 'type' ? order([...byGroup.values()], (a, b) => text(a.label!, b.label!), reverse && view.sort === 'type') : order([...byGroup.values()], (a, b) => b.at - a.at, reverse && view.sort === 'time');
  }
  for (const group of groups) order(group.items, COMPARE[view.sort], reverse);
  return groups;
}

/** The direction a sort currently runs in, as shown on its toggle. */
export function directionLabel(sort: SortBy, reverse: boolean) {
  return sort === 'time' ? reverse ? 'Oldest first' : 'Newest first' : reverse ? 'Z to A' : 'A to Z';
}
/** How the list is ordered, including groups that follow another dimension than the items. */
export function orderCaption(view: Pick<ShareView, 'group' | 'sort' | 'reverse'>) {
  const items = directionLabel(view.sort, view.reverse[view.sort]);
  if ((view.group === 'message' || view.group === 'day') && view.sort !== 'time') return `${items}, newest ${view.group === 'day' ? 'days' : 'messages'} first`;
  if (view.group === 'type' && view.sort !== 'type') return `${items}, types A to Z`;
  return items;
}

const sameDay = (a: number, b: number) => dayStart(a) === dayStart(b);
function shortDate(at: number, now: number) {
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(new Date(at).getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) });
}
const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
/** Compact time for an item: the time today, otherwise a short date; `full` adds the time to the date. */
export function shareTime(at: number, now: number, full = false) {
  if (sameDay(at, now)) return clock(at);
  return full ? `${shortDate(at, now)}, ${clock(at)}` : shortDate(at, now);
}
export function dayLabel(at: number, now: number) {
  if (sameDay(at, now)) return 'Today';
  if (sameDay(at, new Date(now).setDate(new Date(now).getDate() - 1))) return 'Yesterday';
  return new Date(at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(new Date(at).getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) });
}
