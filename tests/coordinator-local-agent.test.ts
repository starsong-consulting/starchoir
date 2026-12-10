import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import WebSocket from 'ws';
import { createCoordinator } from '../apps/coordinator/src/server.ts';
import { signaturePayload } from '../packages/protocol/src/index.ts';
import { FakeAgent, temp, until } from '../packages/test-fixtures/fakes.ts';

const publicOrigin = 'https://coordinator.example.ts.net';
test('local agent origin rejects aliases, non-loopback, non-bare HTTP and mismatched ports before opening state', () => {
  const dir = temp();
  try {
    for (const localAgentOrigin of ['', 'http://localhost:8787', 'http://127.1:8787', 'http://2130706433:8787', 'http://[::1]:8787', 'http://127.0.0.2:8787', 'http://192.168.1.2:8787', 'http://example.com:8787', 'https://127.0.0.1:8787', 'http://user@127.0.0.1:8787', 'http://127.0.0.1:8787/agent', 'http://127.0.0.1:8787/?x=1', 'http://127.0.0.1:8787/#', 'http://127.0.0.1:8788', 'http://127.0.0.1:99999']) {
      assert.throws(() => createCoordinator({ dir, origin: publicOrigin, localAgentOrigin, port: 8787 }), localAgentOrigin);
      assert.equal(existsSync(join(dir, 'server.lock')), false);
    }
    assert.throws(() => createCoordinator({ dir, origin: publicOrigin, localAgentOrigin: 'http://127.0.0.1:8787', port: 0 }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

for (const enabled of [false, true]) test(`local agent origin ${enabled ? 'enabled with isolated browser policy and authenticated control' : 'disabled by default'}`, async () => {
  const reservation = createServer();
  await new Promise<void>(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = (reservation.address() as { port: number }).port;
  await new Promise<void>(resolve => reservation.close(() => resolve()));
  const localOrigin = `http://127.0.0.1:${port}`;
  const dir = temp();
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Fixture</title>');
  const app = createCoordinator({ dir, origin: publicOrigin, port, localAgentOrigin: enabled ? localOrigin : undefined, webDir: dir, heartbeatMs: 500 });
  const sockets: WebSocket[] = []; const agents: FakeAgent[] = [];
  async function request(path: string, data?: unknown, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; body: any; cookie?: string }>((resolve, reject) => {
      const req = httpRequest(localOrigin + path, { method: data === undefined ? 'GET' : 'POST', headers: { ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers } }, res => {
        let text = ''; res.setEncoding('utf8'); res.on('data', chunk => { text += chunk; });
        res.on('end', () => resolve({ status: res.statusCode!, body: res.headers['content-type'] === 'application/json' ? JSON.parse(text) : text, cookie: res.headers['set-cookie']?.[0] }));
      });
      req.on('error', reject); req.end(data === undefined ? undefined : JSON.stringify(data));
    });
  }
  async function deniedSocket(headers: Record<string, string>, path = '/agent') {
    const ws = new WebSocket(localOrigin.replace('http', 'ws') + path, { headers }); sockets.push(ws);
    const status = await new Promise<number>((resolve, reject) => {
      ws.on('unexpected-response', (_req, res) => { res.resume(); resolve(res.statusCode!); });
      ws.on('open', () => reject(new Error('Unexpected websocket acceptance'))); ws.on('error', () => {});
    });
    assert.equal(status, 403);
  }
  try {
    assert.equal(await app.listen(), port);
    const keys = generateKeyPairSync('ed25519');
    const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const tokenFile = join(dir, 'enrollment'); app.store.enrollmentToken(tokenFile);
    const enrollment = { token: readFileSync(tokenFile, 'utf8').trim(), label: 'Fixture machine', publicKey };
    const publicHeaders = { Host: new URL(publicOrigin).host, Origin: publicOrigin };
    // Simulate a Host-preserving HTTPS proxy at its loopback backend; no TLS claim.
    const login = await request('/api/login', { token: readFileSync(join(dir, 'admin-token'), 'utf8').trim() }, publicHeaders);
    assert.equal(login.status, 200);
    for (const flag of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/']) assert.ok(login.cookie?.includes(flag));
    const browserHeaders = { ...publicHeaders, Cookie: login.cookie!.split(';')[0] };
    assert.equal((await request('/api/inventory', undefined, browserHeaders)).status, 200);
    assert.equal((await request('/', undefined, { Host: publicHeaders.Host })).status, 200);
    assert.equal((await request('/api/control', {}, { ...browserHeaders, Origin: localOrigin })).status, 403);
    for (const path of ['/', '/assets/example.js', '/api/inventory', '/api/enroll']) assert.equal((await request(path, undefined, { Cookie: browserHeaders.Cookie })).status, 403);
    for (const path of ['/api/login', '/api/logout', '/api/control']) assert.equal((await request(path, {}, { Origin: publicOrigin, Cookie: browserHeaders.Cookie })).status, 403);
    for (const Origin of [publicOrigin, localOrigin, '']) {
      assert.equal((await request('/api/enroll', enrollment, { Origin })).status, 403);
      assert.equal((await request('/api/enroll', enrollment, { Host: publicHeaders.Host, Origin })).status, 403);
      await deniedSocket({ Origin }); await deniedSocket({ Host: publicHeaders.Host, Origin });
    }
    await deniedSocket({}, '/api/inventory');
    assert.equal((await request('/api/enroll', enrollment, { Host: 'localhost:' + port })).status, 403);
    const enrolled = await request('/api/enroll', enrollment);
    assert.equal(enrolled.status, enabled ? 201 : 403);
    if (!enabled) await deniedSocket({});
    // Public agent enrollment remains usable even when the local exception is disabled.
    const publicEnrollment = enabled ? enrolled : await request('/api/enroll', enrollment, { Host: publicHeaders.Host });
    assert.equal(publicEnrollment.status, 201);
    assert.equal((await request('/api/enroll', enrollment, { Host: publicHeaders.Host })).status, 400);
    if (enabled) {
      assert.equal((await request('/api/enroll', enrollment)).status, 400);
      const config = { machine: enrolled.body.machine, privateKey: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), url: localOrigin };
      const bad = new FakeAgent(config, randomUUID(), { badSignature: true }); agents.push(bad);
      await until(() => bad.closed); assert.equal(bad.registered, false);
      const local = new FakeAgent(config); agents.push(local); await until(() => local.registered);
      const session = app.inventory().sessions.find(s => s.runtime === local.runtime)!;
      const command = { id: randomUUID(), session: session.id, requestedAt: Date.now(), control: { kind: 'prompt', text: 'fixture message' } };
      assert.equal((await request('/api/control', command, browserHeaders)).status, 202);
      await until(() => local.commands.length === 1); local.result(local.commands[0]);
      await until(() => app.inventory().commands[0]?.status === 'invoked');
    }
    const ws = new WebSocket(localOrigin.replace('http', 'ws') + '/agent', { headers: { Host: publicHeaders.Host } }); sockets.push(ws);
    const runtime = randomUUID();
    await new Promise<void>((resolve, reject) => {
      ws.on('error', reject); ws.on('message', raw => {
        const frame = JSON.parse(raw.toString());
        if (frame.type === 'challenge') ws.send(JSON.stringify({ v: 1, type: 'hello', machine: publicEnrollment.body.machine, runtime, signature: sign(null, Buffer.from(signaturePayload(frame.nonce, publicEnrollment.body.machine, runtime)), keys.privateKey).toString('base64'), piVersion: '0.85.1', summary: { localId: 'public-session', cwd: '/fixture', state: 'idle', pending: false } }));
        if (frame.type === 'registered') resolve();
      });
    });
    assert.ok(app.inventory().sessions.some(s => s.runtime === runtime && s.controllable));
  } finally { agents.forEach(a => a.close()); sockets.forEach(ws => { ws.on('error', () => {}); ws.terminate(); }); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
