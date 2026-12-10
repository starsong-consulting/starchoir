import { createHash, randomUUID } from 'node:crypto';
import { customProvenance, sessionMessage } from './message-provenance.ts';
import { failureContent } from './provider-usage.ts';
import { PLOT_TOOL, plotSpec } from '../../protocol/src/plot.ts';
import { serializePlot } from './plot-graph.ts';
import { MAX_CONTENT_FRAME, MAX_CONTENT_ROWS, MAX_HISTORY_ROWS, MAX_MEDIA_PER_SESSION, toolName, type ContentRow, type ToolMetadata } from '../../protocol/src/index.ts';

const bytes = (text: string) => Buffer.byteLength(text, 'utf8');
export function clipUtf8(text: string, limit: number) {
  if (bytes(text) <= limit) return text;
  let result = ''; let size = 0;
  for (const char of text) { const length = bytes(char); if (size + length > limit) break; result += char; size += length; }
  return result;
}
const hiddenKeys = new Set(['thinking', 'reasoning', 'signature', 'signatures', 'providermetadata', 'provideroptions', 'usage']);
function previewLine(value: string) { const line = value.split(/\r?\n/, 1)[0].replace(/\s+/g, ' ').trim(); return line ? line.slice(0, 160) : undefined; }
function toolPreview(args: unknown, output = '') {
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    const record = args as Record<string, unknown>;
    for (const key of ['command', 'path', 'pattern', 'query', 'url', 'to', 'action']) { const value = record[key]; if (typeof value === 'string') { const line = previewLine(value); if (line) return line; } }
  }
  return previewLine(output);
}
const binaryValue = /^[A-Za-z0-9+/=\s]{4096,}$/;
/** Tool data is useful, but nested conversation/provider objects are not a second transcript channel. */
export function jsonPreview(value: unknown): { text: string; truncated: boolean } {
  let budget = 1024; let truncated = false;
  const seen = new WeakSet<object>();
  function visit(item: unknown, depth: number): unknown {
    if (--budget < 0 || depth > 6) { truncated = true; return '[limited preview]'; }
    if (typeof item === 'string') {
      // Long unbroken base64-ish payloads are almost always embedded binary or images.
      if (binaryValue.test(item)) { truncated = true; return '[excluded binary data]'; }
      const result = clipUtf8(item, 8192); if (result !== item) truncated = true; return result;
    }
    if (item === null || typeof item === 'boolean' || typeof item === 'number') return item;
    if (typeof item !== 'object') return null;
    if (seen.has(item)) { truncated = true; return '[circular]'; }
    seen.add(item);
    const object = item as Record<string, unknown>;
    if ('role' in object || /thinking|reasoning|signature/i.test(String(object.type))) return '[excluded conversation or thinking]';
    if (!Array.isArray(item) && /^(image|image_url|audio|video|input_image|input_audio)$/i.test(String(object.type))) return '[excluded image or media]';
    if (Array.isArray(item)) { if (item.length > 64) truncated = true; return item.slice(0, 64).map(entry => visit(entry, depth + 1)); }
    const result: Record<string, unknown> = Object.create(null);
    const keys = Object.keys(object); if (keys.length > 64) truncated = true;
    for (const key of keys.slice(0, 64)) {
      if (hiddenKeys.has(key.replace(/[_-]/g, '').toLowerCase())) continue;
      const safeKey = clipUtf8(key, 128); if (safeKey !== key) truncated = true;
      result[safeKey] = visit(object[key], depth + 1);
    }
    return result;
  }
  try { return { text: value === undefined ? '' : JSON.stringify(visit(value, 0), null, 2), truncated }; }
  catch { return { text: '[preview unavailable]', truncated: true }; }
}
function capturedToolInput(name: unknown, args: unknown) {
  if (name === PLOT_TOOL) {
    const parsed = plotSpec.safeParse(args);
    if (parsed.success) {
      const text = serializePlot(parsed.data);
      if (text) return { text, truncated: false, preview: previewLine(parsed.data.title) };
    }
  }
  return { ...jsonPreview(args), preview: toolPreview(args) };
}
const MEDIA_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_MEDIA_CHARS = 262_144;
/**
 * Image previews are part of content sharing, so they are extracted deliberately: only allowlisted
 * raster mime types, only well-formed base64, and only up to the per-frame budget.
 */
export function mediaContent(value: unknown, limit = 1): { mime: string; data: string }[] {
  if (!Array.isArray(value)) return [];
  const found: { mime: string; data: string }[] = [];
  for (const block of value) {
    if (found.length >= limit) break;
    const image = block as { type?: unknown; mimeType?: unknown; data?: unknown } | null;
    if (!image || image.type !== 'image') continue;
    if (typeof image.mimeType !== 'string' || !MEDIA_MIMES.has(image.mimeType)) continue;
    if (typeof image.data !== 'string' || !image.data || image.data.length > MAX_MEDIA_CHARS) continue;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) continue;
    found.push({ mime: image.mimeType, data: image.data });
  }
  return found;
}
function textContent(value: unknown): { text: string; truncated: boolean } {
  if (typeof value === 'string') { const text = clipUtf8(value, 22 * 1024); return { text, truncated: text !== value }; }
  if (!Array.isArray(value)) return { text: '', truncated: false };
  let text = ''; let truncated = false;
  // Never serialize entire message/content objects: thinking, signatures, images and provider fields stay local.
  for (const block of value) {
    if (block?.type !== 'text' || typeof block.text !== 'string') continue;
    const remaining = Math.max(0, 22 * 1024 - bytes(text) - (text ? 1 : 0));
    const part = clipUtf8(block.text, remaining);
    text += (text && part ? '\n' : '') + part;
    if (part !== block.text) truncated = true;
  }
  return { text, truncated };
}
export function boundContentRow(row: ContentRow): ContentRow {
  const bounded = { ...row };
  const fields = bounded.kind === 'message' ? ['text'] as const : ['input', 'output', 'details'] as const;
  const record = bounded as unknown as Record<string, string | boolean>;
  for (const field of fields) {
    const text = record[field] as string;
    record[field] = clipUtf8(text, 22 * 1024);
    if (record[field] !== text) bounded.truncated = true;
  }
  // Account for JSON escaping and leave room for generation, sequence, dropped count and frame envelope.
  while (bytes(JSON.stringify(bounded)) > MAX_CONTENT_FRAME - 512) {
    const longest = [...fields].sort((a, b) => (record[b] as string).length - (record[a] as string).length)[0];
    record[longest] = clipUtf8(record[longest] as string, Math.floor(bytes(record[longest] as string) * .75));
    bounded.truncated = true;
  }
  return bounded;
}

export function findToolRows(ids: string[], required: string[], any: string[], lookup: (id: string) => Extract<ContentRow, { kind: 'tool' }> | undefined) {
  let partial = false;
  for (const id of ids) {
    const row = lookup(id); if (!row) { partial = true; continue; }
    const text = [row.name, row.input, row.output, row.details].join('\n').replace(/[\x00-\x1f\x7f]/g, ' '); const lower = text.toLowerCase();
    if (!required.every(term => lower.includes(term)) || !any.some(term => lower.includes(term))) continue;
    const positions = any.map(term => lower.indexOf(term)).filter(position => position >= 0); const start = Math.max(0, Math.min(...positions) - 60);
    return { match: { rowId: id, excerpt: `${start ? '…' : ''}${text.slice(start, start + 240)}${text.length > start + 240 ? '…' : ''}` }, partial };
  }
  return { match: null, partial };
}
const historyId = (value: string) => createHash('sha256').update(value).digest('hex');
const historyMessageId = (value: string) => {
  const hash = historyId(value);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
};
/** Created only on successful registration. Updates without a captured start are deliberately ignored. */
export interface PublishOptions { history?: boolean; at?: number; }
export class LiveCapture {
  private rows = new Map<string, ContentRow>();
  private evictedKeys = new Set<string>();
  private mediaSent = new Set<string>();
  private previews = new Map<string, { mime: string; data: string }>();
  private previewBytes = 0;
  private starts = new WeakMap<object, string>();
  private activeMessages = new Map<string, string>();
  private nextMessage = 0;
  constructor(private publish: (row: ContentRow, options?: PublishOptions) => void, private publishMedia: (rowId: string, mime: string, data: string) => void = () => {}, private lazyTools = false) {}
  private emit(row: ContentRow, options?: PublishOptions) {
    this.publish(this.lazyTools && row.kind === 'tool' ? { ...row, input: '', output: '', details: '' } : row, options);
  }
  detail(id: string) { const row = [...this.rows.values()].find(value => value.id === id); return row?.kind === 'tool' ? row : undefined; }
  media(id: string) { return this.previews.get(id); }
  find(ids: string[], required: string[], any: string[]) { return findToolRows(ids, required, any, id => this.detail(id)); }
  /**
   * Recent session entries, sent once at registration so the dashboard opens with context instead
   * of an empty pane. Same redaction rules as live capture: text blocks only, no thinking, no media.
   */
  seed(entries: { row: ContentRow; at: number }[]) {
    for (const entry of entries.slice(-MAX_CONTENT_ROWS)) {
      if (this.rows.has(entry.row.id)) continue;
      const row = boundContentRow(entry.row);
      this.rows.set(row.id, row);
      if (this.rows.size > MAX_CONTENT_ROWS) {
        const oldest = this.rows.keys().next().value!;
        this.rows.delete(oldest); this.evictedKeys.add(oldest);
        if (this.evictedKeys.size > MAX_CONTENT_ROWS) this.evictedKeys.delete(this.evictedKeys.values().next().value!);
      }
      this.emit(row, { history: true, at: entry.at });
    }
  }
  private remember(key: string, row: ContentRow) {
    row = boundContentRow(row);
    if (JSON.stringify(this.rows.get(key)) === JSON.stringify(row)) return;
    this.rows.set(key, row);
    if (this.rows.size > MAX_CONTENT_ROWS) {
      // Mirror the eviction so a late update cannot republish the row under a fresh identity.
      const oldest = this.rows.keys().next().value!;
      this.rows.delete(oldest);
      this.evictedKeys.add(oldest);
      if (this.evictedKeys.size > MAX_CONTENT_ROWS) this.evictedKeys.delete(this.evictedKeys.values().next().value!);
    }
    this.emit(row);
  }
  message(message: unknown, phase: 'start' | 'update' | 'end') {
    if (!message || typeof message !== 'object') return;
    const source = message as Record<string, unknown>;
    const provenance = customProvenance(source);
    if ((source.role !== 'user' && source.role !== 'assistant' && !(source.role === 'custom' && provenance)) || typeof source.timestamp !== 'number') return;
    const signature = `${source.role}:${source.timestamp}`;
    let key = this.starts.get(source) ?? this.activeMessages.get(signature);
    if (phase === 'start' && !this.starts.has(source)) {
      key = `${signature}:${++this.nextMessage}`; this.starts.set(source, key); this.activeMessages.set(signature, key);
      if (this.activeMessages.size > MAX_CONTENT_ROWS) this.activeMessages.delete(this.activeMessages.keys().next().value!);
    }
    const failure = failureContent(source);
    if (!key && phase === 'end' && failure) { key = `${signature}:${++this.nextMessage}`; this.starts.set(source, key); this.activeMessages.set(signature, key); if (this.activeMessages.size > MAX_CONTENT_ROWS) this.activeMessages.delete(this.activeMessages.keys().next().value!); }
    if (!key) return;
    if (this.evictedKeys.has(key)) return;
    const previous = this.rows.get(key);
    if (previous?.kind === 'message' && previous.state !== 'streaming') return;
    const content = textContent(source.content);
    // Assistant turns that only call tools carry no prose. Publish the row lazily, on the first
    // non-empty text, so a tool-only turn does not become an empty placeholder row. Echoing the
    // previous text keeps a streaming row from flickering when a snapshot lacks text blocks.
    const body = content.text || (previous?.kind === 'message' && !previous.failure ? previous.text : '');
    const text = failure ? `${failure.text}${body ? `\n\nPartial response:\n${body}` : ''}` : body;
    if (!text) {
      if (phase === 'end') { this.starts.delete(source); this.activeMessages.delete(signature); }
      return;
    }
    this.remember(key, { id: previous?.id ?? randomUUID(), ...(Number.isSafeInteger(source.timestamp) && source.timestamp >= 0 ? { messageAt: source.timestamp } : {}), kind: 'message', role: source.role as 'user' | 'assistant' | 'custom', ...(provenance ? { provenance } : {}), ...(failure ? { failure: failure.failure } : {}), text, state: phase === 'end' || source.role !== 'assistant' ? 'complete' : 'streaming', truncated: content.truncated });
  }
  toolStart(tool: ToolMetadata, args: unknown) {
    if (tool.phase !== 'started' || this.rows.has(tool.id)) return;
    const input = capturedToolInput(tool.name, args);
    this.remember(tool.id, { id: tool.id, kind: 'tool', name: tool.name, input: input.text, output: '', details: '', ...(input.preview ? { preview: input.preview } : {}), state: 'running', truncated: input.truncated });
  }
  toolUpdate(id: string, result: unknown, ended?: Extract<ToolMetadata, { phase: 'ended' }>) {
    if (this.evictedKeys.has(id)) return;
    const previous = this.rows.get(id);
    if (previous?.kind !== 'tool' || previous.state !== 'running') return;
    const value = result && typeof result === 'object' ? result as Record<string, unknown> : {};
    const details = jsonPreview(value.details);
    const output = textContent(value.content);
    const images = mediaContent(value.content);
    this.remember(id, { ...previous, output: output.text, details: details.text, state: ended?.outcome ?? 'running', ...(ended?.durationMs === undefined ? {} : { durationMs: ended.durationMs }), ...(images.length ? { media: images.length } : {}), truncated: previous.truncated || details.truncated || output.truncated });
    // One preview per tool call, sent once, after the row that announces it.
    if (images.length && !this.mediaSent.has(id)) {
      this.mediaSent.add(id);
      if (this.mediaSent.size > MAX_CONTENT_ROWS) this.mediaSent.delete(this.mediaSent.values().next().value!);
      if (this.lazyTools) {
        const previous = this.previews.get(id); if (previous) this.previewBytes -= previous.data.length;
        this.previews.delete(id); this.previews.set(id, images[0]); this.previewBytes += images[0].data.length;
        while (this.previewBytes > MAX_MEDIA_PER_SESSION) { const oldest = this.previews.keys().next().value!; this.previewBytes -= this.previews.get(oldest)!.data.length; this.previews.delete(oldest); }
      } else this.publishMedia(id, images[0].mime, images[0].data);
    }
  }
  settle() {
    for (const [key, row] of this.rows) {
      if (row.kind === 'message' && row.state === 'streaming' || row.kind === 'tool' && row.state === 'running') this.remember(key, { ...row, state: 'incomplete' });
    }
  }
}


/** Stable browser identity for a persisted branch message. */
export function historyEntryId(entry: { id: string; type?: string; message?: { role?: string } }) {
  if (entry.type === 'custom_message' && customProvenance(sessionMessage(entry) ?? {})) return historyMessageId(entry.id);
  const role = entry.message?.role;
  return role === 'toolResult' ? historyId(entry.id) : role === 'user' || role === 'assistant' ? historyMessageId(entry.id) : undefined;
}
/** Branch previews include text and tool output, not thinking or embedded images. */
interface HistoryCandidate { identifier: string; message: Record<string, unknown>; omitted?: number; }
function* historyCandidates(branch: unknown[]) {
  for (let index = branch.length - 1; index >= 0; index--) {
    const entry = branch[index] as { id?: unknown; type?: string } | null;
    if (!entry || entry.type !== 'message' && entry.type !== 'custom_message') continue;
    const message = sessionMessage(entry); const identifier = String(entry.id ?? ''); if (!message || !identifier) continue;
    if (message.role !== 'toolResult') {
      if (message.role !== 'user' && message.role !== 'assistant' && !(message.role === 'custom' && customProvenance(message))) continue;
      const content = message.content; const text = typeof content === 'string' ? !!content : Array.isArray(content) && content.some(block => block?.type === 'text' && typeof block.text === 'string' && block.text.length > 0);
      if (!text && !failureContent(message)) continue;
    }
    yield { identifier, message } satisfies HistoryCandidate;
  }
}
function renderHistory(branch: unknown[], selected: HistoryCandidate[]): { row: ContentRow; at: number }[] {
  const needed = new Set(selected.flatMap(entry => entry.message.role === 'toolResult' && typeof entry.message.toolCallId === 'string' ? [entry.message.toolCallId] : []));
  const calls = new Map<string, { name: string; input: string; preview?: string; truncated: boolean }>();
  // Resolve only selected results' arguments; old and omitted tool payloads stay untouched.
  for (let index = branch.length - 1; index >= 0 && needed.size; index--) {
    const message = sessionMessage(branch[index]);
    if (message?.role !== 'assistant' || !Array.isArray(message.content)) continue;
    for (let block = message.content.length - 1; block >= 0; block--) {
      const call = message.content[block];
      if (call?.type !== 'toolCall' || typeof call.id !== 'string' || !needed.delete(call.id)) continue;
      const input = capturedToolInput(call.name, call.arguments);
      calls.set(call.id, { name: toolName.safeParse(call.name).success ? String(call.name) : 'tool', input: input.text, ...(input.preview ? { preview: input.preview } : {}), truncated: input.truncated });
    }
  }
  return selected.map(({ identifier, message, omitted }) => {
    const at = typeof message.timestamp === 'number' ? message.timestamp : Date.now();
    if (message.role !== 'toolResult') {
      const provenance = customProvenance(message); const content = textContent(message.content); const failure = failureContent(message); const text = failure ? `${failure.text}${content.text ? `\n\nPartial response:\n${content.text}` : ''}` : content.text;
      return { at, row: { id: historyMessageId(identifier), entryId: identifier, kind: 'message', role: message.role as 'user' | 'assistant' | 'custom', ...(provenance ? { provenance } : {}), ...(failure ? { failure: failure.failure } : {}), text, state: 'complete', truncated: content.truncated } };
    }
    const call = typeof message.toolCallId === 'string' ? calls.get(message.toolCallId) : undefined;
    const output = textContent(message.content); const details = jsonPreview(message.details);
    const name = call?.name ?? (toolName.safeParse(message.toolName).success ? String(message.toolName) : 'tool');
    return { at, row: { id: historyId(identifier), kind: 'tool', name, input: call?.input ?? '', output: output.text, details: details.text, ...(call?.preview ? { preview: call.preview } : {}), state: message.isError === true ? 'error' : 'success', ...(omitted ? { omitted } : {}), truncated: output.truncated || details.truncated || (call?.truncated ?? false) } };
  });
}
export function historyRows(branch: unknown, limit = MAX_HISTORY_ROWS): { row: ContentRow; at: number }[] {
  if (!Array.isArray(branch) || limit <= 0) return [];
  const selected: HistoryCandidate[] = [];
  for (const entry of historyCandidates(branch)) { selected.push(entry); if (selected.length >= limit) break; }
  return renderHistory(branch, selected.reverse());
}
export function searchHistory(branch: unknown, required: string[], any: string[]) {
  if (!Array.isArray(branch) || !any.length) return null;
  const requiredTerms = required.map(term => term.toLowerCase()); const anyTerms = any.map(term => term.toLowerCase());
  const excerpt = (text: string) => {
    const clean = text.replace(/[\x00-\x1f\x7f]/g, ' '); const lower = clean.toLowerCase();
    const position = Math.min(...anyTerms.map(term => lower.indexOf(term)).filter(index => index >= 0));
    const start = Number.isFinite(position) ? Math.max(0, position - 60) : 0;
    return `${start ? '…' : ''}${clean.slice(start, start + 240)}${clean.length > start + 240 ? '…' : ''}`;
  };
  const inspect = (batch: HistoryCandidate[]) => {
    for (const candidate of batch) {
      const message = candidate.message; const parts: string[] = [];
      const content = message.content;
      if (typeof content === 'string') parts.push(content);
      else if (Array.isArray(content)) for (const block of content) {
        if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text);
        else if (block?.type === 'toolCall') { if (typeof block.name === 'string') parts.push(block.name); try { parts.push(JSON.stringify(block.arguments)); } catch { /* cyclic arguments are not searchable */ } }
      }
      if (typeof message.toolName === 'string') parts.push(message.toolName);
      if (typeof message.details === 'string') parts.push(message.details);
      else if (message.details !== undefined) { try { parts.push(JSON.stringify(message.details)); } catch { /* cyclic details are not searchable */ } }
      const text = parts.join('\n'); const lower = text.toLowerCase();
      if (!anyTerms.some(term => lower.includes(term)) || !requiredTerms.every(term => lower.includes(term))) continue;
      const at = typeof message.timestamp === 'number' ? message.timestamp : Date.now();
      const source = message.role === 'toolResult' || Array.isArray(content) && content.some(block => block?.type === 'toolCall') ? 'tool' as const : 'message' as const;
      return { at, source, excerpt: excerpt(text) };
    }
    return null;
  };
  let batch: HistoryCandidate[] = [];
  for (const entry of historyCandidates(branch)) {
    batch.push(entry);
    if (batch.length === MAX_HISTORY_ROWS) { const match = inspect(batch); if (match) return match; batch = []; }
  }
  return batch.length ? inspect(batch) : null;
}
export function historyBackfill(branch: unknown) {
  if (!Array.isArray(branch)) return [];
  const selected: HistoryCandidate[] = [];
  let slots = 0; let tools = 0; let inTools = false; let representative = -1; let omitted = 0;
  const finishGroup = () => { if (representative >= 0 && omitted) selected[representative].omitted = omitted; representative = -1; omitted = 0; };
  for (const entry of historyCandidates(branch)) {
    if (entry.message.role === 'toolResult') {
      if (!inTools) { if (++slots > MAX_HISTORY_ROWS) break; inTools = true; representative = selected.length; selected.push(entry); tools++; }
      else if (tools < MAX_CONTENT_ROWS - MAX_HISTORY_ROWS) { selected.push(entry); tools++; }
      else omitted++;
    } else {
      if (inTools) finishGroup(); inTools = false;
      if (++slots > MAX_HISTORY_ROWS) break; selected.push(entry);
    }
  }
  if (inTools) finishGroup();
  return renderHistory(branch, selected.reverse());
}
export function initialHistory(branch: unknown, lazyTools = false) {
  if (!lazyTools) return historyRows(branch, 1).map(entry => ({ ...entry, row: boundContentRow(entry.row) }));
  const rows = historyRows(branch, 6); const recent: typeof rows = []; let size = 0;
  for (let index = rows.length - 1; index >= 0; index--) {
    const entry = { ...rows[index], row: boundContentRow(rows[index].row) };
    const row = entry.row.kind === 'tool' ? { ...entry.row, input: '', output: '', details: '' } : entry.row;
    const length = bytes(JSON.stringify({ row, history: true, at: entry.at }));
    // Keep a chronological suffix that fits the first batch; a large latest row stands alone.
    if (recent.length && size + length > 20 * 1024) break;
    recent.unshift(entry); size += length;
  }
  return recent;
}
