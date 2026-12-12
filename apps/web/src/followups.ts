import { z } from 'zod';
import LZString from 'lz-string';
import type { QueuedSteering } from './steering.ts';
import { nativeSessionId } from '../../../packages/protocol/src/native-harness.ts';
import { uploadAttachment } from './upload-draft.ts';
import { reclaimStorage } from './storage-reclaim.ts';
export const FOLLOWUP_KEY = 'starchoir-followups-v1';
export const MAX_SAVED_MESSAGES = 1000;
const MAX_BYTES = 1024 * 1024;
const COMPRESSED = 'lz:';
const fullQuota = (error: unknown) => ['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'].includes((error as { name?: string })?.name ?? '');
/** Copies no longer queued are kept this long for recovery, then dropped on load. */
const COPY_RETENTION_MS = 7 * 86_400_000;
const sameText = (row: { machine: string; localId: string; text: string }) => JSON.stringify([row.machine, row.localId, row.text]);
const entry = z.object({ id: z.string().uuid(), session: z.string().min(1).max(400), machine: z.string().min(1).max(128), localId: z.string().min(1).max(128), text: z.string(), retryOf: z.string().uuid().optional(), retryAt: z.number().int().nonnegative().optional(), expectedTurnId: nativeSessionId.optional(), batchBoundary: z.string().max(256).optional(), mode: z.enum(['prompt', 'steer', 'follow_up']).default('follow_up'), delivery: z.enum(['queued', 'uncertain', 'acknowledged']), pending: z.boolean(), created: z.number().int().nonnegative().safe(), uploads: z.array(uploadAttachment).min(1).max(100).optional(), uploadStatus: z.enum(['uploading', 'attention']).optional() }).strict();
export type SavedFollowup = z.infer<typeof entry>;
function parse(raw: string | null): SavedFollowup[] {
  if (!raw) return [];
  if (raw.startsWith(COMPRESSED)) {
    raw = LZString.decompressFromUTF16(raw.slice(COMPRESSED.length));
    if (!raw) throw new Error('Invalid saved messages; export before attempting recovery');
  }
  if (new TextEncoder().encode(raw).length > MAX_BYTES) throw new Error('Saved messages exceed the 1 MiB storage limit');
  const result = z.object({ version: z.union([z.literal(1), z.literal(2)]), rows: z.array(entry).max(MAX_SAVED_MESSAGES) }).strict().safeParse(JSON.parse(raw));
  if (!result.success) throw new Error('Invalid saved messages; export before attempting recovery');
  if (new Set(result.data.rows.map(row => row.id)).size !== result.data.rows.length || result.data.rows.filter(row => row.pending).length > 20) throw new Error('Invalid saved queue');
  return result.data.rows;
}
const equal = (a: SavedFollowup | undefined, b: SavedFollowup | undefined) => JSON.stringify(a) === JSON.stringify(b);
function immutable(row: SavedFollowup) { return JSON.stringify({ id: row.id, session: row.session, machine: row.machine, localId: row.localId, text: row.text, expectedTurnId: row.expectedTurnId, batchBoundary: row.batchBoundary, mode: row.mode, created: row.created }); }
export function mergeMessages(base: SavedFollowup[], ours: SavedFollowup[], theirs: SavedFollowup[]) {
  const before = new Map(base.map(row => [row.id, row])); const local = new Map(ours.map(row => [row.id, row])); const current = new Map(theirs.map(row => [row.id, row]));
  const result: SavedFollowup[] = [];
  for (const id of new Set([...current.keys(), ...local.keys(), ...before.keys()])) {
    const b = before.get(id); const o = local.get(id); const t = current.get(id); let merged: SavedFollowup | undefined;
    // A competing tab has already replaced or confirmed the rejected command. Its decision wins.
    if (!b && o?.retryOf && before.has(o.retryOf) && !current.get(o.retryOf)?.pending) merged = t;
    else if (equal(o, b)) merged = t;
    else if (equal(t, b) || equal(o, t)) merged = o;
    else if (o && t && immutable(o) === immutable(t)) {
      const rank = { queued: 0, uncertain: 1, acknowledged: 2 };
      const beforeUploads = JSON.stringify(b?.uploads); const ourUploads = JSON.stringify(o.uploads); const theirUploads = JSON.stringify(t.uploads);
      if (ourUploads !== theirUploads && ourUploads !== beforeUploads && theirUploads !== beforeUploads) throw new Error('The same message changed in another tab. Export both versions before resolving this conflict');
      const uploadSource = theirUploads === beforeUploads ? o : t;
      merged = { ...t, uploads: uploadSource.uploads, uploadStatus: uploadSource.uploadStatus, pending: o.pending && t.pending, delivery: rank[o.delivery] > rank[t.delivery] ? o.delivery : t.delivery };
    } else if (b && (!o || !t) && immutable((o ?? t)!) === immutable(b)) {
      // Confirmation or explicit deletion wins over a concurrent delivery-state update.
      merged = undefined;
    } else throw new Error('The same message changed in another tab. Export both versions before resolving this conflict');
    if (merged) result.push(merged);
  }
  return result;
}
export class FollowupStore {
  rows: SavedFollowup[] = [];
  private expected: string | null | undefined;
  private plain?: string;
  constructor(private storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {}
  load() {
    const raw = this.storage.getItem(FOLLOWUP_KEY); const rows = parse(raw); if (this.expected !== raw) this.plain = undefined; this.expected = raw; this.rows = rows;
    // Older tabs could fork one pending command into several IDs. Retries preserve the original FIFO timestamp.
    const slots = new Set<string>();
    const fresh = rows.filter(row => row.pending || Date.now() - row.created < COPY_RETENTION_MS).map(row => {
      if (!row.pending) return row;
      const slot = JSON.stringify([row.machine, row.localId, row.created, row.mode, row.text]);
      if (slots.has(slot)) return { ...row, pending: false };
      slots.add(slot); return row;
    });
    if (fresh.length !== rows.length || fresh.some((row, i) => row !== rows[i])) this.save(fresh);
    return this.rows;
  }
  private save(proposed: SavedFollowup[]) {
    const current = this.storage.getItem(FOLLOWUP_KEY);
    const rows = this.expected !== undefined && current !== this.expected ? mergeMessages(this.rows, proposed, parse(current)) : proposed;
    const serialized = JSON.stringify({ version: 2, rows });
    if (rows.length > MAX_SAVED_MESSAGES) throw new Error('Saved message count limit reached. Export copies before explicitly forgetting any');
    if (rows.filter(row => row.pending).length > 20) throw new Error('Twenty queued messages are already saved across your tabs');
    if (new TextEncoder().encode(serialized).length > MAX_BYTES) throw new Error('Saved messages reached the 1 MiB limit. Export copies before explicitly forgetting any');
    if (rows.length) {
      if (current !== this.expected || serialized !== this.plain) this.expected = this.write(current, serialized);
      this.plain = serialized;
    } else { this.storage.removeItem(FOLLOWUP_KEY); this.expected = null; this.plain = undefined; }
    this.rows = rows;
  }
  private write(current: string | null, serialized: string) {
    const compact = () => COMPRESSED + LZString.compressToUTF16(serialized);
    let next = current?.startsWith(COMPRESSED) ? compact() : serialized;
    if (current === next) return next;
    try { this.storage.setItem(FOLLOWUP_KEY, next); return next; }
    catch (error) {
      if (!fullQuota(error)) throw error;
      // Give up rebuildable caches first, then try the same write again.
      if (typeof window !== 'undefined' && this.storage === window.localStorage && reclaimStorage(window.localStorage)) {
        try { this.storage.setItem(FOLLOWUP_KEY, next); return next; } catch (retry) { if (!fullQuota(retry)) throw retry; }
      }
      if (next !== serialized) throw error;
      // Replace atomically. A failed quota retry must leave every durable copy and delivery state intact.
      next = compact();
      if (next.length >= serialized.length) throw error;
      this.storage.setItem(FOLLOWUP_KEY, next);
    }
    return next;
  }
  queue(before: QueuedSteering[], after: QueuedSteering[]) {
    const prior = new Set(before.map(row => row.id));
    const pending = new Set(this.rows.filter(row => row.pending).map(row => row.id));
    // Do not write a stale in-flight row back after the storage listener has observed its removal.
    after = after.filter(row => (!prior.has(row.id) || pending.has(row.id)) && (!row.retryOf || !prior.has(row.retryOf) || pending.has(row.retryOf)));
    const keep = new Set(after.map(row => row.id)); const removed = new Set(before.filter(row => !keep.has(row.id)).map(row => row.id));
    // A removed row whose text is queued again under a new ID was resent; the new row is the recovery copy.
    const resent = new Set(after.filter(row => !this.rows.some(saved => saved.id === row.id)).map(row => sameText(row)));
    const rows = this.rows.filter(row => !(removed.has(row.id) && resent.has(sameText(row)))).map(row => removed.has(row.id) ? { ...row, pending: false } : row);
    for (const row of after) {
      const index = rows.findIndex(value => value.id === row.id);
      const saved = index >= 0 ? rows[index] : undefined;
      // Preserve FIFO across command-ID retries and break same-millisecond insertion ties.
      const created = saved?.created ?? row.created ?? Math.max(Date.now(), ...rows.map(row => row.created + 1));
      const value: SavedFollowup = { id: row.id, retryOf: row.retryOf, retryAt: row.retryAt, session: row.session, machine: row.machine, localId: row.localId, text: row.text, expectedTurnId: row.expectedTurnId, batchBoundary: row.batchBoundary, mode: row.mode ?? 'steer', delivery: saved?.delivery === 'acknowledged' ? 'acknowledged' : row.state !== 'queued' || saved?.delivery === 'uncertain' ? 'uncertain' : 'queued', pending: saved?.pending === false ? false : true, created, ...(row.uploads?.length ? { uploads: row.uploads, uploadStatus: row.uploadStatus ?? 'attention' } : {}) };
      if (index >= 0) rows[index] = value; else rows.push(value);
    }
    this.save(rows);
  }
  backup(row: QueuedSteering) { this.save([...this.rows, { id: row.id, session: row.session, machine: row.machine, localId: row.localId, text: row.text, expectedTurnId: row.expectedTurnId, batchBoundary: row.batchBoundary, mode: row.mode ?? 'steer', delivery: 'queued', pending: false, created: Date.now() }]); }
  confirm(ids: Set<string>) {
    // Older copies of a confirmed message (earlier IDs from resends) are no longer needed either.
    const delivered = new Set(this.rows.filter(row => ids.has(row.id) && row.delivery !== 'queued').map(sameText));
    const rows = this.rows.filter(row => (!ids.has(row.id) || row.delivery === 'queued') && !(delivered.has(sameText(row)) && !row.pending));
    if (rows.length !== this.rows.length) this.save(rows);
  }
  usage() { return { count: this.rows.length, bytes: new TextEncoder().encode(JSON.stringify({ version: 2, rows: this.rows })).length, nearLimit: this.rows.length >= MAX_SAVED_MESSAGES * .8 || new TextEncoder().encode(JSON.stringify(this.rows)).length >= MAX_BYTES * .8 }; }
  acknowledge(ids: string | Set<string>) { const matches = typeof ids === 'string' ? new Set([ids]) : ids; this.save(this.rows.map(row => matches.has(row.id) ? { ...row, delivery: 'acknowledged' } : row)); }
  release(id: string) { this.save(this.rows.map(row => row.id === id ? { ...row, pending: false } : row)); }
  forget(ids: Set<string>) { this.save(this.rows.filter(row => !ids.has(row.id))); }
  clear() { this.storage.removeItem(FOLLOWUP_KEY); this.expected = null; this.plain = undefined; this.rows = []; }
  pending() { return this.rows.filter(row => row.pending).sort((a, b) => a.created - b.created).map(row => ({ id: row.id, retryOf: row.retryOf, retryAt: row.retryAt, session: row.session, machine: row.machine, localId: row.localId, text: row.text, expectedTurnId: row.expectedTurnId, batchBoundary: row.batchBoundary, mode: row.mode, created: row.created, ...(row.uploads?.length ? { uploads: row.uploads, uploadStatus: row.uploadStatus ?? 'attention' } : {}), state: row.delivery === 'queued' ? 'queued' as const : 'uncertain' as const })); }
}
export function messageStorageError(error: unknown) {
  const name = (error as { name?: string })?.name;
  if (fullQuota(error)) return 'Browser storage is full. In Settings > Recovery > Saved inputs, export before removing any copies.';
  if (name === 'SecurityError') return 'This browser has blocked storage. Export your input before changing browser settings.';
  const message = error instanceof Error ? error.message : '';
  return /^(The same message|Saved message count|Twenty queued messages|Saved messages reached|Invalid saved|Saved messages exceed)/.test(message) ? message : 'Browser storage could not be written. Export or copy your input before attempting recovery.';
}
