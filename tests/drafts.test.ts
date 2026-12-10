import test from 'node:test';
import assert from 'node:assert/strict';
import { DraftStore, DraftStorageError, draftStorageError, DRAFT_PREFIX } from '../apps/web/src/drafts.ts';
function fixture() { const data = new Map<string, string>(); return { data, storage: { get length() { return data.size; }, key: (index: number) => [...data.keys()][index] ?? null, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); }, clear: () => data.clear() } }; }
const scope = { machine: 'machine', localId: 'conversation' };
test('message drafts and questionnaire fields survive new stores without expiration and export excludes credentials', () => {
  const f = fixture(); f.storage.setItem('admin-credential', 'not part of recovery'); const store = new DraftStore(f.storage);
  store.save(scope, { kind: 'composer', text: 'unfinished prompt', mode: 'prompt' });
  store.save(scope, { kind: 'question', id: 'q', shape: 'shape', answers: { 0: { selected: [1], labels: ['Chosen label'], custom: 'kept custom', notes: 'per-question note' } }, globalNote: 'global note', delivery: 'uncertain' });
  for (const [key, raw] of f.data) if (key.startsWith(DRAFT_PREFIX)) f.data.set(key, JSON.stringify({ ...JSON.parse(raw), updated: 0 }));
  const recovered = new DraftStore(f.storage); const rows = recovered.all(); assert.equal(rows.length, 2); assert.equal(rows[0].updated, 0); assert.equal((recovered.read(scope, 'composer')!.value as any).text, 'unfinished prompt'); assert.equal((recovered.read(scope, 'question', 'q')!.value as any).globalNote, 'global note'); assert.ok(!JSON.stringify(rows).includes('not part of recovery'));
  recovered.forget(rows[0]); assert.equal(recovered.all().length, 1); assert.equal(f.storage.getItem('admin-credential'), 'not part of recovery');
});
test('stale tabs cannot overwrite another draft and retain their own text in memory for copying/export', () => {
  const f = fixture(); const a = new DraftStore(f.storage); const b = new DraftStore(f.storage); a.read(scope, 'composer'); b.read(scope, 'composer'); a.save(scope, { kind: 'composer', text: 'first tab', mode: 'steer' });
  assert.throws(() => b.save(scope, { kind: 'composer', text: 'second tab', mode: 'steer' }), /another tab/); assert.equal((b.read(scope, 'composer')!.value as any).text, 'second tab'); assert.equal((new DraftStore(f.storage).read(scope, 'composer')!.value as any).text, 'first tab');
});
test('clearing an empty composer neither conflicts with nor claims a newer draft in another tab', () => {
  const { storage } = fixture(), here = new DraftStore(storage), there = new DraftStore(storage);
  const draft = (text: string) => ({ kind: 'composer' as const, text, mode: 'steer' as const });
  here.save(scope, draft('original')); there.read(scope, 'composer');
  there.save(scope, draft('other tab edit'));
  assert.throws(() => here.save(scope, draft('local edit')), /another tab/);
  here.save(scope, draft(''));
  assert.deepEqual(new DraftStore(storage).read(scope, 'composer')?.value, draft('other tab edit'));
  assert.throws(() => here.save(scope, draft('new local edit')), /another tab/);
  there.save(scope, draft('')); here.save(scope, draft('')); here.save(scope, draft('next message'));
  assert.deepEqual(new DraftStore(storage).read(scope, 'composer')?.value, draft('next message'));
});
test('completed answer cleanup preserves active, unsent, uncertain and newer cross-tab input', () => {
  const f = fixture(); const store = new DraftStore(f.storage);
  const question = (id: string, delivery: 'draft' | 'uncertain' | 'acknowledged') => ({ kind: 'question' as const, id, shape: 'shape', answers: {}, globalNote: '', delivery });
  store.save(scope, question('old', 'acknowledged'));
  store.save(scope, question('active', 'acknowledged'));
  store.save(scope, question('unsent', 'draft'));
  store.save(scope, question('uncertain', 'uncertain'));
  store.save(scope, question('other-tab', 'acknowledged'));
  store.save(scope, { kind: 'composer', text: 'Keep my draft', mode: 'steer' });
  const other = new DraftStore(f.storage); other.save(scope, question('other-tab', 'draft'));
  assert.equal(store.clearCompletedQuestions([{ ...scope, id: 'active' }]), 1);
  const reloaded = new DraftStore(f.storage);
  assert.equal(reloaded.read(scope, 'question', 'old'), undefined);
  for (const id of ['active', 'unsent', 'uncertain', 'other-tab']) assert.ok(reloaded.read(scope, 'question', id));
  assert.ok(reloaded.read(scope, 'composer'));
  assert.equal(store.clearCompletedQuestions([]), 1);
  assert.equal(new DraftStore(f.storage).read(scope, 'question', 'active'), undefined);
});

test('recovery errors distinguish capacity, browser quota, permissions and cross-tab conflicts', () => {
  assert.match(draftStorageError(new DraftStorageError('capacity', 'full')), /Recovery storage is full.*100 saved inputs/);
  assert.match(draftStorageError(new DraftStorageError('conflict', 'conflict')), /changed in another tab/);
  assert.match(draftStorageError({ name: 'QuotaExceededError' }), /browser's storage quota is full/);
  assert.match(draftStorageError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' }), /browser's storage quota is full/);
  assert.match(draftStorageError({ name: 'SecurityError' }), /Browser storage is blocked/);
  assert.match(draftStorageError({ name: 'NotAllowedError' }, 'input'), /latest input is not saved.*Browser storage is blocked/);
});

test('cached draft sizes are refreshed when another tab changes or removes a record (a storage event)', () => {
  const f = fixture(); const store = new DraftStore(f.storage); const other = `${DRAFT_PREFIX}external`;
  f.storage.setItem(other, 'small'); store.save(scope, { kind: 'composer', text: 'first', mode: 'steer' });
  f.storage.setItem(other, 'x'.repeat(2 * 1024 * 1024)); store.invalidate();
  assert.throws(() => store.save(scope, { kind: 'composer', text: 'second', mode: 'steer' }), /capacity/);
  f.storage.removeItem(other); store.invalidate(); store.save(scope, { kind: 'composer', text: 'second', mode: 'steer' });
  assert.equal((new DraftStore(f.storage).read(scope, 'composer')!.value as any).text, 'second');
});

test('quota failure retains latest memory input; draft capacity refuses eviction', () => {
  const f = fixture(); const store = new DraftStore(f.storage); store.read(scope, 'composer'); const write = f.storage.setItem; f.storage.setItem = () => { throw Error('Quota'); };
  assert.throws(() => store.save(scope, { kind: 'composer', text: 'latest unsaved text', mode: 'follow_up' })); assert.equal((store.all()[0].value as any).text, 'latest unsaved text'); f.storage.setItem = write;
  for (let index = 0; index < 100; index++) store.save({ machine: 'machine', localId: String(index) }, { kind: 'composer', text: String(index), mode: 'steer' });
  assert.throws(() => store.save(scope, { kind: 'composer', text: 'still recoverable in memory', mode: 'prompt' }), /capacity/); assert.equal(f.data.size, 100); assert.ok(store.all().some(row => (row.value as any).text === 'still recoverable in memory'));
});
