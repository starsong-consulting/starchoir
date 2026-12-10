import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type WebSocket from 'ws';
import { HistoryRelay } from '../apps/coordinator/src/history.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';

test('history relay scopes responses, rejects overlapping requests and releases pending work on disconnect', async () => {
  const relay = new HistoryRelay(); const sent: { id: string }[] = []; const socket = { bufferedAmount: 0, send: (frame: string, callback: (error?: Error) => void) => { sent.push(JSON.parse(frame)); callback(); } } as unknown as WebSocket;
  const request = relay.request('session-a', socket, null); assert.equal(await relay.request('session-a', socket, null), null);
  assert.throws(() => relay.response('session-b', sent[0].id, null), /scope/);
  const page = { cursor: null, hasMore: false, rows: [] }; relay.response('session-a', sent[0].id, page); assert.deepEqual(await request, page);
  const pending = Array.from({ length: 8 }, (_, index) => relay.request(`s${index}`, socket, null)); assert.equal(await relay.request('overflow', socket, null), null); for (let index = 0; index < 8; index++) relay.disconnect(`s${index}`); assert.deepEqual(await Promise.all(pending), Array(8).fill(null));
});
test('history capability cannot bypass disabled content sharing', async () => {
  const h = await harness(); const config = await h.enroll(); let calls = 0;
  const client = new AgentClient({ config, runtime: randomUUID(), content: false, history: () => { calls++; return { cursor: null, hasMore: false, rows: [] }; }, summary: () => ({ localId: 's', cwd: '/work', state: 'idle', pending: false }), execute: () => 'invoked', status: () => {} });
  try { client.start(); await until(() => h.app.inventory().sessions.length === 1); await h.login(); const session = h.app.inventory().sessions[0].id; assert.equal((await h.request('/api/history', { session, before: null })).status, 403); assert.equal(calls, 0); } finally { client.stop(); await h.close(); }
});
