import { acpHarness, nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';
import type { ContentEntry, LiveContent } from '../../../packages/protocol/src/index.ts';
import { fetchJsonResponse } from './network.ts';

export const CONTENT_FRESH_MS = 5000;
export interface ContentSnapshot { session: string; content: LiveContent | null; etag?: string; fetchedAt: number; }
interface Cached extends ContentSnapshot { bytes: number; }
export class ContentCache {
  private entries = new Map<string, Cached>();
  private bytes = 0; private recent = new Set<string>();
  constructor(private maxEntries = 1000, private maxBytes = 8 * 1024 * 1024) {}
  peek(session: string): ContentSnapshot | undefined { return this.entries.get(session); }
  select(session: string) { this.recent.delete(session); this.recent.add(session); while (this.recent.size > 25) this.recent.delete(this.recent.values().next().value!); }
  get(session: string) {
    const entry = this.entries.get(session);
    if (entry) { this.entries.delete(session); this.entries.set(session, entry); }
    return entry;
  }
  put(snapshot: ContentSnapshot) {
    const previous = this.entries.get(snapshot.session);
    const bytes = previous?.content === snapshot.content ? previous.bytes : new TextEncoder().encode(JSON.stringify(snapshot.content)).length;
    this.delete(snapshot.session);
    if (bytes > this.maxBytes) return;
    this.entries.set(snapshot.session, { ...snapshot, bytes }); this.bytes += bytes;
    while (this.entries.size > this.maxEntries || this.bytes > this.maxBytes) { const victim = [...this.entries.keys()].find(id => !this.recent.has(id)) ?? this.entries.keys().next().value!; this.delete(victim); }
  }
  delete(session: string) { const entry = this.entries.get(session); if (entry) this.bytes -= entry.bytes; this.entries.delete(session); }
  clear() { this.entries.clear(); this.recent.clear(); this.bytes = 0; }
  get retainedBytes() { return this.bytes; }
}
export interface CachedHistory { rows: ContentEntry[]; cursor: string | null; more: boolean; }
/** Page data stays in tab memory and is isolated to the exact runtime and capture. */
export class HistoryCache {
  private entries = new Map<string, { value: CachedHistory; bytes: number }>(); private bytes = 0;
  constructor(private maxEntries = 25, private maxBytes = 8 * 1024 * 1024) {}
  get(key: string): CachedHistory | undefined { const entry = this.entries.get(key); if (!entry) return; this.entries.delete(key); this.entries.set(key, entry); return entry.value; }
  put(key: string, value: CachedHistory) {
    const bytes = new TextEncoder().encode(JSON.stringify(value)).length; this.delete(key); if (bytes > this.maxBytes) return;
    this.entries.set(key, { value, bytes }); this.bytes += bytes;
    while (this.entries.size > this.maxEntries || this.bytes > this.maxBytes) this.delete(this.entries.keys().next().value!);
  }
  delete(key: string) { const entry = this.entries.get(key); if (entry) this.bytes -= entry.bytes; this.entries.delete(key); }
  deleteSession(session: string) { for (const key of this.entries.keys()) { try { if (JSON.parse(key)[0] === session) this.delete(key); } catch { this.delete(key); } } }
  clear() { this.entries.clear(); this.bytes = 0; }
}
// A native socket epoch changes the capture generation, not the runtime/row
// identities. Keep the exact runtime's last live view for display, never as
// confirmation of the new generation or across a content-sharing mode change.
export function retainAgyView(localId: string | undefined, cached: ContentSnapshot | undefined, meta: { mode: LiveContent['mode'] } | undefined) {
  return localId && acpHarness(nativeIdentity(localId)?.harness) && meta?.mode === 'live' && cached?.content?.mode === 'live' && cached.content.generation !== 'persisted';
}
export function matchesContent(snapshot: ContentSnapshot | undefined, meta: { mode: LiveContent['mode']; generation: string } | undefined) {
  if (!snapshot) return false;
  if (!meta) return !snapshot.content || snapshot.content.mode !== 'live';
  if (!snapshot.content) return meta.mode !== 'live';
  return snapshot.content.mode === meta.mode && snapshot.content.generation === meta.generation;
}
export function currentContent(snapshot: ContentSnapshot | undefined, meta: { connected: boolean } | undefined, inventoryAt: number) {
  const content = snapshot?.content;
  if (!content || !meta || inventoryAt < snapshot!.fetchedAt || meta.connected === content.connected) return content;
  return { ...content, connected: meta.connected };
}
export async function fetchContent(session: string, cached: ContentSnapshot | undefined, signal: AbortSignal): Promise<ContentSnapshot> {
  const { response, value } = await fetchJsonResponse<{ content?: LiveContent | null }>(`/api/content?session=${encodeURIComponent(session)}&compact=1`, {
    credentials: 'same-origin', headers: cached?.etag ? { 'If-None-Match': cached.etag } : {},
  }, signal);
  if (response.status === 304 && cached) return { ...cached, fetchedAt: Date.now() };
  if (!response.ok) throw new Error('Content refresh failed');
  return { session, content: value?.content ?? null, etag: response.headers.get('ETag') ?? undefined, fetchedAt: Date.now() };
}
