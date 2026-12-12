import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { FollowupStore, FOLLOWUP_KEY, MAX_SAVED_MESSAGES, messageStorageError } from '../apps/web/src/followups.ts';
import { nextSteering, retryRefused } from '../apps/web/src/steering.ts';
function fixture() { const data = new Map<string, string>(); return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } }; }
const message = () => ({ id: randomUUID(), session: 's', machine: 'm', localId: 'l', text: 'Recoverable follow-up', mode: 'follow_up' as const, state: 'queued' as const });
test('all message modes persist; write-ahead sending restores uncertain and acknowledgment keeps a recovery copy', () => {
  const storage = fixture(); const store = new FollowupStore(storage); store.load(); const item = message();
  store.queue([], [{ ...item, mode: 'steer' }]); assert.equal(new FollowupStore(storage).load()[0].mode, 'steer');
  store.queue([{ ...item, mode: 'steer' }], [item]); assert.equal(new FollowupStore(storage).load()[0].delivery, 'queued');
  store.queue([item], [{ ...item, state: 'sending' }]); const restored = new FollowupStore(storage); restored.load(); assert.equal(restored.pending()[0].state, 'uncertain');
  store.acknowledge(item.id); assert.equal(store.pending().length, 1); assert.equal(store.rows[0].pending, true); store.queue([{ ...item, state: 'sending' }], []); const saved = new FollowupStore(storage); saved.load(); assert.equal(saved.pending().length, 0); assert.equal(saved.rows[0].delivery, 'acknowledged'); assert.equal(saved.rows[0].text, item.text);
  saved.clear(); assert.equal(storage.data.size, 0);
});
test('known-rejected messages keep their FIFO position across new command IDs and reloads', t => {
  t.mock.method(Date, 'now', () => 1000);
  const storage = fixture(); const store = new FollowupStore(storage); store.load();
  store.queue([], [message(), message()]); const [first, second] = store.pending();
  assert.ok(first.created! < second.created!);
  store.queue([first, second], [{ ...first, state: 'sending' }, second]); store.acknowledge(first.id);
  const retry = { ...first, id: randomUUID() };
  store.queue(store.pending(), [retry, second]);
  const reloaded = new FollowupStore(storage); reloaded.load();
  assert.deepEqual(reloaded.pending().map(row => row.id), [retry.id, second.id]);
});
test('competing tabs cannot fork a refused message or resurrect a confirmed one', () => {
  const storage = fixture(), first = new FollowupStore(storage), second = new FollowupStore(storage);
  first.load(); first.queue([], [{ ...message(), state: 'sending' }]); second.load();
  const [original] = first.pending();
  const retry = retryRefused(original, 1);
  assert.notEqual(retry.id, original.id);
  assert.equal(retryRefused(original, 1).id, retry.id);
  first.queue([original], [retry]); second.queue([original], [retryRefused(original, 1)]);
  assert.deepEqual(second.pending().map(row => row.id), [retry.id]);
  first.load(); const [saved] = first.pending(); assert.equal(saved.retryOf, original.id);
  assert.equal(nextSteering([saved], [{ ...saved, controllable: true }], 2), undefined);
  const sending = { ...saved, state: 'sending' as const };
  first.queue([saved], [sending]); second.load();
  assert.equal(retryRefused(sending, 2).state, 'uncertain');
  first.confirm(new Set([saved.id])); second.load(); second.queue([sending], [sending]);
  assert.deepEqual(first.load(), []);
});
test('legacy retries with the same FIFO slot are held once, independent same-text messages remain queued', () => {
  const storage = fixture(), store = new FollowupStore(storage);
  store.load(); store.queue([], [message()]);
  const [pending] = store.rows;
  storage.setItem(FOLLOWUP_KEY, JSON.stringify({ version: 2, rows: [pending, { ...pending, id: randomUUID() }, { ...pending, id: randomUUID(), created: pending.created + 1 }] }));
  store.load(); assert.equal(store.pending().length, 2); assert.equal(store.rows.length, 3);
});
test('storage failures block updates, stale tabs cannot overwrite queues, and malformed records stay bounded and old copies never expire', () => {
  const storage = fixture(); const first = new FollowupStore(storage); const second = new FollowupStore(storage); first.load(); second.load(); const item = message(); first.queue([], [item]);
  const unrelated = message(); second.queue([], [unrelated]); assert.equal(second.rows.length, 2);
  const competing = new FollowupStore(storage); competing.load(); second.queue([item, unrelated], [{ ...item, text: 'changed elsewhere' }, unrelated]);
  assert.throws(() => competing.queue([item, unrelated], [{ ...item, text: 'my competing edit' }, unrelated]), /same message changed/);
  first.load();
  storage.setItem = () => { throw new Error('Quota'); }; assert.throws(() => first.queue([item], [{ ...item, text: 'edited' }])); assert.equal(first.rows[0].text, 'changed elsewhere');
  const old = fixture(); old.setItem(FOLLOWUP_KEY, JSON.stringify({ version: 1, rows: [{ ...first.rows[0], created: Date.now() - 30 * 86400_000 }] })); assert.equal(new FollowupStore(old).load().length, 1); assert.equal(old.data.size, 1);
  old.setItem(FOLLOWUP_KEY, '{invalid'); assert.throws(() => new FollowupStore(old).load());
});
test('a storage-full retry compacts the durable queue without dropping input or weakening receipt checks', () => {
  const storage = fixture(); const store = new FollowupStore(storage); store.load();
  const first = { ...message(), text: 'Keep my draft. Grüße 🫖\n'.repeat(250) };
  const other = message(); store.queue([], [first, other]);
  const original = storage.getItem(FOLLOWUP_KEY)!;
  const write = storage.setItem;
  storage.setItem = (key, value) => {
    if (value.length > original.length) throw new DOMException('Quota', 'QuotaExceededError');
    write(key, value);
  };
  store.queue([first, other], [{ ...first, state: 'sending' }, other]);
  const persisted = storage.getItem(FOLLOWUP_KEY)!;
  assert.ok(persisted.length < original.length);
  const restored = new FollowupStore(storage); restored.load();
  const [unconfirmed, next] = restored.pending();
  assert.deepEqual([unconfirmed.text, unconfirmed.state, next.id], [first.text, 'uncertain', other.id]);
  const retry = { ...unconfirmed, id: randomUUID(), state: 'queued' as const };
  restored.queue(restored.pending(), [retry, next]);
  const fresh = new FollowupStore(storage); fresh.load();
  assert.deepEqual(fresh.pending().map(row => [row.id, row.text, row.state]), [[retry.id, first.text, 'queued'], [other.id, other.text, 'queued']]);
  const before = storage.getItem(FOLLOWUP_KEY);
  storage.setItem = () => { throw new DOMException('Quota', 'QuotaExceededError'); };
  assert.throws(() => fresh.queue(fresh.pending(), [{ ...retry, state: 'sending' }, next]), { name: 'QuotaExceededError' });
  assert.equal(storage.getItem(FOLLOWUP_KEY), before);
  assert.equal(fresh.pending()[0].state, 'queued');
});

test('queued upload metadata survives reload and concurrent unrelated queue changes', () => {
  const storage = fixture(); const first = new FollowupStore(storage); const second = new FollowupStore(storage); first.load(); second.load();
  const item = { ...message(), text: 'See [File 1]', uploads: [{ id: randomUUID(), uploadId: randomUUID(), token: '[File 1]', name: 'x.txt', type: 'text/plain', size: 5, lastModified: 0, offset: 0 }], uploadStatus: 'uploading' as const };
  first.queue([], [item]); const other = message(); second.queue([], [other]);
  const progress = { ...item, uploads: [{ ...item.uploads[0], offset: 3 }] }; first.queue([item], [progress]);
  const reloaded = new FollowupStore(storage); reloaded.load(); assert.equal(reloaded.pending().find(row => row.id === item.id)?.uploads?.[0].offset, 3); assert.equal(reloaded.pending().length, 2);
  const peer = new FollowupStore(storage); peer.load(); first.queue([progress], [{ ...progress, uploads: [{ ...progress.uploads[0], offset: 4 }] }]);
  const peerRows = peer.pending(); peer.queue(peerRows, peerRows.map(row => row.id === item.id ? { ...row, uploadStatus: 'attention' as const } : row));
  assert.equal(peer.pending().find(row => row.id === item.id)?.uploads?.[0].offset, 4);
});
test('recovery capacity blocks new queue writes without evicting any saved or pending messages', () => {
  const storage = fixture(); const store = new FollowupStore(storage); store.load(); const pending = message(); store.queue([], [pending]);
  storage.setItem(FOLLOWUP_KEY, JSON.stringify({ version: 2, rows: [store.rows[0], ...Array.from({ length: MAX_SAVED_MESSAGES - 1 }, () => ({ ...store.rows[0], id: randomUUID(), delivery: 'acknowledged', pending: false }))] })); store.load();
  assert.throws(() => store.queue([pending], [pending, message()]), /count limit/);
  assert.equal(store.rows.length, MAX_SAVED_MESSAGES); assert.ok(store.rows.find(row => row.id === pending.id)?.pending); assert.equal(store.pending().length, 1);
});
