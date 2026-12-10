import { claudeReceipt } from '../../../packages/protocol/src/claude-receipt.ts';
import { hash } from '../../../packages/protocol/src/local.ts';
import { randomUUID } from 'node:crypto';
import { PLOT_TOOL } from '../../../packages/protocol/src/plot.ts';
import { z } from 'zod';
import { contentRow, MAX_CONTENT_ROWS, MAX_SESSION_CONTENT, MAX_GLOBAL_CONTENT, MAX_MEDIA_PER_SESSION, MAX_MEDIA_GLOBAL, MAX_HISTORY_ROWS, mediaMime, isCoordinationTool, type HistoryPage, type ContentEntry, type ContentRow, type LiveContent, type MediaEntry } from '../../../packages/protocol/src/index.ts';

type ToolRow = Extract<ContentRow, { kind: 'tool' }>;
function linkClaudeReceipt(session: string, row: ContentRow): ContentRow {
  if (row.kind !== 'message' || row.approvalToolId || row.permissionReceipt) return row;
  const [, runtime, localId] = session.split('/');
  const receipt = localId?.startsWith('claude:') && claudeReceipt(row);
  if (!receipt) return row;
  const linked = receipt.use !== 'unknown ID' && receipt.tool !== 'unknown tool' && !['invalid or unsafe permission request', 'request no longer matches this turn', 'duplicate tool request', 'no acknowledged active turn', 'interactive tool requires an unsupported answer'].includes(receipt.reason);
  return { ...row, permissionReceipt: receipt, ...(linked ? { approvalToolId: hash(`${runtime}/${receipt.use}`) } : {}) };
}
interface Capture { view: LiveContent; sequence: number; visibleRevision: number; mediaRevision: number; bytes: number; detailBytes: number; detailRevision: number; toolPersistKey?: string; details: Map<string, { row: ToolRow; bytes: number }>; historyGroups: Map<string, { rows: ContentEntry[]; bytes: number }>; historyBytes: number; evictedIds: Set<string>; media: Map<string, { mime: string; data: string; bytes: number }>; mediaBytes: number; historyCount: number; lineage?: string; }
const MAX_TOOL_ROWS = 500;
const MAX_TOOL_DETAIL_SESSION = 1024 * 1024;
const MAX_TOOL_DETAIL_GLOBAL = 4 * 1024 * 1024;
const MAX_TOOL_HISTORY_SESSION = 128 * 1024;
const MAX_TOOL_HISTORY_GLOBAL = 1024 * 1024;
const MAX_GLOBAL_EVICTED_IDS = 20_000;
const size = (entry: ContentEntry) => Buffer.byteLength(JSON.stringify(entry), 'utf8');
const readingBody = ({ row }: ContentEntry) => row.kind === 'message' && row.body && row.state === 'streaming';
const active = (row: ContentRow) => row.state === 'running' || row.state === 'streaming';
function previewLine(value: string) { const line = value.split(/\r?\n/, 1)[0].replace(/\s+/g, ' ').trim(); return line ? line.slice(0, 160) : undefined; }
function toolPreview(row: ToolRow) {
  try {
    const input = JSON.parse(row.input) as Record<string, unknown>;
    if (input && typeof input === 'object') for (const key of ['command', 'path', 'pattern', 'query', 'url', 'to', 'action']) { const value = input[key]; if (typeof value === 'string') { const line = previewLine(value); if (line) return line; } }
  } catch { /* Non-JSON arguments have no safe preview. */ }
  return undefined;
}
export interface ContentMeta { mode: LiveContent['mode']; connected: boolean; generation: string; since: number; gaps: number; evicted: number; rowCount: number; compactRowCount?: number; revision?: string; }
/** Persisted display history per conversation lineage, bounded in rows and bytes. */
export const MAX_PERSISTED_ROWS = MAX_HISTORY_ROWS;
const MAX_PERSISTED_BYTES = 128 * 1024;
export const persistedRows = z.array(z.object({ at: z.number().int().nonnegative(), row: contentRow, group: z.string().max(64).optional(), history: z.literal(true).optional() }).strict()).max(MAX_PERSISTED_ROWS);
/** Persistence boundary handed to the store; backed by the coordinator's SQLite. */
export interface ContentPersistence { load(lineage: string): string | undefined; version?(lineage: string): number | undefined; save(lineage: string, rows: string): void; loadTools?(lineage: string): string | undefined; saveTools?(lineage: string, rows: string): void; }
/** Bounded normalized text. The last MAX_PERSISTED_ROWS entries per conversation lineage are
 * persisted for display (never in logs or session files); media previews stay memory-only. */
export class LiveContentStore {
  private sessions = new Map<string, Capture>();
  private persistedMeta = new Map<string, { version: number | undefined; value: ContentMeta | undefined }>();
  // Persisting re-serializes up to MAX_PERSISTED_BYTES per lineage, so a streaming session
  // coalesces its writes; disconnect, flushPending and explicit flushes still write at once.
  private dirty = new Set<string>();
  private persistTimer?: ReturnType<typeof setTimeout>;
  constructor(private persist?: ContentPersistence, private options: { persistDelayMs?: number; /** Sees every full tool row before its arguments are dropped. */ onTool?: (session: string, row: ToolRow, at: number) => void } = {}) {}
  private order = new Map<string, { session: string; id: string; entry: ContentEntry }>();
  private bytes = 0;
  private mediaBytes = 0;
  private detailBytes = 0;
  private detailOrder = new Map<string, { session: string; id: string }>();
  private historyBytes = 0;
  private historyOrder = new Map<string, { session: string; group: string }>();
  private evictedOrder = new Map<string, { session: string; id: string }>();
  private key(session: string, id: string) { return JSON.stringify([session, id]); }
  private compactCount(rows: ContentEntry[]) {
    let count = 0; let group: string | undefined; let history = false;
    for (const entry of rows) {
      if (entry.row.kind === 'tool' && entry.row.name !== PLOT_TOOL && !entry.row.groupId && entry.group) {
        if (entry.group !== group || !!entry.history !== history) count++;
        group = entry.group; history = !!entry.history;
      } else { count++; group = undefined; }
    }
    return count;
  }
  private compactRows(rows: ContentEntry[]): ContentEntry[] {
    const result: ContentEntry[] = [];
    const approved = new Set(rows.flatMap(({ row }) => row.kind === 'message' && row.approvalToolId ? [row.approvalToolId] : []));
    for (let index = 0; index < rows.length;) {
      const entry = rows[index];
      if (entry.row.kind !== 'tool' || entry.row.name === PLOT_TOOL || entry.row.groupId || !entry.group) { result.push(entry); index++; continue; }
      const members: ContentEntry[] = [];
      while (index < rows.length && rows[index].row.kind === 'tool' && rows[index].group === entry.group && !!rows[index].history === !!entry.history) members.push(rows[index++]);
      const tools = members.map(member => member.row as ToolRow);
      let count = 0;
      const groupApprovals = tools.flatMap(tool => {
        count = Math.min(1_000_000_000, count + 1 + (tool.omitted ?? 0));
        return approved.has(tool.id) ? [{ id: tool.id, name: tool.name, position: count }] : [];
      });
      const names = [...new Set(tools.map(row => row.name))].slice(0, 8);
      const running = tools.filter(row => row.state === 'running').length;
      const errors = tools.filter(row => row.state === 'error').length;
      const incomplete = tools.filter(row => row.state === 'incomplete').length;
      const row: ToolRow = { id: entry.group!.replaceAll('-', '').repeat(2), kind: 'tool', name: 'tool_group', input: '', output: '', details: '', state: running ? 'running' : errors ? 'error' : incomplete ? 'incomplete' : 'success', truncated: false, groupId: entry.group, groupCount: count, groupRunning: running, groupErrors: errors, groupIncomplete: incomplete, groupNames: names, ...(groupApprovals.length ? { groupApprovals } : {}), groupCoordination: tools.some(tool => isCoordinationTool(tool.name)), groupConversation: tools.some(tool => !isCoordinationTool(tool.name)) };
      result.push({ at: entry.at, row, group: entry.group, ...(entry.history ? { history: true } : {}) });
    }
    return result;
  }
  private dropDetail(session: string, id: string) {
    const capture = this.sessions.get(session); const detail = capture?.details.get(id);
    if (capture && detail) { capture.details.delete(id); capture.detailBytes -= detail.bytes; this.detailBytes -= detail.bytes; capture.detailRevision++; }
    this.detailOrder.delete(this.key(session, id));
  }
  private rememberDetail(session: string, row: ToolRow) {
    const capture = this.sessions.get(session)!; this.dropDetail(session, row.id);
    const bytes = Buffer.byteLength(JSON.stringify(row), 'utf8');
    capture.details.set(row.id, { row, bytes }); capture.detailBytes += bytes; this.detailBytes += bytes; capture.detailRevision++;
    this.detailOrder.set(this.key(session, row.id), { session, id: row.id });
    while (capture.detailBytes > MAX_TOOL_DETAIL_SESSION) this.dropDetail(session, capture.details.keys().next().value!);
    while (this.detailBytes > MAX_TOOL_DETAIL_GLOBAL) { const oldest = this.detailOrder.values().next().value!; this.dropDetail(oldest.session, oldest.id); }
  }
  private dropHistoryGroup(session: string, group: string) {
    const capture = this.sessions.get(session); const entry = capture?.historyGroups.get(group);
    if (capture && entry) { capture.historyGroups.delete(group); capture.historyBytes -= entry.bytes; this.historyBytes -= entry.bytes; }
    this.historyOrder.delete(this.key(session, group));
  }
  private rememberHistoryGroup(session: string, group: string, rows: ContentEntry[]) {
    const capture = this.sessions.get(session)!; this.dropHistoryGroup(session, group);
    const bytes = Buffer.byteLength(JSON.stringify(rows), 'utf8');
    capture.historyGroups.set(group, { rows, bytes }); capture.historyBytes += bytes; this.historyBytes += bytes;
    this.historyOrder.set(this.key(session, group), { session, group });
    while (capture.historyGroups.size > 20 || capture.historyBytes > MAX_TOOL_HISTORY_SESSION) this.dropHistoryGroup(session, capture.historyGroups.keys().next().value!);
    while (this.historyBytes > MAX_TOOL_HISTORY_GLOBAL) { const oldest = this.historyOrder.values().next().value!; this.dropHistoryGroup(oldest.session, oldest.group); }
  }
  /** Small summary for inventory polls: the rows themselves are fetched per selected session. */
  meta(session: string): ContentMeta | undefined {
    const capture = this.sessions.get(session);
    if (capture) {
      const { view } = capture;
      return { mode: view.mode, connected: view.connected, generation: view.generation, since: view.since, gaps: view.gaps, evicted: view.evicted, rowCount: view.rows.length, compactRowCount: this.compactCount(view.rows), revision: `${capture.visibleRevision}:${capture.mediaRevision}` };
    }
    const parts = session.split('/');
    if (parts.length !== 3) return undefined;
    const lineage = `${parts[0]}/${parts[2]}`;
    if (this.persist?.version) {
      const version = this.persist.version(lineage); const cached = this.persistedMeta.get(lineage);
      if (cached && cached.version === version) return cached.value;
      const rows = version === undefined ? undefined : this.fallback(session)?.view.rows;
      const value: ContentMeta | undefined = rows ? { mode: 'live', connected: false, generation: 'persisted', since: rows[0].at, gaps: 0, evicted: 0, rowCount: rows.length } : undefined;
      this.persistedMeta.delete(lineage); this.persistedMeta.set(lineage, { version, value });
      if (this.persistedMeta.size > 2048) this.persistedMeta.delete(this.persistedMeta.keys().next().value!);
      return value;
    }
    const rows = this.fallback(session)?.view.rows;
    return rows ? { mode: 'live', connected: false, generation: 'persisted', since: rows[0].at, gaps: 0, evicted: 0, rowCount: rows.length } : undefined;
  }
  private remove(session: string, id: string, evicted: boolean) {
    const capture = this.sessions.get(session)!;
    const index = capture.view.rows.findIndex(entry => entry.row.id === id);
    if (index < 0) {
      // Never leave an orphaned ordering entry behind: the global eviction loop walks this map and
      // would spin forever on an id that no session still holds.
      this.order.delete(this.key(session, id));
      return;
    }
    const [entry] = capture.view.rows.splice(index, 1);
    if (evicted && entry.row.kind === 'tool' && entry.group) {
      const sibling = capture.view.rows.find(value => value.group === entry.group && !!value.history === !!entry.history && value.row.kind === 'tool' && !value.row.groupId);
      if (sibling?.row.kind === 'tool') {
        const before = size(sibling); sibling.row = { ...sibling.row, omitted: Math.min(1_000_000_000, (sibling.row.omitted ?? 0) + 1 + (entry.row.omitted ?? 0)) };
        const delta = size(sibling) - before; capture.bytes += delta; this.bytes += delta;
      }
    }
    if (index < capture.historyCount) capture.historyCount--;
    const length = size(entry); capture.bytes -= length; this.bytes -= length;
    this.order.delete(this.key(session, id));
    this.dropMedia(session, id);
    this.dropDetail(session, id);
    if (evicted) {
      capture.visibleRevision++;
      capture.view.evicted = Math.min(1_000_000_000, capture.view.evicted + 1);
      // Remember what was dropped for this generation so a late update cannot resurrect it as a
      // brand-new row (which would duplicate content and split tool groups).
      capture.evictedIds.add(id); this.evictedOrder.set(this.key(session, id), { session, id });
      if (capture.evictedIds.size > MAX_TOOL_ROWS) { const oldest = capture.evictedIds.values().next().value!; capture.evictedIds.delete(oldest); this.evictedOrder.delete(this.key(session, oldest)); }
      while (this.evictedOrder.size > MAX_GLOBAL_EVICTED_IDS) { const oldest = this.evictedOrder.values().next().value!; this.evictedOrder.delete(this.key(oldest.session, oldest.id)); this.sessions.get(oldest.session)?.evictedIds.delete(oldest.id); }
    }
  }
  begin(session: string, mode: LiveContent['mode'], lineage?: string) {
    this.disconnect(session);
    const view: LiveContent = { generation: randomUUID(), since: Date.now(), mode, connected: true, gaps: 0, evicted: 0, rows: [] };
    // lineage tags this epoch so its rows persist for offline display. A reconnecting epoch does
    // not re-seed from the store: the extension's own backfill already carries the conversation
    // tail, and seeding both would duplicate rows (backfill ids and live ids differ by design).
    this.sessions.set(session, { view, sequence: 0, visibleRevision: 0, mediaRevision: 0, bytes: 0, detailBytes: 0, detailRevision: 0, details: new Map(), historyGroups: new Map(), historyBytes: 0, evictedIds: new Set(), media: new Map(), mediaBytes: 0, historyCount: 0, ...(lineage ? { lineage } : {}) });
    return view.generation;
  }
  /** Bounded image previews. They are cleared with the rest of the capture and never persisted. */
  applyMedia(session: string, generation: string, rowId: string, mime: string, data: string, sequence?: number) {
    const capture = this.sessions.get(session);
    if (!capture || !capture.view.connected || capture.view.mode !== 'live' || capture.view.generation !== generation) throw new Error('Wrong capture generation');
    if (sequence !== undefined) {
      if (sequence <= capture.sequence) return;
      if (sequence !== capture.sequence + 1) { this.gap(capture, sequence - capture.sequence - 1); capture.visibleRevision++; }
      capture.sequence = sequence;
    }
    if (!mediaMime.safeParse(mime).success) throw new Error('Unsupported media type');
    // A preview is only meaningful for a row this capture still holds.
    if (!this.hasTool(session, rowId)) return;
    const previous = capture.media.get(rowId);
    if (previous) { capture.mediaBytes -= previous.bytes; this.mediaBytes -= previous.bytes; }
    const bytes = Buffer.byteLength(data, 'utf8');
    capture.media.set(rowId, { mime, data, bytes }); capture.mediaBytes += bytes; this.mediaBytes += bytes; capture.mediaRevision++;
    while (capture.mediaBytes > MAX_MEDIA_PER_SESSION || this.mediaBytes > MAX_MEDIA_GLOBAL) {
      const oldest = capture.media.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      const dropped = capture.media.get(oldest)!;
      capture.media.delete(oldest); capture.mediaBytes -= dropped.bytes; this.mediaBytes -= dropped.bytes;
    }
    const rows = [...capture.media.keys()];
    capture.view.media = rows.map(row => ({ row, mime: capture.media.get(row)!.mime })) as MediaEntry[];
  }
  media(session: string, rowId: string) { return this.sessions.get(session)?.media.get(rowId); }
  private dropMedia(session: string, id: string) {
    const capture = this.sessions.get(session);
    if (!capture) return;
    const entry = capture.media.get(id);
    if (!entry) return;
    capture.media.delete(id); capture.mediaBytes -= entry.bytes; this.mediaBytes -= entry.bytes;
    capture.view.media = [...capture.media.keys()].map(row => ({ row, mime: capture.media.get(row)!.mime })) as MediaEntry[];
  }
  disconnect(session: string) {
    const capture = this.sessions.get(session);
    if (!capture) return;
    this.dirty.delete(session);
    if (capture.lineage) this.persistTail(capture);
    // Free the byte/media accounting row by row, then drop the capture: the durable tail lives
    // in the lineage store, so memory stays bounded to connected sessions while meta()/view()
    // fall back to persisted rows for display.
    for (const entry of [...capture.view.rows]) this.remove(session, entry.row.id, false);
    for (const id of [...capture.media.keys()]) this.dropMedia(session, id);
    for (const id of [...capture.details.keys()]) this.dropDetail(session, id);
    for (const group of [...capture.historyGroups.keys()]) this.dropHistoryGroup(session, group);
    for (const id of capture.evictedIds) this.evictedOrder.delete(this.key(session, id));
    this.sessions.delete(session);
  }
  /** Offline sessions still show their persisted tail, keyed by machine/local lineage. */
  private fallback(session: string) {
    if (!this.persist) return undefined;
    const parts = session.split('/');
    if (parts.length !== 3) return undefined;
    try {
      const stored = this.persist.load(`${parts[0]}/${parts[2]}`);
      if (!stored) return undefined;
      const rows = persistedRows.parse(JSON.parse(stored));
      if (!rows.length) return undefined;
      // Old durable tails can already be compacted. Recover positions only from
      // retained exact members; a partial group cannot establish call ordinals.
      if (parts[2].startsWith('claude:')) {
        const legacy = new Set<string>();
        for (const entry of rows) {
          const linked = linkClaudeReceipt(session, entry.row);
          if (linked !== entry.row && linked.kind === 'message' && linked.approvalToolId) legacy.add(linked.approvalToolId);
          entry.row = linked;
        }
        if (legacy.size) {
          const members = this.persistedTools(session, rows);
          for (const { row } of rows) if (row.kind === 'tool' && row.groupId) {
            const calls = members.filter(e => e.group === row.groupId);
            if (calls.length !== row.groupCount) continue;
            const known = row.groupApprovals ?? [];
            row.groupApprovals = [...known, ...calls.flatMap(({row: call}, i) => call.kind === 'tool' && legacy.has(call.id) && !known.some(v => v.id === call.id) ? [{ id: call.id, name: call.name, position: i+1 }] : [])];
          }
        }
      }
      return { view: { generation: 'persisted', since: rows[0].at, mode: 'live', connected: false, gaps: 0, evicted: 0, rows } as LiveContent };
    } catch { return undefined; }
  }
  view(session: string) {
    const capture = this.sessions.get(session); const view = capture?.view ?? this.fallback(session)?.view;
    if (!view || !capture) return view;
    return { ...view, rows: view.rows.map(entry => {
      if (entry.row.kind !== 'tool' || entry.row.groupId) return entry;
      const detail = capture.details.get(entry.row.id)?.row;
      return { ...entry, row: detail ? { ...detail, state: entry.row.state, durationMs: entry.row.durationMs } : { ...entry.row, truncated: true } };
    }) };
  }
  compactView(session: string) {
    const view = this.sessions.get(session)?.view ?? this.fallback(session)?.view;
    return view ? { ...view, rows: this.compactRows(view.rows) } : undefined;
  }
  private persistedTools(session: string, rows = this.fallback(session)?.view.rows ?? []): ContentEntry[] {
    const parts = session.split('/'); if (parts.length !== 3) return [];
    const legacy = rows.filter(entry => entry.row.kind === 'tool' && !entry.row.groupId && entry.group);
    try {
      const raw = this.persist?.loadTools?.(`${parts[0]}/${parts[2]}`); if (!raw) return legacy;
      const entries = z.array(z.object({ at: z.number().int().nonnegative(), row: contentRow, group: z.string().uuid(), history: z.literal(true).optional() }).strict()).max(MAX_TOOL_ROWS).parse(JSON.parse(raw));
      const groups = new Set(rows.flatMap(entry => entry.row.kind === 'tool' ? [entry.row.groupId ?? entry.group].filter((group): group is string => !!group) : []));
      return [...new Map([...legacy, ...entries.filter(entry => entry.row.kind === 'tool' && !entry.row.groupId && groups.has(entry.group))].map(entry => [entry.row.id, entry])).values()];
    } catch { return legacy; }
  }
  toolGroup(session: string, group: string) {
    const capture = this.sessions.get(session);
    const enrich = (entry: ContentEntry) => {
      if (entry.row.kind !== 'tool' || entry.row.preview) return entry;
      const detail = capture?.details.get(entry.row.id)?.row; const preview = detail ? toolPreview(detail) : undefined;
      return preview ? { ...entry, row: { ...entry.row, preview } } : entry;
    };
    const rows = capture ? (capture.historyGroups.get(group)?.rows ?? capture.view.rows.filter(entry => entry.group === group && entry.row.kind === 'tool' && !entry.row.groupId)).map(enrich)
      : this.persistedTools(session).filter(entry => entry.group === group).map(entry => {
        if (entry.row.kind !== 'tool') return entry;
        const preview = entry.row.preview ?? (entry.row.input ? toolPreview(entry.row) : undefined);
        return { ...entry, row: { ...entry.row, input: '', output: '', details: '', ...(preview ? { preview } : {}) } };
      });
    return rows.length ? rows : undefined;
  }
  private toolEntry(session: string, id: string) {
    const capture = this.sessions.get(session); if (!capture) return undefined;
    return capture.view.rows.find(item => item.row.id === id && item.row.kind === 'tool' && !item.row.groupId) ?? [...capture.historyGroups.values()].flatMap(value => value.rows).find(item => item.row.id === id && item.row.kind === 'tool' && !item.row.groupId);
  }
  hasBody(session: string, { rowId, version, offset }: import('../../../packages/protocol/src/message-body.ts').BodyCursor) {
    const row = this.sessions.get(session)?.view.rows.find(entry => entry.row.id === rowId)?.row;
    return row?.kind === 'message' && row.body?.version === version && offset < row.body.length;
  }
  hasTool(session: string, id: string) { return !!this.toolEntry(session, id) || !this.sessions.has(session) && this.persistedTools(session).some(entry => entry.row.id === id); }
  toolDetail(session: string, id: string) {
    const capture = this.sessions.get(session);
    if (!capture) { const row = this.persistedTools(session).find(entry => entry.row.id === id)?.row; return row?.kind === 'tool' ? row : undefined; }
    const detail = capture.details.get(id)?.row; const entry = this.toolEntry(session, id);
    return detail && entry?.row.kind === 'tool' ? { ...detail, state: entry.row.state, durationMs: entry.row.durationMs } : undefined;
  }
  searchRows(session: string) { const view = this.view(session); return view ? this.sessions.has(session) ? view.rows : [...view.rows, ...this.persistedTools(session)] : []; }
  searchToolEntries(session: string) { return (this.sessions.get(session)?.view.rows ?? []).filter(entry => entry.row.kind === 'tool' && !entry.row.groupId).slice(-100).reverse(); }
  acceptToolDetail(session: string, row: ToolRow) {
    const capture = this.sessions.get(session); if (!capture || !this.hasTool(session, row.id)) return undefined;
    this.rememberDetail(session, row); this.schedulePersist(session); return this.toolDetail(session, row.id);
  }
  compactHistory(session: string, page: HistoryPage, lazy = false): HistoryPage {
    const capture = this.sessions.get(session); if (!capture) return page;
    const entries: ContentEntry[] = []; const groups = new Map<string, ContentEntry[]>(); let group: string | undefined;
    for (const item of page.rows) {
      if (item.row.kind !== 'tool') { group = undefined; entries.push(item); continue; }
      const plot = item.row.name === PLOT_TOOL;
      if (plot) group = undefined;
      group ??= randomUUID(); if (!lazy) this.rememberDetail(session, item.row);
      this.options.onTool?.(session, item.row, item.at ?? Date.now());
      const { input, output, details, ...metadata } = item.row;
      const preview = item.row.preview ?? toolPreview(item.row);
      const entry: ContentEntry = { ...item, group, row: { ...metadata, input: '', output: '', details: '', ...(preview ? { preview } : {}) } };
      entries.push(entry);
      const members = groups.get(group) ?? []; members.push(entry); groups.set(group, members);
      if (plot) group = undefined;
    }
    for (const [id, members] of groups) this.rememberHistoryGroup(session, id, members);
    return { ...page, rows: this.compactRows(entries).map(({ at, row }) => ({ at, row, history: true as const })) };
  }
  prune(retained: Set<string>) { for (const session of this.sessions.keys()) if (!retained.has(session)) { this.disconnect(session); this.sessions.delete(session); } }
  get retainedBytes() { return this.bytes; }
  get retainedToolDetailBytes() { return this.detailBytes; }
  get retainedToolHistoryBytes() { return this.historyBytes; }
  get retainedMediaBytes() { return this.mediaBytes; }
  private gap(capture: Capture, count: number) {
    capture.view.gaps = Math.min(1_000_000_000, capture.view.gaps + count);
    for (const entry of capture.view.rows) {
      if (!active(entry.row)) continue;
      const before = size(entry); entry.row = { ...entry.row, state: 'incomplete' };
      const difference = size(entry) - before; this.bytes += difference; capture.bytes += difference;
    }
  }
  private enforce(session: string, capture: Capture) {
    while (this.compactCount(capture.view.rows) > MAX_CONTENT_ROWS) {
      const first = capture.view.rows.find(entry => !readingBody(entry)) ?? capture.view.rows[0];
      if (first.row.kind === 'tool' && first.group) {
        const group = first.group;
        for (const item of capture.view.rows.filter(item => item.group === group && !!item.history === !!first.history)) this.remove(session, item.row.id, true);
      } else this.remove(session, first.row.id, true);
    }
    while (capture.view.rows.length > MAX_TOOL_ROWS || capture.bytes > MAX_SESSION_CONTENT) {
      const groupSizes = new Map<string, number>();
      for (const entry of capture.view.rows) if (entry.row.kind === 'tool' && entry.group) groupSizes.set(entry.group, (groupSizes.get(entry.group) ?? 0) + 1);
      const extra = capture.view.rows.find(entry => entry.row.kind === 'tool' && entry.group && (groupSizes.get(entry.group) ?? 0) > 1);
      this.remove(session, (extra ?? capture.view.rows.find(entry => !readingBody(entry)) ?? capture.view.rows[0]).row.id, true);
    }
    while (this.bytes > MAX_GLOBAL_CONTENT) {
      let oldest = this.order.values().next().value!;
      if (readingBody(oldest.entry)) for (const item of this.order.values()) { if (!readingBody(item.entry)) { oldest = item; break; } }
      this.remove(oldest.session, oldest.id, true);
    }
  }
  apply(session: string, generation: string, sequence: number, dropped: number, row: ContentRow, options: { history?: boolean; at?: number; lazyTools?: boolean; deferPersistence?: boolean } = {}) {
    const capture = this.sessions.get(session);
    if (!capture || !capture.view.connected || capture.view.mode !== 'live' || capture.view.generation !== generation) throw new Error('Wrong capture generation');
    if (sequence <= capture.sequence) return false;
    if (sequence !== capture.sequence + 1 || dropped) { this.gap(capture, dropped + Math.max(0, sequence - capture.sequence - 1)); capture.visibleRevision++; }
    capture.sequence = sequence;
    this.enforce(session, capture);
    row = linkClaudeReceipt(session, row);
    const full = row.kind === 'tool' ? row : undefined;
    if (full) {
      if (full.groupId || full.groupCount !== undefined) throw new Error('Agent cannot publish tool groups');
      this.options.onTool?.(session, full, options.at ?? Date.now());
      const preview = full.preview ?? toolPreview(full);
      row = { ...full, input: '', output: '', details: '', ...(preview ? { preview } : {}) };
    }
    const previous = capture.view.rows.find(entry => entry.row.id === row.id);
    if (previous) {
      if (previous.row.kind !== row.kind || previous.row.kind === 'message' && row.kind === 'message' && (previous.row.role !== row.role || JSON.stringify(previous.row.provenance) !== JSON.stringify(row.provenance)) || previous.row.kind === 'tool' && row.kind === 'tool' && previous.row.name !== row.name) throw new Error('Conflicting content identity');
      if (!active(previous.row) && previous.row.state !== 'incomplete') return false;
      if (previous.row.state === 'incomplete' && active(row) && !(row.kind === 'message' && row.body)) return false;
      if (previous.row.kind === 'tool' && row.kind === 'tool' && (previous.row.omitted ?? 0) > (row.omitted ?? 0)) row = { ...row, omitted: previous.row.omitted };
      if (full && JSON.stringify(previous.row) === JSON.stringify(row)) { if (!options.lazyTools) this.rememberDetail(session, full); return true; }
      const before = size(previous); previous.row = row;
      const difference = size(previous) - before; capture.bytes += difference; this.bytes += difference;
    } else {
      // A row dropped by bounded-memory eviction stays dropped, even if a late update arrives for it.
      if (capture.evictedIds.has(row.id)) return false;
      const last = options.history ? capture.view.rows[capture.historyCount - 1] : capture.view.rows.at(-1);
      const entry: ContentEntry = { at: options.at ?? Date.now(), row, ...(options.history ? { history: true } : {}), ...(row.kind === 'tool' ? { group: row.name !== PLOT_TOOL && last?.row.kind === 'tool' && last.row.name !== PLOT_TOOL && !!last.history === !!options.history ? last.group : randomUUID() } : {}) };
      // Backfilled history keeps its original position at the front; live rows append.
      if (options.history) { capture.view.rows.splice(capture.historyCount, 0, entry); capture.historyCount++; }
      else capture.view.rows.push(entry);
      const length = size(entry); capture.bytes += length; this.bytes += length;
      this.order.set(this.key(session, row.id), { session, id: row.id, entry });
    }
    if (full && !options.lazyTools) this.rememberDetail(session, full);
    capture.visibleRevision++;
    this.enforce(session, capture);
    if (!options.deferPersistence) this.schedulePersist(session);
    return true;
  }
  flushPersistence(session: string) { this.schedulePersist(session); }
  private schedulePersist(session: string) {
    const capture = this.sessions.get(session); if (!capture?.lineage) return;
    if (!this.options.persistDelayMs) { this.persistTail(capture); return; }
    this.dirty.add(session);
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => { this.persistTimer = undefined; this.flushPending(); }, this.options.persistDelayMs);
    this.persistTimer.unref?.();
  }
  /** Writes every coalesced tail now. Called on shutdown and by the persistence timer. */
  flushPending() {
    if (this.persistTimer) { clearTimeout(this.persistTimer); this.persistTimer = undefined; }
    const sessions = [...this.dirty]; this.dirty.clear();
    for (const session of sessions) { const capture = this.sessions.get(session); if (capture?.lineage) this.persistTail(capture); }
  }
  /** The durable tail: last MAX_PERSISTED_ROWS entries within MAX_PERSISTED_BYTES per lineage. */
  private persistTail(capture: Capture) {
    if (!this.persist || !capture.lineage) return;
    const rows = this.compactRows(capture.view.rows).slice(-MAX_PERSISTED_ROWS);
    const kept: ContentEntry[] = []; let total = 0;
    for (let index = rows.length - 1; index >= 0; index--) {
      const length = size(rows[index]);
      if (kept.length && total + length > MAX_PERSISTED_BYTES) break;
      total += length; kept.unshift(rows[index]);
    }
    // An empty tail stores nothing: a capture that never shared content leaves no lineage.
    if (!kept.length) return;
    try {
      this.persist.save(capture.lineage!, JSON.stringify(kept));
      this.persistedMeta.delete(capture.lineage!);
      if (this.persist.saveTools) {
        const toolsInTail = kept.flatMap<{ group: string; state: (number | ToolRow['state'] | undefined)[] }>(({ row, group }) => {
          if (row.kind !== 'tool') return [];
          if (row.groupId) return [{ group: row.groupId, state: [row.groupCount, row.groupRunning, row.groupErrors, row.groupIncomplete] }];
          return row.name === PLOT_TOOL && group ? [{ group, state: [row.state] }] : [];
        });
        const groups = new Set(toolsInTail.map(entry => entry.group));
        const key = JSON.stringify([capture.detailRevision, toolsInTail]);
        if (capture.toolPersistKey === key) return;
        const tools: ContentEntry[] = []; let toolBytes = 0;
        for (let index = capture.view.rows.length - 1; index >= 0; index--) {
          const entry = capture.view.rows[index]; if (entry.row.kind !== 'tool' || !entry.group || !groups.has(entry.group)) continue;
          const detail = capture.details.get(entry.row.id)?.row; if (!detail) continue;
          const item = { ...entry, row: { ...detail, state: entry.row.state, durationMs: entry.row.durationMs } }; const length = size(item);
          if (tools.length >= MAX_TOOL_ROWS || toolBytes + length > MAX_PERSISTED_BYTES) break;
          tools.unshift(item); toolBytes += length;
        }
        this.persist.saveTools(capture.lineage!, JSON.stringify(tools)); capture.toolPersistKey = key;
      }
    } catch { /* display history is best effort */ }
  }
}
