import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/coordinator/src/store.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
test('native dialog submissions are authenticated, exact-scoped and held durably until native closure', async () => {
  const h = await harness(); const config = await h.enroll(); const a = new FakeAgent(config); let reconnect: FakeAgent | undefined;
  try {
    await until(() => a.registered); const session = h.app.inventory().sessions[0].id;
    const request = { id: randomUUID(), native: { kind: 'confirm' as const, since: Date.now() }, questions: [{ question: 'Allow this MCP operation?', header: 'Terminal dialog', multiSelect: false, options: [{ label: 'Confirm', description: '' }, { label: 'Decline', description: '' }] }] }; const answer = { session, response: { id: request.id, cancelled: false, answers: [{ questionIndex: 0, selected: [0] }] } };
    a.send({ v: 1, type: 'question', request }); await until(() => !!h.app.inventory().sessions[0].question);
    assert.equal((await h.request('/api/question-answer', answer)).status, 401); await h.login();
    assert.equal((await h.request('/api/question-answer', { ...answer, response: { ...answer.response, id: randomUUID() } })).status, 409);
    assert.equal((await h.request('/api/question-answer', { ...answer, response: { ...answer.response, answers: [{ questionIndex: 0, selected: [], custom: 'approve' }] } })).status, 400);
    assert.equal((await h.request('/api/question-answer', answer)).status, 202); await until(() => a.questionAnswers.length === 1); assert.equal(h.app.inventory().sessions[0].question?.native?.delivery, 'submitted'); assert.equal((await h.request('/api/question-answer', answer)).status, 409);
    const disk = new Store(h.dir); try { const held = disk.db.prepare('SELECT * FROM native_approval_attempts').get()!; assert.equal(held.id, request.id); assert.deepEqual(Object.keys(held).sort(), ['created', 'id', 'session']); } finally { disk.db.close(); }
    a.send({ v: 1, type: 'question', request }); await until(() => h.app.inventory().sessions[0].question?.native?.delivery === 'submitted'); assert.equal((await h.request('/api/question-answer', answer)).status, 409);
    a.close(); await until(() => !h.app.inventory().sessions[0].question); reconnect = new FakeAgent(config, a.runtime); await until(() => reconnect!.registered); reconnect.send({ v: 1, type: 'question', request }); await until(() => h.app.inventory().sessions[0].question?.native?.delivery === 'submitted'); assert.equal((await h.request('/api/question-answer', answer)).status, 409); assert.equal(reconnect.questionAnswers.length, 0);
    reconnect.send({ v: 1, type: 'question', request: null }); await until(() => !h.app.inventory().sessions[0].question); assert.equal(h.app.store.db.prepare('SELECT COUNT(*) n FROM native_approval_attempts').get()!.n, 0); assert.equal((await h.request('/api/question-answer', answer)).status, 409);
  } finally { a.close(); reconnect?.close(); await h.close(); }
});
