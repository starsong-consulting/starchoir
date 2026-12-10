import test from 'node:test';
import assert from 'node:assert/strict';
import type WebSocket from 'ws';
import { ToolSearchRelay } from '../apps/coordinator/src/tool-search.ts';
import { setTimeout as sleep } from 'node:timers/promises';
const row = 'a'.repeat(64);
function socket() { const frames: any[] = []; const ws = { bufferedAmount: 0, send: (data: string, callback: (error?: Error) => void) => { frames.push(JSON.parse(data)); callback(); } } as unknown as WebSocket; return { ws, frames }; }

test('identical live tool searches share transport without sharing cancellation', async () => {
  const relay = new ToolSearchRelay(); const { ws, frames } = socket(); const first = new AbortController(); const second = new AbortController();
  const a = relay.request('s', ws, [row], ['needle'], ['needle'], first.signal); const b = relay.request('s', ws, [row], ['needle'], ['needle'], second.signal);
  assert.equal(frames.length, 1); first.abort(); assert.equal(await a, undefined);
  const match = { rowId: row, excerpt: 'needle' }; relay.response('s', ws, frames[0].id, match); assert.deepEqual(await b, { match, partial: false });
});

test('different overlapping queries are independent and responses stay socket/session/row scoped', async () => {
  const relay = new ToolSearchRelay(); const { ws, frames } = socket();
  try {
    const a = relay.request('s', ws, [row], ['one'], ['one']); const b = relay.request('s', ws, [row], ['two'], ['two']); assert.equal(frames.length, 2);
    assert.throws(() => relay.response('other', ws, frames[0].id, null), /scope/); assert.throws(() => relay.response('s', socket().ws, frames[0].id, null), /scope/); assert.throws(() => relay.response('s', ws, frames[0].id, { rowId: 'b'.repeat(64), excerpt: 'no' }), /scope/);
    relay.response('s', ws, frames[1].id, null, true); relay.response('s', ws, frames[0].id, null); assert.deepEqual(await a, { match: null, partial: false }); assert.deepEqual(await b, { match: null, partial: true });
  } finally { relay.disconnect('s'); }
});

test('cancelling all subscribers releases bounded slots and ignores late replies', async () => {
  const relay = new ToolSearchRelay(); const { ws, frames } = socket(); const controllers = Array.from({ length: 4 }, () => new AbortController());
  const reads = controllers.map((controller, index) => relay.request('s', ws, [row], [String(index)], [String(index)], controller.signal));
  assert.equal(await relay.request('s', ws, [row], ['overflow'], ['overflow']), undefined);
  controllers.forEach(controller => controller.abort()); assert.deepEqual(await Promise.all(reads), [undefined, undefined, undefined, undefined]);
  const next = relay.request('s', ws, [row], ['next'], ['next']); assert.equal(frames.length, 5); relay.response('s', ws, frames[0].id, null); relay.disconnect('s'); assert.equal(await next, undefined);
  assert.deepEqual(await relay.request('s', ws, [], [], ['empty']), { match: null, partial: false });
  assert.equal(await relay.request('s', ws, [row], ['cancelled'], ['cancelled'], controllers[0].signal), undefined); assert.equal(frames.length, 5);
});

test('tool searches tolerate responses beyond the old 1.5 second deadline', async () => {
  const relay = new ToolSearchRelay(); const { ws, frames } = socket();
  try { const read = relay.request('s', ws, [row], ['slow'], ['slow']); await sleep(1600); relay.response('s', ws, frames[0].id, null); assert.deepEqual(await read, { match: null, partial: false }); }
  finally { relay.disconnect('s'); }
});

test('timeouts, backpressure and transport errors settle bounded reads', async () => {
  const relay = new ToolSearchRelay(10); const { ws } = socket(); assert.equal(await relay.request('s', ws, [row], ['timeout'], ['timeout']), undefined);
  Object.defineProperty(ws, 'bufferedAmount', { value: 64 * 1024 + 1 }); assert.equal(await relay.request('s', ws, [row], ['busy'], ['busy']), undefined);
  const broken = { bufferedAmount: 0, send: () => { throw new Error('closed'); } } as unknown as WebSocket; assert.equal(await relay.request('s', broken, [row], ['broken'], ['broken']), undefined);
});
