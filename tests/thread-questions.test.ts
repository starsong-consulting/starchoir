import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import type { Command } from '../packages/protocol/src/index.ts';

test('a thread question goes to its parent, which answers it or forwards it; nobody else can', { timeout: 30_000 }, async () => {
  const h = await harness(200); const config = await h.enroll();
  const received: Command[] = [];
  const parent = new AgentClient({ config, runtime: randomUUID(), status: () => {}, peers: true, messageChannels: true, summary: () => ({ localId: 'parent', cwd: '/parent', name: 'Parent', state: 'idle', pending: false }), execute: command => { received.push(command); return 'invoked'; } });
  const child = new FakeAgent(config, randomUUID(), { messageChannels: true, peers: true });
  child.summary = { localId: 'child', cwd: '/child', name: 'Child', state: 'working', pending: false };
  try {
    parent.start(); await h.login();
    assert.equal((await h.request('/api/peer-machines', { machine: config.machine, enabled: true })).status, 200);
    await until(() => h.app.inventory().sessions.filter(session => session.status === 'online').length === 2, 5000);
    const sessionOf = (localId: string) => h.app.inventory().sessions.find(session => session.localId === localId)!.id;
    assert.equal((await h.request('/api/threads', { action: 'move', session: sessionOf('child'), parent: sessionOf('parent') })).status, 200);
    const ask = (id: string) => child.send({ v: 1, type: 'question', request: { id, questions: [{ question: 'Which database?', header: 'Database', multiSelect: false, options: [{ label: 'SQLite', description: 'Local file' }, { label: 'Postgres', description: '' }] }] } });

    const first = randomUUID(); ask(first);
    await until(() => received.some(command => 'text' in command.control && command.control.text.includes(first)), 5000);
    const message = received.find(command => 'text' in command.control && command.control.text.includes(first))!;
    assert.match((message.control as { text: string }).text, /Which database\?\n   0: SQLite \(Local file\)\n   1: Postgres/);
    assert.deepEqual(await parent.peer({ method: 'thread_answer', to: 'child', question: first, answers: [{ questionIndex: 0, selected: [3] }] }), { kind: 'error', error: 'invalid' });
    assert.deepEqual(await parent.peer({ method: 'thread_answer', to: 'child', question: first }), { kind: 'error', error: 'invalid' });
    assert.deepEqual(await parent.peer({ method: 'thread_answer', to: 'child', question: randomUUID(), answers: [{ questionIndex: 0, selected: [1] }] }), { kind: 'error', error: 'not_found' });
    assert.deepEqual(await parent.peer({ method: 'thread_answer', to: 'child', question: first, answers: [{ questionIndex: 0, selected: [1] }] }), { kind: 'message', id: first, status: 'invoked' });
    await until(() => child.questionAnswers.length === 1, 5000);
    assert.deepEqual(child.questionAnswers[0], { id: first, answers: [{ questionIndex: 0, selected: [1] }], cancelled: false });
    assert.deepEqual(await parent.peer({ method: 'thread_answer', to: 'child', question: first, answers: [{ questionIndex: 0, selected: [0] }] }), { kind: 'error', error: 'not_found' });

    const second = randomUUID(); ask(second);
    await until(() => received.some(command => 'text' in command.control && command.control.text.includes(second)), 5000);
    assert.deepEqual(await parent.peer({ method: 'thread_answer', to: 'child', question: second, forward: true }), { kind: 'message', id: second, status: 'accepted' });
    // The operator still answers the forwarded question in the dashboard.
    assert.equal((await h.request('/api/question-answer', { session: sessionOf('child'), response: { id: second, answers: [{ questionIndex: 0, selected: [0] }], cancelled: false } })).status, 202);
    await until(() => child.questionAnswers.length === 2, 5000);
  } finally { parent.stop(); child.close(); await h.close(); }
});
