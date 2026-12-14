import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { prepareVoice } from '../packages/pi-extension/src/voice.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import { readPrivate } from '../packages/protocol/src/local.ts';

test('Voice pairs only after dashboard approval and proof of key possession, then uses ordinary agent authentication', async () => {
  const h = await harness();
  const dir = join(h.dir, 'agent');
  const pairing = prepareVoice(h.origin, h.origin, 'My laptop');
  let agent: FakeAgent | undefined;
  try {
    assert.equal(await pairing.claim(dir), false);
    const approve = (change = {}) => h.request('/api/voice/approve', { ...pairing.request, ...change });
    assert.equal((await approve()).status, 401);
    await h.login();
    assert.equal((await approve({ dashboard: 'https://other.example' })).status, 403);
    assert.equal((await approve({ agent: 'https://other.example' })).status, 403);
    assert.equal((await approve({ expires: Date.now() - 1 })).status, 410);
    assert.equal((await approve()).status, 200);
    const forged = { request: pairing.request, signature: 'a'.repeat(86) };
    assert.equal((await fetch(h.origin + '/api/voice/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(forged) })).status, 403);
    assert.equal(h.app.store.count('machines'), 0);
    assert.equal(await pairing.claim(dir), true);
    assert.equal(await pairing.claim(dir), false);
    const config = JSON.parse(readPrivate(join(dir, 'machine.json')));
    const devices = await (await h.request('/api/voice')).json();
    assert.deepEqual(devices, { agent: h.origin, machines: [{ id: config.machine, label: 'My laptop' }] });
    agent = new FakeAgent(config); await until(() => !!agent?.registered);
    const ordinary = await h.enroll();
    assert.equal((await h.request('/api/voice/revoke', { id: ordinary.machine })).status, 404);
    assert.equal((await h.request('/api/voice/revoke', { id: config.machine })).status, 200);
    await until(() => !!agent?.closed);
    await approve(); await assert.rejects(pairing.claim(dir), /rejected/);
    assert.equal(h.app.store.count('machines'), 2);
  } finally { agent?.close(); await h.close(); }
});

test('the bundled Voice launcher connects with the paired identity and disconnects on stop', async () => {
  const h = await harness(1000, { launchSessions: true, localLaunchSessions: false });
  const dir = join(h.dir, 'voice');
  try {
    await h.login();
    const pair = prepareVoice(h.origin, h.origin, 'My laptop');
    assert.equal((await h.request('/api/voice/approve', pair.request)).status, 200);
    assert.ok(await pair.claim(dir));
    const cli = spawn(process.execPath, ['packages/pi-extension/dist/voice.js', 'start'], {
      env: { ...process.env, STARCHOIR_AGENT_DIR: dir, STARCHOIR_LAUNCH_SESSIONS: 'on', HOME: h.dir }, stdio: 'ignore',
    });
    const stopped = once(cli, 'exit');
    try {
      await until(() => h.app.inventory().launchTargets.some(target => target.label === 'My laptop'), 10_000);
      assert.equal(h.app.inventory().sessions.length, 0);
    } finally { cli.kill('SIGTERM'); await stopped; }
    await until(() => !h.app.inventory().launchTargets.length);
  } finally { await h.close(); }
});

test('dedicated Voice host accepts pairing and signed agents, never dashboard or legacy enrollment traffic', async () => {
  const voiceOrigin = 'https://voice.example';
  const h = await harness(500, { voiceOrigin });
  const headers = { Host: new URL(voiceOrigin).host };
  const proxy = (path: string, body?: string, origin?: string) => new Promise<Response>((resolve, reject) => {
    const req = request(h.origin + path, { method: body ? 'POST' : 'GET', headers: { ...headers, 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) } }, res => {
      let text = ''; res.setEncoding('utf8'); res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve(new Response(text, { status: res.statusCode })));
    });
    req.on('error', reject); req.end(body);
  });
  let agent: FakeAgent | undefined;
  try {
    for (const path of ['/', '/api/inventory', '/api/voice']) assert.equal((await proxy(path)).status, 403);
    for (const path of ['/api/login', '/api/enroll', '/api/voice/approve', '/api/voice/revoke']) assert.equal((await proxy(path, '{}')).status, 403);
    assert.equal((await proxy('/api/voice/claim', '{}', voiceOrigin)).status, 403);
    await h.login();
    const pair = prepareVoice(h.origin, voiceOrigin, 'Local');
    assert.equal((await h.request('/api/voice/approve', pair.request)).status, 200);
    const dir = join(h.dir, 'local');
    const post = async (input: unknown, init?: RequestInit) => { assert.equal(String(input), voiceOrigin + '/api/voice/claim'); return proxy('/api/voice/claim', String(init?.body)); };
    assert.ok(await pair.claim(dir, post as typeof fetch));
    const config = JSON.parse(readPrivate(join(dir, 'machine.json'))); assert.equal(config.url, voiceOrigin);
    agent = new FakeAgent({ ...config, url: h.origin }, undefined, { headers }); await until(() => !!agent?.registered);
  } finally { agent?.close(); await h.close(); }
});
