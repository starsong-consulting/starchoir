import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import { turnReport, TURN_REPORT_CHARS } from '../apps/coordinator/src/thread-turns.ts';
import type { Command } from '../packages/protocol/src/index.ts';

test('a long reply is cut to its conclusion', () => {
  assert.equal(turnReport('  short  '), 'short');
  const long = 'a'.repeat(10) + 'b'.repeat(TURN_REPORT_CHARS);
  assert.match(turnReport(long), /^\[Earlier part of the reply omitted\]\n\n…b+$/);
  assert.equal(turnReport(long).endsWith('b'.repeat(TURN_REPORT_CHARS)), true);
});

test('a turn the parent started that ends without a report sends the last reply to the parent; operator turns do not', { timeout: 30_000 }, async () => {
  const h = await harness(200); const config = await h.enroll();
  const received: Command[] = [];
  const parent = new AgentClient({ config, runtime: randomUUID(), status: () => {}, peers: true, messageChannels: true, summary: () => ({ localId: 'parent', cwd: '/parent', name: 'Parent', state: 'idle', pending: false }), execute: command => { received.push(command); return 'invoked'; } });
  const child = new FakeAgent(config, randomUUID(), { content: true, messageChannels: true, peers: true });
  child.summary = { localId: 'child', cwd: '/child', name: 'Child', state: 'idle', pending: false };
  try {
    parent.start(); await h.login();
    assert.equal((await h.request('/api/peer-machines', { machine: config.machine, enabled: true })).status, 200);
    await until(() => h.app.inventory().sessions.filter(session => session.status === 'online').length === 2, 5000);
    const sessionOf = (localId: string) => h.app.inventory().sessions.find(session => session.localId === localId)!.id;
    assert.equal((await h.request('/api/threads', { action: 'move', session: sessionOf('child'), parent: sessionOf('parent') })).status, 200);
    const reports = () => received.filter(command => command.peer?.thread?.report);
    let sequence = 0;
    const turn = async (start: () => Promise<unknown>, reply: string) => {
      const before = child.commands.length; await start();
      await until(() => child.commands.length > before, 5000);
      child.result(child.commands.at(-1)!);
      child.summary = { ...child.summary, state: 'working' }; child.beat();
      await new Promise(resolve => setTimeout(resolve, 300));
      child.content(++sequence, { id: randomUUID(), kind: 'message', role: 'assistant', text: reply, state: 'complete', truncated: false }, { at: Date.now() });
      child.summary = { ...child.summary, state: 'idle' }; child.beat();
    };
    // A turn that ends while the thread still waits on its background jobs is not the end of the parent's work.
    const startedAt = child.commands.length;
    await parent.peer({ method: 'thread_message', id: randomUUID(), to: 'child', mode: 'follow_up', text: 'Check the build', requestedAt: Date.now() });
    await until(() => child.commands.length > startedAt, 5000); child.result(child.commands.at(-1)!);
    child.summary = { ...child.summary, state: 'working' }; child.beat();
    await new Promise(resolve => setTimeout(resolve, 300));
    child.content(++sequence, { id: randomUUID(), kind: 'message', role: 'assistant', text: 'Waiting for the build job.', state: 'complete', truncated: false }, { at: Date.now() });
    child.summary = { ...child.summary, state: 'idle', background: { jobs: 1, subscriptions: 0, blocking: false } }; child.beat();
    await new Promise(resolve => setTimeout(resolve, 800));
    assert.equal(reports().length, 0);
    child.summary = { ...child.summary, state: 'working', background: undefined }; child.beat();
    await new Promise(resolve => setTimeout(resolve, 300));
    child.content(++sequence, { id: randomUUID(), kind: 'message', role: 'assistant', text: 'The build is green.', state: 'complete', truncated: false }, { at: Date.now() });
    child.summary = { ...child.summary, state: 'idle' }; child.beat();
    await until(() => reports().length === 1, 5000);
    assert.equal(reports()[0].control.kind, 'follow_up');
    assert.match((reports()[0].control as { text: string }).text, /ended a turn you started without sending a report\. Its last reply:\n\nThe build is green\./);

    // A thread that already wrote to its parent in the turn gets no automatic report on top.
    const before = child.commands.length;
    await parent.peer({ method: 'thread_message', id: randomUUID(), to: 'child', mode: 'follow_up', text: 'Second task', requestedAt: Date.now() });
    await until(() => child.commands.length > before, 5000); child.result(child.commands.at(-1)!);
    child.summary = { ...child.summary, state: 'working' }; child.beat();
    child.send({ v: 1, type: 'peer_request', id: randomUUID(), operation: { method: 'send', id: randomUUID(), machine: config.machine, localId: 'parent', mode: 'follow_up', text: 'Second task done.', requestedAt: Date.now() } });
    await until(() => received.some(command => 'text' in command.control && command.control.text.includes('Second task done.')), 5000);
    child.content(++sequence, { id: randomUUID(), kind: 'message', role: 'assistant', text: 'Second reply', state: 'complete', truncated: false }, { at: Date.now() });
    child.summary = { ...child.summary, state: 'idle' }; child.beat();
    await new Promise(resolve => setTimeout(resolve, 1000));
    assert.equal(reports().length, 1);

    await turn(() => h.request('/api/control', { id: randomUUID(), session: sessionOf('child'), requestedAt: Date.now(), control: { kind: 'prompt', text: 'Operator question' } }), 'Answer for the operator.');
    await new Promise(resolve => setTimeout(resolve, 1000));
    assert.equal(reports().length, 1);
  } finally { parent.stop(); child.close(); await h.close(); }
});

test('input from the parent that a restarted thread recovers is reported from the new runtime', { timeout: 30_000 }, async () => {
  const h = await harness(200); const config = await h.enroll();
  const received: Command[] = [];
  const parent = new AgentClient({ config, runtime: randomUUID(), status: () => {}, peers: true, messageChannels: true, summary: () => ({ localId: 'parent', cwd: '/parent', name: 'Parent', state: 'idle', pending: false }), execute: command => { received.push(command); return 'invoked'; } });
  const before = new FakeAgent(config, randomUUID(), { content: true, messageChannels: true, peers: true });
  before.summary = { localId: 'child', cwd: '/child', name: 'Child', state: 'idle', pending: false };
  let stop = () => {};
  try {
    parent.start(); await h.login();
    assert.equal((await h.request('/api/peer-machines', { machine: config.machine, enabled: true })).status, 200);
    await until(() => h.app.inventory().sessions.filter(session => session.status === 'online').length === 2, 5000);
    const sessionOf = (localId: string) => h.app.inventory().sessions.find(session => session.localId === localId)!;
    const old = sessionOf('child');
    assert.equal((await h.request('/api/threads', { action: 'move', session: old.id, parent: sessionOf('parent').id })).status, 200);
    before.close();
    await until(() => sessionOf('child').status !== 'online', 5000);
    // The old runtime took the parent's message but ended before its outcome was known.
    const db = h.app.store.db, id = randomUUID(), at = Date.now();
    db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, old.id, before.runtime, 1, 'follow_up', 'hash', 1, at, at + 30_000, 'uncertain', 'request', `peer/${config.machine}/parent`);
    db.prepare('INSERT INTO peer_routes VALUES (?,?,?,?,?)').run(id, `${config.machine}/parent`, old.id, id, null);
    const after = new FakeAgent(config, randomUUID(), { content: true, messageChannels: true, peers: true, headers: { 'x-starchoir-peer-recovery': '1' } });
    after.summary = { localId: 'child', cwd: '/child', name: 'Child', state: 'idle', pending: false };
    // The new runtime finds the input in its local persistence and runs it.
    after.ws.on('message', data => {
      const frame = JSON.parse(data.toString());
      if (frame.type === 'resume_peers') after.send({ v: 1, type: 'receipt_response', id: frame.id, receipts: frame.commands.map((ref: { id: string; seq: number }) => ({ id: ref.id, seq: ref.seq, outcome: 'invoked' })) });
    });
    stop = () => after.close();
    await until(() => (db.prepare('SELECT status FROM commands WHERE id=?').get(id) as { status: string }).status === 'invoked', 5000);
    after.summary = { ...after.summary, state: 'working' }; after.beat();
    await new Promise(resolve => setTimeout(resolve, 300));
    after.content(1, { id: randomUUID(), kind: 'message', role: 'assistant', text: 'Recovered and done.', state: 'complete', truncated: false }, { at: Date.now() });
    after.summary = { ...after.summary, state: 'idle' }; after.beat();
    await until(() => received.some(command => command.peer?.thread?.report), 5000);
    assert.match((received.find(command => command.peer?.thread?.report)!.control as { text: string }).text, /Its last reply:\n\nRecovered and done\./);
  } finally { parent.stop(); stop(); await h.close(); }
});
