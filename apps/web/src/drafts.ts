import { z } from 'zod';
import { fullQuota, reclaimStorage } from './storage-reclaim.ts';
import { expandUploads, uploadAttachment } from './upload-draft.ts';
export const DRAFT_PREFIX = 'starchoir-input-v1:';
export const DRAFT_CHANGED_EVENT = 'starchoir-draft-changed';
export const MAX_INPUT_RECORDS = 100;
export const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const SCAN_MS = 3000;
export class DraftStorageError extends Error {
  constructor(readonly code: 'capacity' | 'conflict', message: string) { super(message); }
}
export function draftStorageError(error: unknown, kind: 'answers' | 'input' = 'answers') {
  const prefix = kind === 'answers' ? 'Your latest answers are not saved.' : 'Your latest input is not saved.';
  const keep = 'Keep this tab open; copy or export your input before refreshing.';
  if (error instanceof DraftStorageError && error.code === 'capacity') return `${prefix} Recovery storage is full (${MAX_INPUT_RECORDS} saved inputs or 2 MiB). Open Recovery > Saved inputs to export or delete old copies, then retry saving. ${keep}`;
  if (error instanceof DraftStorageError && error.code === 'conflict') return `${prefix} This input changed in another tab. Copy or export this tab's input before loading the other tab's version.`;
  const name = error && typeof error === 'object' && 'name' in error ? error.name : '';
  if (['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'].includes(String(name))) return `${prefix} This browser's storage quota is full. Open Recovery > Saved inputs to export or delete old copies, then retry saving. ${keep}`;
  if (name === 'SecurityError' || name === 'NotAllowedError') return `${prefix} Browser storage is blocked. Allow storage for this site, then retry saving. ${keep}`;
  if (error instanceof z.ZodError) return `${prefix} The recovery data could not be validated. ${keep}`;
  return `${prefix} Browser storage could not be updated. Retry saving, or check site storage permissions. ${keep}`;
}
const mode = z.enum(['prompt', 'steer', 'follow_up']);
const scope = z.object({ machine: z.string().min(1).max(128), localId: z.string().min(1).max(128) }).strict();
const answer = z.object({ selected: z.array(z.number().int().min(0).max(3)).max(4), custom: z.string(), notes: z.string(), labels: z.array(z.string().max(200)).max(4) }).strict();
export type DraftAnswer = z.infer<typeof answer>;
export type ConversationScope = z.infer<typeof scope>;
const value = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('composer'), text: z.string(), mode, fileScope: z.string().min(1).max(128).optional(), attachments: z.array(uploadAttachment).max(100).optional() }).strict(),
  z.object({ kind: z.literal('question'), id: z.string().min(1).max(128), shape: z.string().max(256), answers: z.record(z.string().regex(/^[0-3]$/), answer), globalNote: z.string(), delivery: z.enum(['draft', 'uncertain', 'acknowledged']).default('draft') }).strict(),
  z.object({ kind: z.literal('form'), id: z.string().min(1).max(128), values: z.record(z.string(), z.unknown()), delivery: z.enum(['draft', 'uncertain', 'acknowledged']).default('draft') }).strict(),
]);
const record = z.object({ version: z.literal(1), scope, value, updated: z.number().int().nonnegative().safe() }).strict();
export type InputDraft = z.infer<typeof record>;
export type DraftValue = z.infer<typeof value>;
const idOf = (value: DraftValue) => value.kind === 'composer' ? '' : value.id;
const keyFor = (target: ConversationScope, kind: DraftValue['kind'], id = '') => DRAFT_PREFIX + encodeURIComponent(JSON.stringify([target.machine, target.localId, kind, id]));
export class DraftStore {
  private expected = new Map<string, string | null>();
  private memory = new Map<string, InputDraft>();
  private sizes = new Map<string, { raw: string; bytes: number }>();
  private scan?: { at: number; entries: Map<string, number> };
  private encoder = new TextEncoder();
  constructor(private storage: Storage) {
    // Another tab's write arrives as a storage event; the measured sizes of the other drafts are then out of date.
    try { if (typeof window !== 'undefined' && storage === window.localStorage) window.addEventListener('storage', () => this.invalidate()); } catch { /* Without events the sizes still refresh on a timer. */ }
  }
  /** The sizes of the other saved inputs are measured again at the next save. */
  invalidate() { this.scan = undefined; }
  private notify() { try { if (typeof window !== 'undefined' && this.storage === window.localStorage) window.dispatchEvent(new window.Event(DRAFT_CHANGED_EVENT)); } catch { /* Saving does not depend on a notification. */ } }
  read(target: ConversationScope, kind: DraftValue['kind'], id = '') {
    const key = keyFor(target, kind, id);
    if (this.memory.has(key)) return this.memory.get(key);
    const raw = this.storage.getItem(key); this.expected.set(key, raw);
    if (!raw) return undefined;
    if (raw.length > MAX_INPUT_BYTES) throw new Error('Saved input exceeds limits');
    const saved = record.parse(JSON.parse(raw));
    if (keyFor(saved.scope, saved.value.kind, idOf(saved.value)) !== key) throw new Error('Saved input scope mismatch');
    this.memory.set(key, saved); return saved;
  }
  save(target: ConversationScope, next: DraftValue) {
    const parsed = value.parse(next); const key = keyFor(target, parsed.kind, idOf(parsed));
    const saved: InputDraft = { version: 1, scope: scope.parse({ machine: target.machine, localId: target.localId }), value: parsed, updated: Date.now() };
    try { if (!this.expected.has(key)) this.read(target, parsed.kind, idOf(parsed)); }
    finally { this.memory.set(key, saved); }
    const current = this.storage.getItem(key);
    if (parsed.kind === 'composer' && !parsed.text.length && !parsed.attachments?.length) {
      // A clear after send or deletion owns only the draft this tab saw.
      if (current !== null && current === this.expected.get(key)) this.storage.removeItem(key);
      this.expected.set(key, null); this.scan?.entries.delete(key); this.notify(); return;
    }
    if (current !== this.expected.get(key)) throw new DraftStorageError('conflict', 'This input changed in another tab. Copy or export your text before refreshing');
    const serialized = JSON.stringify(saved); const own = this.encoder.encode(serialized).length;
    // Typing saves on every keystroke. The other drafts are measured again only now and then, not read out of storage each time.
    const now = Date.now();
    if (!this.scan || now - this.scan.at > SCAN_MS) {
      const entries = new Map<string, number>();
      for (let index = 0; index < this.storage.length; index++) {
        const other = this.storage.key(index); if (!other?.startsWith(DRAFT_PREFIX)) continue;
        const raw = this.storage.getItem(other) ?? ''; const cached = this.sizes.get(other);
        entries.set(other, cached?.raw === raw ? cached.bytes : this.encoder.encode(raw).length);
        this.sizes.set(other, { raw, bytes: entries.get(other)! });
      }
      for (const other of this.sizes.keys()) if (!entries.has(other)) this.sizes.delete(other);
      this.scan = { at: now, entries };
    }
    let count = 1, bytes = own;
    for (const [other, length] of this.scan.entries) if (other !== key) { count++; bytes += length; }
    if (count > MAX_INPUT_RECORDS || bytes > MAX_INPUT_BYTES) throw new DraftStorageError('capacity', 'Saved input capacity reached. Export or explicitly forget inputs to make room');
    try { this.storage.setItem(key, serialized); }
    catch (error) {
      // Give up rebuildable caches first, then try the same write again.
      if (!fullQuota(error) || typeof window === 'undefined' || this.storage !== window.localStorage || !reclaimStorage(window.localStorage)) throw error;
      this.storage.setItem(key, serialized);
    }
    this.scan.entries.set(key, own); this.expected.set(key, serialized); this.notify();
  }
  all() {
    for (let index = 0; index < this.storage.length; index++) {
      const key = this.storage.key(index); if (!key?.startsWith(DRAFT_PREFIX) || this.memory.has(key)) continue;
      const parts = JSON.parse(decodeURIComponent(key.slice(DRAFT_PREFIX.length)));
      if (Array.isArray(parts) && parts.length === 4) this.read({ machine: parts[0], localId: parts[1] }, parts[2], parts[3]);
    }
    return [...this.memory.values()];
  }
  clearCompletedQuestions(pending: (ConversationScope & { id: string })[]) {
    const active = new Set(pending.flatMap(question => [keyFor(question, 'question', question.id), keyFor(question, 'form', question.id)]));
    let removed = 0;
    for (const saved of this.all()) {
      if (saved.value.kind === 'composer' || saved.value.delivery !== 'acknowledged') continue;
      const key = keyFor(saved.scope, saved.value.kind, saved.value.id);
      if (active.has(key) || this.storage.getItem(key) !== this.expected.get(key)) continue;
      this.forget(saved); removed++;
    }
    return removed;
  }
  forget(saved: InputDraft) {
    const key = keyFor(saved.scope, saved.value.kind, idOf(saved.value));
    this.storage.removeItem(key); this.memory.delete(key); this.expected.delete(key); this.scan?.entries.delete(key); this.notify();
  }
  resetMemory() { this.memory.clear(); this.expected.clear(); this.scan = undefined; }
}
export function questionShape(questions: { options: { label: string }[]; multiSelect?: boolean }[]) {
  const text = JSON.stringify(questions.map(q => [!!q.multiSelect, q.options.map(o => o.label)]));
  let hash = 2166136261; for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(16);
}
export function draftText(saved: InputDraft) {
  if (saved.value.kind === 'composer') return saved.value.attachments?.length ? expandUploads(saved.value.text, saved.value.attachments, true) : saved.value.text;
  if (saved.value.kind === 'form') return Object.entries(saved.value.values).map(([name, value]) => `${name}: ${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`).join('\n\n');
  return Object.entries(saved.value.answers).map(([index, answer]) => `Answer ${Number(index) + 1}: ${[...answer.labels, answer.custom, answer.notes].filter(Boolean).join('\n')}`).join('\n\n') + (saved.value.globalNote ? `\n\nGlobal note: ${saved.value.globalNote}` : '');
}
