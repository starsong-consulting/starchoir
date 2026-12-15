import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes, createECDH, randomUUID } from 'node:crypto';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FakeAgent, harness, temp, until } from '../packages/test-fixtures/fakes.ts';
import { sessionKey } from '../packages/protocol/src/index.ts';

test('session mail binds the enrolled socket to its own conversation; only the dashboard can grant', async () => {
  const dir = temp(), keyFile = join(dir, 'key');
  writeFileSync(keyFile, randomBytes(32).toString('hex'), { mode: 0o600 });
  const calls: { path: string; session: { machine: string; localId: string; runtime: string }; operation: { action: string } }[] = [];
  const mock = createServer(async (req, res) => {
    if (req.method === 'GET') return res.end(JSON.stringify({ pending: [], activity: [] }));
    let body = ''; for await (const chunk of req) body += chunk;
    calls.push({ path: req.url, ...JSON.parse(body) });
    res.end(JSON.stringify(req.url?.endsWith('/session-config') ? { accounts: [], grants: [], disabled: false } : { status: 'approval_pending', request_id: 7 }));
  });
  await new Promise<void>(resolve => mock.listen(0, '127.0.0.1', resolve));
  const port = (mock.address() as { port: number }).port;
  const h = await harness(500, { agentMail: { keyFile, port } });
  const machine = await h.enroll();
  const agent = new FakeAgent(machine, randomUUID(), { headers: { 'x-starchoir-mail': '1' } });
  const frames: any[] = [];
  agent.ws.on('message', data => frames.push(JSON.parse(data.toString())));
  try {
    await until(() => frames.some(x => x.type === 'mail_ready'));
    const id = randomUUID(), session = sessionKey(machine.machine, agent.runtime, agent.summary.localId);
    const scope = { account: 'work', recipient: 'orders@example.org' };
    agent.send({ v: 1, type: 'mail_request', id, operation: { action: 'request', reason: 'Order updates', ...scope } });
    await until(() => frames.some(x => x.id === id));
    assert.deepEqual(frames.find(x => x.id === id).result, { status: 'approval_pending', request_id: 7 });
    assert.equal(calls[0].path, '/operator/starchoir/session');
    assert.equal(calls[0].session.machine, machine.machine);
    assert.equal(calls[0].session.localId, agent.summary.localId);
    assert.equal(calls[0].session.runtime, agent.runtime);
    const path = '/api/agent-mail/session', operation = { action: 'grant', duration: 'forever', ...scope };
    assert.equal((await h.request(path, { session, operation })).status, 401);
    await h.login();
    assert.equal((await h.request(path, { session, operation }, { Origin: 'https://other.example' })).status, 403);
    assert.equal((await h.request(path, { session, operation })).status, 200);
    assert.equal(calls[1].path, '/operator/starchoir/session-config');
    assert.deepEqual(calls[1].session, calls[0].session);
    agent.send({ v: 1, type: 'mail_request', id: randomUUID(), operation });
    const barrier = randomUUID();
    agent.send({ v: 1, type: 'mail_request', id: barrier, operation: { action: 'list' } });
    await until(() => frames.some(x => x.id === barrier));
    assert.deepEqual(calls.map(c => c.operation.action), ['request', 'grant', 'list']);
  } finally { agent.close(); await h.close(); mock.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('only a logged-in reviewer can dispatch one decision, bound to the exact preview and browser', async () => {
  const dir = temp(), keyFile = join(dir, 'key'), key = randomBytes(32).toString('hex');
  writeFileSync(keyFile, key, { mode: 0o600 });
  const row = { kind: 'held', id: 21, created_at: '2026-01-01', agent: 'fixture', account: 'mailbox' };
  const revision = randomBytes(32).toString('hex'), deliveries: unknown[] = [], sent: string[] = [];
  const held = { ...row, revision, sender: 'a@example.org', to: ['b@example.org'], cc: [], bcc: [], envelope: ['b@example.org'],
    subject: 'Print proof', text: 'private', html: null, attachments: [{ index: 0, filename: null, content_type: 'image/png', size: 12 }] };
  let detail: { kind: string; [field: string]: unknown } = held, pending = false;
  const mock = createServer(async (req, res) => {
    assert.equal(req.headers['x-starchoir-operator'], key);
    res.setHeader('content-type', 'application/json');
    if (req.url === '/operator/starchoir' || req.url === '/operator/starchoir?review=1') return res.end(JSON.stringify({ pending: pending ? [{ ...row, subject: 'Print proof', text: 'private' }] : [], activity: [] }));
    if (req.method === 'GET') return res.end(JSON.stringify(detail));
    assert.equal(req.url, '/operator/starchoir/held/21');
    let body = ''; for await (const chunk of req) body += chunk;
    deliveries.push(JSON.parse(body)); pending = false; res.end(JSON.stringify({ status: 'sent' }));
  });
  await new Promise<void>(resolve => mock.listen(0, '127.0.0.1', resolve));
  const port = (mock.address() as { port: number }).port;
  const h = await harness(500, { agentMail: { keyFile, port }, pushSender: async (_, data) => {
    sent.push(String(data)); return { statusCode: 201, body: '', headers: {} };
  } });
  try {
    const path = '/api/agent-mail', target = { kind: 'held', id: 21 };
    assert.equal((await h.request(path)).status, 401);
    await h.login(); const cookie = h.cookie;
    assert.equal((await h.request(path)).status, 200);
    const dh = createECDH('prime256v1'); dh.generateKeys();
    const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/fixture', keys: { auth: randomBytes(16).toString('base64url'), p256dh: dh.getPublicKey().toString('base64url') } };
    assert.equal((await h.request('/api/push/subscribe', { subscription: { ...subscription, endpoint: subscription.endpoint + '-opt-out' }, privacy: 'preview' })).status, 200);
    assert.equal((await h.request('/api/push/subscribe', { subscription, privacy: 'preview', mail: true })).status, 200);
    pending = true;
    await until(() => sent.length === 1, 9000);
    assert.equal(JSON.parse(sent[0]).url, '/?mail=held-21');
    assert.doesNotMatch(sent[0], /mailbox|private|fixture|Print proof/);
    assert.doesNotMatch(await (await h.request(path)).text(), /Print proof|private/);
    const queue = await (await h.request(path + '/queue')).text();
    assert.match(queue, /Print proof/); assert.doesNotMatch(queue, /private/);
    assert.equal((await h.request(path + '/preview', target, { Origin: 'https://evil.example' })).status, 403);
    for (detail of [{ ...held, envelope: undefined }, { ...held, attachments: null }, { ...held, attachments: [{ size: '12' }] },
      { kind: 'access', id: 21, revision, agent: 'fixture' }, { kind: 'agent', id: 21, revision, agent: {} }]) {
      const response = await h.request(path + '/preview', { kind: detail.kind, id: 21 });
      assert.equal(response.status, 503); assert.deepEqual(await response.json(), {});
    }
    for (const kind of ['access', 'agent']) {
      detail = { kind, id: 21, revision, agent: 'fixture', ...(kind === 'access' ? { account: 'mailbox' } : {}) };
      assert.equal((await h.request(path + '/preview', { kind, id: 21 })).status, 200);
    }
    detail = { ...held, digest: 'bridge-only' };
    const preview = await (await h.request(path + '/preview', target)).json() as { ticket: string; text: string };
    assert.equal(preview.text, 'private'); assert.ok(!JSON.stringify(preview).includes(key));
    assert.ok(!('digest' in preview) && !('revision' in preview));
    const data = { ticket: preview.ticket, choice: 'send' };
    await h.login();
    assert.equal((await h.request(path + '/decide', data)).status, 409);
    assert.equal((await h.request(path + '/decide', data, { Cookie: cookie, Origin: 'https://evil.example' })).status, 403);
    const results = await Promise.all([1, 2].map(() => h.request(path + '/decide', data, { Cookie: cookie })));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    assert.deepEqual(deliveries, [{ revision, choice: 'send' }]);
    assert.equal(sent.length, 1);
  } finally { await h.close(); mock.close(); rmSync(dir, { recursive: true, force: true }); }
});
