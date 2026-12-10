import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { inspectLaunchDirectory } from '../packages/protocol/src/launch-directory.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { LaunchDirectoryRelay } from '../apps/coordinator/src/launch-directory.ts';
import WebSocket, { WebSocketServer } from 'ws';
import { harness, until } from '../packages/test-fixtures/fakes.ts';

test('directory checks list missing segments and create only after an explicit request', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pi-launch-dir-')); const path = join(root, 'one', 'two');
  try {
    assert.deepEqual(await inspectLaunchDirectory({ cwd: path, create: false }), { status: 'missing', path, ancestor: root, missing: ['one', 'two'] });
    assert.equal((await inspectLaunchDirectory({ cwd: path, create: true })).status, 'exists'); assert.equal((await inspectLaunchDirectory({ cwd: path, create: false })).status, 'exists');
    writeFileSync(join(root, 'file'), 'x'); assert.equal((await inspectLaunchDirectory({ cwd: join(root, 'file', 'x'), create: false })).status, 'not_directory');
    assert.equal((await inspectLaunchDirectory({ cwd: 'relative', create: false })).status, 'denied');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('directory relay binds responses to the exact socket and reports uncertain creation on disconnect', async () => {
  const relay = new LaunchDirectoryRelay(); let sent: { id: string } | undefined; const ws = { readyState: WebSocket.OPEN, bufferedAmount: 0, send: (text: string) => { sent = JSON.parse(text); } } as unknown as WebSocket; const other = { ...ws } as WebSocket;
  const pending = relay.request({ session: 'session', runtime: randomUUID(), localId: 'local', ws }, { cwd: '/work/new', create: true }); assert.throws(() => relay.response('session', other, sent!.id, { status: 'exists' })); relay.disconnect('session', ws); assert.deepEqual(await pending, { status: 'uncertain' }); relay.close();
});

test('a new launcher reconnects without directory capability to an older coordinator', async () => {
  const server = createServer(); const wss = new WebSocketServer({ server }); const offered: boolean[] = []; wss.on('connection', socket => { socket.send(JSON.stringify({ v: 1, type: 'challenge', nonce: 'a'.repeat(64) })); socket.on('message', raw => { const frame = JSON.parse(String(raw)); if (frame.type !== 'hello') return; offered.push(!!frame.launchDirectories); if (frame.launchDirectories) socket.close(1008, 'old schema'); else socket.send(JSON.stringify({ v: 1, type: 'registered', heartbeatMs: 1000 })); }); }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const keys = generateKeyPairSync('ed25519'); const config = { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, machine: randomUUID(), privateKey: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }; let connected = false;
  const client = new AgentClient({ config, runtime: randomUUID(), resumeSessions: true, launchDirectories: inspectLaunchDirectory, summary: () => ({ localId: 's', cwd: '/tmp', state: 'idle', pending: false }), execute: () => 'invoked', status: value => { if (value.startsWith('connected')) connected = true; } });
  try { client.start(); await until(() => connected); // Unsupported capabilities are shed one per 1008 retry; the final accepted hello omits directories.
    assert.ok(offered.length >= 2); assert.equal(offered.at(-1), false); assert.ok(offered.slice(0, -1).every(Boolean)); } finally { client.stop(); for (const socket of wss.clients) socket.terminate(); await new Promise<void>(resolve => wss.close(() => resolve())); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('directory checks route to the selected opted-in remote agent with authentication', async () => {
  const root = mkdtempSync(join(tmpdir(), 'starchoir-dir-')); const h = await harness(500, { launchSessions: true, localLaunchSessions: false }); const config = await h.enroll(); const runtime = randomUUID(); const operations: boolean[] = [];
  const client = new AgentClient({ config, runtime, resumeSessions: true, launchDirectories: async operation => { operations.push(operation.create); return inspectLaunchDirectory(operation); }, summary: () => ({ localId: 's', cwd: root, state: 'idle', pending: false }), execute: () => 'invoked', status: () => {} });
  try {
    client.start(); await until(() => h.app.inventory().sessions.some(row => row.runtime === runtime)); const request = { cwd: join(root, 'a', 'b'), machine: config.machine, create: false }; assert.equal((await h.request('/api/launch-directory', request)).status, 401); await h.login();
    assert.equal((await h.request('/api/launch-directory', request, { Origin: 'https://evil.example' })).status, 403); const missing = await (await h.request('/api/launch-directory', request)).json() as { status: string; missing: string[] }; assert.equal(missing.status, 'missing'); assert.deepEqual(missing.missing, ['a', 'b']);
    const made = await (await h.request('/api/launch-directory', { ...request, create: true })).json() as { status: string }; assert.equal(made.status, 'exists'); assert.deepEqual(operations, [false, true]);
  } finally { client.stop(); await h.close(); rmSync(root, { recursive: true, force: true }); }
});
