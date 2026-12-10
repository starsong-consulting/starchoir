import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import { pushEndpoint } from '../apps/coordinator/src/push.ts';
function subscription() { const ecdh = createECDH('prime256v1'); ecdh.generateKeys(); return { endpoint: 'https://fcm.googleapis.com/fcm/send/fixture', expirationTime: null, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } }; }
test('push endpoints reject SSRF, credentials, alternate ports and lookalike hosts', () => {
  for (const endpoint of ['https://127.0.0.1/push', 'http://fcm.googleapis.com/push', 'https://fcm.googleapis.com.evil.example/push', 'https://user:password@fcm.googleapis.com/push', 'https://fcm.googleapis.com:8443/push']) assert.equal(pushEndpoint(endpoint), false);
  assert.ok(pushEndpoint('https://web.push.apple.com/token')); assert.ok(pushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/token'));
});
test('opt-in required-question pushes carry selected previews, deduplicate and stop after logout', async () => {
  const sent: { title: string; body: string; url: string }[] = [];
  const h = await harness(500, { pushSender: async (_subscription, payload) => { sent.push(JSON.parse(String(payload))); return { statusCode: 201, headers: {}, body: '' }; } });
  const config = await h.enroll(); const agent = new FakeAgent(config, randomUUID(), { content: true });
  try {
    await until(() => agent.registered); const session = h.app.inventory().sessions[0].id; const request = { id: randomUUID(), questions: [{ question: 'Choose the next action?', header: 'Action', multiSelect: false, options: [{ label: 'A', description: 'First' }, { label: 'B', description: 'Second' }] }] };
    agent.send({ v: 1, type: 'question', request }); await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(sent.length, 0);
    assert.equal((await h.request('/api/push')).status, 401); await h.login();
    const data = { subscription: subscription(), privacy: 'preview' };
    assert.equal((await h.request('/api/push/subscribe', data, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await h.request('/api/push/subscribe', { ...data, subscription: { ...data.subscription, endpoint: 'https://127.0.0.1/private' } })).status, 400);
    assert.equal((await h.request('/api/push/subscribe', data)).status, 200);
    assert.equal((await (await h.request('/api/push')).json() as { enabled: boolean }).enabled, true);
    agent.send({ v: 1, type: 'question', request }); await until(() => sent.length === 1);
    assert.equal(sent[0].body, 'Choose the next action?'); assert.equal(sent[0].url, `/s/${encodeURIComponent(session)}`);
    agent.send({ v: 1, type: 'question', request }); await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(sent.length, 1);
    await h.login(); assert.equal((await (await h.request('/api/push')).json() as { enabled: boolean }).enabled, false);
    assert.equal((await (await h.request('/api/push/restore', { subscription: data.subscription })).json() as { enabled: boolean }).enabled, true);
    await h.request('/api/push/subscribe', { ...data, privacy: 'generic' }); agent.send({ v: 1, type: 'question', request: { ...request, id: randomUUID() } }); await until(() => sent.length === 2); assert.equal(sent[1].title, 'A session needs your input'); assert.equal(sent[1].body, 'Open the session to respond.');
    agent.send({ v: 1, type: 'question', request: null }); agent.send({ v: 1, type: 'event', event: 'waiting_for_user' }); agent.send({ v: 1, type: 'event', event: 'waiting_for_user' });
    await until(() => sent.length === 3); await new Promise(resolve => setTimeout(resolve, 50)); assert.equal(sent.length, 3);
    agent.send({ v: 1, type: 'event', event: 'user_ready' });
    await h.request('/api/logout', {}); agent.send({ v: 1, type: 'question', request: { ...request, id: randomUUID() } }); await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(sent.length, 3);
  } finally { agent.close(); await h.close(); }
});
test('expired push registrations are removed after a definitive 410 response', async () => {
  const h = await harness(500, { pushSender: async () => { throw { statusCode: 410 }; } });
  try { await h.login(); await h.request('/api/push/subscribe', { subscription: subscription(), privacy: 'preview' }); await h.request('/api/push/test', {}); await until(() => (h.app.store.db.prepare('SELECT count(*) AS n FROM push_subscriptions').get() as { n: number }).n === 0); } finally { await h.close(); }
});
