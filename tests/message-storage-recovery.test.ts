import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { FollowupStore, FOLLOWUP_KEY, messageStorageError } from '../apps/web/src/followups.ts';
const message = () => ({ id: randomUUID(), session: 's', machine: 'm', localId: 'l', text: 'Keep until Pi receives', mode: 'steer' as const, state: 'queued' as const });
const fixture = () => { const map = new Map<string, string>(); return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); }, removeItem: (key: string) => { map.delete(key); } }; };
test('40 retained copies do not block unrelated session sends; no copies are evicted', () => {
  const storage = fixture(); const a = new FollowupStore(storage); const b = new FollowupStore(storage); a.load(); b.load();
  for (let index = 0; index < 50; index++) { const row = message(); a.backup(row); }
  const incoming = message(); b.queue([], [incoming]); assert.equal(b.rows.length, 51); assert.equal(b.pending().length, 1); assert.equal(new FollowupStore(storage).load().length, 51);
});
test('cross-tab acknowledgments and uncertain markers never become queued again', () => {
  const storage = fixture(); const a = new FollowupStore(storage); a.load(); const item = message(); a.queue([], [item]); const b = new FollowupStore(storage); b.load();
  a.queue([item], [{ ...item, state: 'sending' }]); b.queue([item], [item]); assert.equal(b.pending()[0].state, 'uncertain');
  a.acknowledge(item.id); b.queue([item], [item]); assert.equal(b.pending().length, 1); assert.equal(b.pending()[0].state, 'uncertain'); assert.equal(b.rows[0].delivery, 'acknowledged');
  b.confirm(new Set([item.id])); a.queue([], []); assert.equal(a.rows.length, 0); assert.equal(storage.getItem(FOLLOWUP_KEY), null);
});
test('confirmation or explicit deletion merges with concurrent delivery-state changes', () => {
  for (const deleteFirst of [true, false]) {
    const storage = fixture(); const first = new FollowupStore(storage); first.load(); const item = message(); first.queue([], [item]);
    first.queue([item], [{ ...item, state: 'sending' }]);
    const second = new FollowupStore(storage); second.load();
    if (deleteFirst) { first.confirm(new Set([item.id])); second.acknowledge(item.id); }
    else { first.acknowledge(item.id); second.confirm(new Set([item.id])); }
    assert.equal(new FollowupStore(storage).load().length, 0);
  }
});
test('deleting a copy does not silently discard a concurrent edit', () => {
  const storage = fixture(); const first = new FollowupStore(storage); first.load(); const item = message(); first.queue([], [item]);
  const second = new FollowupStore(storage); second.load(); first.forget(new Set([item.id]));
  assert.throws(() => second.queue([item], [{ ...item, text: 'Changed message' }]), /same message changed/);
  assert.equal(second.rows[0].text, item.text);
});
test('only Pi-confirmed frozen messages are removed, not coordinator acceptance or newly edited queued input', () => {
  const storage = fixture(); const store = new FollowupStore(storage); store.load(); const item = message(); store.queue([], [item]); store.confirm(new Set([item.id])); assert.equal(store.rows.length, 1);
  store.queue([item], [{ ...item, state: 'sending' }]); store.acknowledge(item.id); assert.equal(store.rows.length, 1); store.confirm(new Set([item.id])); assert.equal(store.rows.length, 0);
});
test('Firefox quota, blocked storage, conflicts and capacity have precise non-destructive explanations', () => {
  assert.match(messageStorageError(new DOMException('internal details', 'QuotaExceededError')), /storage is full/);
  assert.match(messageStorageError(new DOMException('private path', 'SecurityError')), /blocked storage/);
  assert.match(messageStorageError(new Error('Saved message count limit reached. Export copies')), /count limit/);
  assert.ok(!messageStorageError(new Error('private untrusted exception')).includes('private untrusted'));
});
