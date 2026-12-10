import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseSetting, loadSettings, nextSetting, reconcileSettings, settingRetryDelay, SETTING_COALESCE_MS, type PendingSettings, type SettingsTarget } from '../apps/web/src/settings.ts';
const target: SettingsTarget = { id: 'old', machine: 'm', localId: 's', controllable: true, advancedControls: true, thinkingControls: true, summary: { state: 'idle', pending: false, model: 'fake/old', thinking: 'low' } };
const choose = (queue: PendingSettings[], kind: 'model' | 'thinking', value: string) => chooseSetting(queue, target, kind, value, value);

test('settings use latest choices, wait through work/native queues, and select a unique runtime safely', () => {
  let queue = choose([], 'model', 'fake/first'); queue = choose(queue, 'model', 'fake/latest'); queue = choose(queue, 'thinking', 'high');
  assert.equal(queue.length, 1);
  assert.equal(nextSetting(queue, [{ ...target, summary: { ...target.summary, state: 'waiting_for_user' } }], 1), undefined);
  assert.equal(nextSetting(queue, [{ ...target, summary: { ...target.summary, pending: true } }], 1), undefined);
  const replacement = { ...target, id: 'new' };
  assert.equal(nextSetting(queue, [replacement], 1)!.target.id, 'new');
  assert.equal(nextSetting(queue, [replacement, { ...replacement, id: 'other' }], 1), undefined);
  assert.deepEqual(nextSetting(queue, [target], 1)!.control, { kind: 'model', provider: 'fake', modelId: 'latest' });
});

test('thinking dispatches during work only with advertised support, while legacy model adapters wait', () => {
  const queue = choose([], 'thinking', 'high');
  for (const state of ['working', 'waiting_for_user', 'compacting', 'idle'] as const) {
    const busy = { ...target, thinkingWhileBusy: true, summary: { ...target.summary, state, pending: true } };
    assert.deepEqual(nextSetting(queue, [busy], 1)?.control, { kind: 'thinking', level: 'high' });
    assert.equal(nextSetting(queue, [{ ...busy, thinkingWhileBusy: false }], 1), undefined);
    const model = choose(queue, 'model', 'fake/new');
    assert.equal(nextSetting(model, [busy], 1), undefined);
    assert.deepEqual(nextSetting(model, [{ ...busy, modelWhileBusy: true }], 1)?.control, { kind: 'model', provider: 'fake', modelId: 'new' });
  }
});

test('thinking waits for confirmed model selection; stale completions never erase later edits', () => {
  let queue = choose([], 'model', 'fake/new'); queue = choose(queue, 'thinking', 'high');
  queue[0].flight = { id: 'command', kind: 'model', choice: queue[0].model!, afterInventory: 1, started: 1 };
  let next = reconcileSettings(queue, [target], [{ id: 'command', status: 'invoked' }], 2, 2);
  assert.ok(next[0].flight); assert.equal(nextSetting(next, [target], 2), undefined);
  const changed = { ...target, summary: { ...target.summary, model: 'fake/new' } };
  next = reconcileSettings(queue, [changed], [{ id: 'command', status: 'invoked' }], 2, 2);
  assert.equal(next[0].model, undefined); assert.equal(nextSetting(next, [changed], 2), undefined);
  assert.deepEqual(nextSetting(next, [changed], 3)!.control, { kind: 'thinking', level: 'high' });
  queue = choose(queue, 'model', 'fake/latest');
  next = reconcileSettings(queue, [changed], [{ id: 'command', status: 'invoked' }], 2, 2);
  assert.equal(next[0].model!.value, 'fake/latest');
});

test('busy rejections retry after newer inventory; unclear outcomes keep retrying with backoff until confirmed', () => {
  const queue = choose([], 'thinking', 'high');
  queue[0].flight = { id: 'c', kind: 'thinking', choice: queue[0].thinking!, afterInventory: 1, started: 1 };
  const retry = reconcileSettings(queue, [target], [{ id: 'c', status: 'rejected_busy' }], 2, 2);
  assert.equal(nextSetting(retry, [target], 2), undefined); assert.ok(nextSetting(retry, [target], 3));
  let row = queue;
  for (let attempt = 0; attempt < 8; attempt++) {
    const now = 1000 * (attempt + 1) ** 3;
    row = reconcileSettings([{ ...row[0], flight: { ...queue[0].flight!, started: now } }], [target], [{ id: 'c', status: 'uncertain' }], attempt + 2, now);
    assert.equal(row[0].retryAt, now + settingRetryDelay(attempt));
    assert.equal(nextSetting(row, [target], attempt + 3, row[0].retryAt! - 1), undefined);
    assert.deepEqual(nextSetting(row, [target], attempt + 3, row[0].retryAt!)?.control, { kind: 'thinking', level: 'high' });
  }
  assert.equal(settingRetryDelay(7), 60_000);
  const edited = choose(row, 'thinking', 'low'); assert.equal(edited[0].retryAt, undefined); assert.ok(nextSetting(edited, [target], 20, 0));
  const confirmed = reconcileSettings([{ ...row[0], flight: { ...queue[0].flight!, started: 1 } }], [{ ...target, summary: { ...target.summary, thinking: 'high' } }], [{ id: 'c', status: 'invoked' }], 20, 20);
  assert.deepEqual(confirmed, []);
});

test('every pending setting is restored after a reload, without its in-flight state', () => {
  const rows = Array.from({ length: 40 }, (_, index) => ({ session: `s${index}`, machine: 'm', localId: `l${index}`, thinking: { value: 'high', version: 'v' }, retryAt: 5, flight: { id: 'c' } }));
  const restored = loadSettings({ getItem: () => JSON.stringify(rows) });
  assert.equal(restored.length, 40); assert.equal(restored[39].retryAt, undefined); assert.equal(restored[39].flight, undefined);
});

test('a model queued while thinking is in flight preserves the desired level for the new model', () => {
  let queue = choose([], 'thinking', 'high');
  queue[0].flight = { id: 'c', kind: 'thinking', choice: queue[0].thinking!, afterInventory: 1, started: 1 };
  queue = choose(queue, 'model', 'fake/new');
  const current = { ...target, summary: { ...target.summary, thinking: 'high' as const } };
  const next = reconcileSettings(queue, [current], [{ id: 'c', status: 'invoked' }], 2, 2);
  assert.equal(next[0].thinking!.value, 'high');
  assert.equal(nextSetting(next, [current], 3)!.kind, 'model');
});

test('single setting waits up to the coalesce window, but pairing model and thinking or flushing dispatches immediately', () => {
  const first = chooseSetting([], target, 'thinking', 'high', 'v1', 1000 + SETTING_COALESCE_MS);
  assert.equal(nextSetting(first, [target], 1, 1500), undefined);
  assert.equal(nextSetting(first, [target], 1, 1500, () => true)?.kind, 'thinking');
  assert.equal(nextSetting(first, [target], 1, 3000)?.kind, 'thinking');
  const paired = chooseSetting(first, target, 'model', 'fake/new', 'v2', 1500 + SETTING_COALESCE_MS);
  assert.equal(paired[0].coalesceUntil, undefined);
  assert.equal(nextSetting(paired, [target], 1, 1500)?.kind, 'model');
});
