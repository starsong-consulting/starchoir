import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_MEDIA_FRAME } from '../packages/protocol/src/index.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';

function clientWith(ws: unknown) {
  const client = new AgentClient({ config: {}, runtime: 'runtime', summary: () => ({}) as never, execute: () => 'ok', status: () => {} } as never);
  (client as unknown as { ws: unknown }).ws = ws;
  return client as unknown as { send: (frame: unknown) => void; sendFile: (payload: string) => void; outbox: string[] };
}
function socket(bufferedAmount: number) {
  const sockets = { sent: [] as string[], terminated: false, readyState: 1, bufferedAmount, send(payload: string, callback?: (error?: Error) => void) { sockets.sent.push(payload); callback?.(); }, terminate() { sockets.terminated = true; } };
  return sockets;
}
const until = async (test: () => boolean) => { const started = Date.now(); while (!test()) { if (Date.now() - started > 2000) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 5)); } };

test('a full file-response buffer queues control frames instead of terminating the session', async () => {
  const ws = socket(MAX_MEDIA_FRAME * 2 + 1); const client = clientWith(ws);
  client.send({ v: 1, type: 'heartbeat', summary: {} });
  assert.deepEqual(ws.sent, []); assert.equal(ws.terminated, false); assert.equal(client.outbox.length, 1);
  ws.bufferedAmount = 0; await until(() => ws.sent.length === 1);
  assert.equal(ws.sent.length, 1); assert.equal(ws.terminated, false); assert.equal(client.outbox.length, 0);
});

test('a large file response waits for the socket to drain without disconnecting', async () => {
  const ws = socket(MAX_MEDIA_FRAME * 3); const client = clientWith(ws);
  client.sendFile(JSON.stringify({ v: 1, type: 'file_response', id: 'id', result: { data: 'x'.repeat(MAX_MEDIA_FRAME) } }));
  assert.deepEqual(ws.sent, []); assert.equal(ws.terminated, false);
  ws.bufferedAmount = 0; await until(() => ws.sent.length === 1);
  assert.equal(JSON.parse(ws.sent[0]).type, 'file_response'); assert.equal(ws.terminated, false);
});

test('only an unbounded control backlog is fatal', () => {
  const ws = socket(MAX_MEDIA_FRAME * 2 + 1); const client = clientWith(ws); const frame = { v: 1, type: 'heartbeat', summary: { text: 'x'.repeat(32_000) } };
  for (let index = 0; index < 700; index++) client.send(frame);
  assert.equal(ws.terminated, true);
});
