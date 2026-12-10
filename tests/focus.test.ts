import assert from 'node:assert/strict';
import test from 'node:test';
import { makeFocus } from '../packages/protocol/src/focus.ts';

test('builds an entry and drops blank deferred items', () => {
  assert.deepEqual(makeFocus({ state: 'next', item: ' ship it ', later: ['a', ' ', 3] }, 7), { state: 'next', item: 'ship it', later: ['a'], at: 7 });
  assert.deepEqual(makeFocus({ state: 'idle', item: '' }, 7), { state: 'idle', at: 7 });
});

test('rejects entries without an item, unknown states and control characters; keeps every deferred item', () => {
  assert.throws(() => makeFocus({ state: 'next' }), /Describe the item/);
  assert.throws(() => makeFocus({ state: 'later', item: 'x' }), /state/);
  assert.throws(() => makeFocus({ state: 'next', item: 'a\nb' }), /item/);
  assert.equal(makeFocus({ state: 'next', item: 'x', later: Array.from({ length: 40 }, (_, i) => `n${i}`) }).later?.length, 40);
});
