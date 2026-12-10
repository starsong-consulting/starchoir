import { MAX_HISTORY_ROWS, toolName, type ContentEntry, type ContentRow, type HistoryPage } from '../../protocol/src/index.ts';
import { historyRows, historyEntryId, clipUtf8, boundContentRow, mediaContent, jsonPreview, searchHistory } from './live-content.ts';

type Entry = { id: string; type: string; message?: { role?: string } };
export class HistoryReader {
  private boundary: string | null = null;
  search(branch: unknown, required: string[], any: string[]) { return searchHistory(branch, required, any); }
  seed(branch: unknown, firstRowId?: string) {
    if (!Array.isArray(branch)) return;
    const first = firstRowId ?? historyRows(branch)[0]?.row.id;
    this.boundary = first ? (branch as Entry[]).slice().reverse().find(entry => historyEntryId(entry) === first)?.id ?? null : null;
  }
  page(branch: unknown, before: string | null, anchor?: Pick<ContentEntry, 'at' | 'row'>, compact = false): HistoryPage | null {
    if (!Array.isArray(branch)) return null;
    const entries = (branch as Entry[]).filter(entry => entry.type === 'message' || entry.type === 'custom_message');
    let boundary = before ?? this.boundary;
    let end = boundary ? entries.findIndex(entry => entry.id === boundary) : 0;
    if (!before && anchor) {
      const direct = entries.findIndex(entry => historyEntryId(entry) === anchor.row.id);
      const candidates = direct < 0 ? historyRows(entries, entries.length) : [];
      const exact = direct >= 0 ? { row: { id: anchor.row.id } } : undefined;
      const similar = candidates.filter(entry => anchor.row.state !== 'streaming' && anchor.row.state !== 'running' && entry.row.kind === anchor.row.kind && (entry.row.kind === 'message' && anchor.row.kind === 'message' ? entry.row.role === anchor.row.role && entry.row.text.startsWith(anchor.row.text) : entry.row.kind === 'tool' && anchor.row.kind === 'tool' && entry.row.name === anchor.row.name && entry.row.output.startsWith(anchor.row.output)));
      const match = exact ?? similar.sort((a, b) => Math.abs(a.at - anchor.at) - Math.abs(b.at - anchor.at))[0];
      if (match) end = entries.findIndex(entry => historyEntryId(entry) === match.row.id);
      else { const index = candidates.findIndex(entry => entry.at >= anchor.at); end = index < 0 ? entries.length : entries.findIndex(entry => historyEntryId(entry) === candidates[index].row.id); }
      boundary = entries[end]?.id ?? null;
    }
    if (end < 0) return null;
    if (!end) return { cursor: boundary, hasMore: false, rows: [] };
    let start = Math.max(0, end - MAX_HISTORY_ROWS);
    const selected = entries.slice(start, end);
    let rows = historyRows(selected).map(entry => {
      const row = { ...entry.row };
      if (row.kind === 'message') { const text = clipUtf8(row.text, 8000); row.truncated ||= text !== row.text; row.text = text; }
      else for (const key of ['input', 'output', 'details'] as const) { const text = clipUtf8(row[key], 2000); row.truncated ||= text !== row[key]; row[key] = text; }
      while (Buffer.byteLength(JSON.stringify(row)) > 12 * 1024) {
        row.truncated = true;
        if (row.kind === 'message') row.text = row.text.slice(0, Math.floor(row.text.length / 2));
        else for (const key of ['input', 'output', 'details'] as const) row[key] = row[key].slice(0, Math.floor(row[key].length / 2));
      }
      return { at: entry.at, row: compact && row.kind === 'tool' ? { ...row, input: '', output: '', details: '' } : row, history: true as const };
    });
    while (Buffer.byteLength(JSON.stringify(rows)) > 20 * 1024 && rows.length > 1) rows.shift();
    if (rows.length) {
      const first = rows[0].row.id;
      const index = selected.findIndex(entry => historyEntryId(entry) === first);
      if (index >= 0) start += index;
    }
    return { cursor: entries[start]?.id ?? boundary, hasMore: start > 0, rows };
  }
  details(branch: unknown, ids: string[], identify: (raw: string) => string | undefined) {
    const found = new Map<string, Extract<ContentRow, { kind: 'tool' }>>(); if (!Array.isArray(branch) || !ids.length) return found;
    // Resolve both advertised ID forms in batches, without rescanning the branch per row.
    type Node = { id: string; type: string; message?: { role?: string; toolCallId?: string; content?: unknown } };
    const entries = branch as Node[]; const wanted = new Set(ids); const unresolved = new Set(ids); const rawIds = new Set<string>(); const targets: { entry: Node; raw?: string; ids: string[] }[] = [];
    for (const entry of entries) {
      if (entry.type !== 'message' || entry.message?.role !== 'toolResult') continue;
      const raw = entry.message.toolCallId; const matches = [...new Set([historyEntryId(entry), typeof raw === 'string' ? identify(raw) : undefined])].filter((id): id is string => !!id && wanted.has(id));
      if (!matches.length) continue; for (const id of matches) unresolved.delete(id); if (typeof raw === 'string') rawIds.add(raw); targets.push({ entry, raw, ids: matches });
    }
    const calls = new Map<string, { entry: Node; block: { type: string; id: string; name?: unknown; arguments?: unknown }; pending?: string }>();
    for (const entry of entries) {
      if (entry.message?.role !== 'assistant' || !Array.isArray(entry.message.content)) continue;
      for (const block of entry.message.content) {
        if (block?.type !== 'toolCall' || typeof block.id !== 'string') continue;
        const pending = unresolved.size ? identify(block.id) : undefined;
        if (rawIds.has(block.id) || pending && unresolved.has(pending)) calls.set(block.id, { entry, block, ...(pending && unresolved.has(pending) ? { pending } : {}) });
      }
    }
    for (const target of targets) {
      const call = target.raw ? calls.get(target.raw) : undefined;
      const selected = call ? [{ ...call.entry, message: { ...call.entry.message, content: [call.block] } }, target.entry] : [target.entry];
      const row = historyRows(selected, 2).find(entry => entry.row.kind === 'tool')?.row; if (row?.kind !== 'tool') continue;
      for (const id of target.ids) found.set(id, boundContentRow({ ...row, id }) as Extract<ContentRow, { kind: 'tool' }>);
    }
    for (const call of calls.values()) if (call.pending && !found.has(call.pending)) { const input = jsonPreview(call.block.arguments); found.set(call.pending, boundContentRow({ id: call.pending, kind: 'tool', name: toolName.safeParse(call.block.name).success ? String(call.block.name) : 'tool', input: input.text, output: '', details: '', state: 'incomplete', truncated: input.truncated }) as Extract<ContentRow, { kind: 'tool' }>); }
    return found;
  }
  private target(branch: unknown, id: string, identify: (raw: string) => string | undefined) {
    if (!Array.isArray(branch)) return undefined;
    const entries = branch as { id: string; type: string; message?: { role?: string; toolCallId?: string; content?: unknown } }[];
    return entries.find(entry => entry.type === 'message' && entry.message?.role === 'toolResult' && (historyEntryId(entry) === id || typeof entry.message.toolCallId === 'string' && identify(entry.message.toolCallId) === id));
  }
  media(branch: unknown, id: string, identify: (raw: string) => string | undefined) { return mediaContent(this.target(branch, id, identify)?.message?.content)[0]; }
  detail(branch: unknown, id: string, identify: (raw: string) => string | undefined) {
    const target = this.target(branch, id, identify); if (!target || !Array.isArray(branch)) return undefined;
    const entries = branch as { id: string; type: string; message?: { role?: string; toolCallId?: string; content?: unknown } }[];
    const raw = target.message?.toolCallId;
    const call = raw && entries.find(entry => entry.message?.role === 'assistant' && Array.isArray(entry.message.content) && entry.message.content.some((block: { type?: unknown; id?: unknown }) => block?.type === 'toolCall' && block.id === raw));
    const row = historyRows(call ? [call, target] : [target], 2).find(entry => entry.row.kind === 'tool')?.row;
    if (row?.kind !== 'tool') return undefined;
    const bounded = boundContentRow({ ...row, id }); return bounded.kind === 'tool' ? bounded : undefined;
  }
}
