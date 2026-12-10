import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { connect, type Socket } from 'node:net';
import { once } from 'node:events';
import WebSocket from 'ws';
import { MigrationRelay, type MigrationEndpoint } from '../apps/coordinator/src/migration.ts';
import { createCoordinator } from '../apps/coordinator/src/server.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';

for (const partial of ['headers', 'body'] as const) {
  test(`shutdown drains partial HTTP ${partial}, live agents and unauthenticated WebSockets`, { timeout: 10_000 }, async () => {
    const h = await harness();
    const agent = new FakeAgent(await h.enroll());
    const ws = new WebSocket(h.origin.replace('http', 'ws') + '/agent');
    ws.on('error', () => {});
    let socket: Socket | undefined;
    let restarted: ReturnType<typeof createCoordinator> | undefined;
    try {
      await once(ws, 'open');
      await until(() => agent.registered);
      socket = connect(Number(new URL(h.origin).port), '127.0.0.1');
      socket.on('error', () => {});
      await once(socket, 'connect');
      const requestStarted = partial === 'body' ? once(h.app.server, 'request') : undefined;
      socket.write(partial === 'headers' ? 'GET / HTTP/1.1\r\nHost: ' : `POST /api/login HTTP/1.1\r\nHost: ${new URL(h.origin).host}\r\nOrigin: ${h.origin}\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{`);
      if (requestStarted) await requestStarted;
      const started = Date.now();
      const closing = h.app.close();
      assert.equal(h.app.close(), closing);
      await closing;
      assert.ok(Date.now() - started < 2500);
      assert.equal(existsSync(join(h.dir, 'server.lock')), false);
      await until(() => agent.closed && ws.readyState === WebSocket.CLOSED);
      restarted = createCoordinator({ dir: h.dir, origin: h.origin, port: Number(new URL(h.origin).port) });
      await restarted.listen();
      assert.equal((await h.request('/api/inventory')).status, 401);
    } finally {
      socket?.destroy(); ws.terminate(); agent.close();
      await h.app.close();
      if (restarted) await restarted.close();
      rmSync(h.dir, { recursive: true, force: true });
    }
  });
}

test('migration shutdown settles pending requests and rejects cleanup requests without a new wait', async () => {
  const relay = new MigrationRelay();
  const sent: string[] = [];
  const endpoint = { session: 'source', runtime: 'runtime', localId: 'local', machine: 'machine', ws: { bufferedAmount: 0, send: (data: string) => sent.push(data) } } as unknown as MigrationEndpoint;
  const pending = relay.request(endpoint, { kind: 'check', transfer: 'transfer' });
  relay.close();
  assert.deepEqual(await pending, { error: 'uncertain' });
  assert.deepEqual(await relay.request(endpoint, { kind: 'release', transfer: 'transfer' }), { error: 'unavailable' });
  assert.equal(sent.length, 1);
  relay.close();
});
