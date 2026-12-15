import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import { nextSteering } from '../apps/web/src/steering.ts';

test('all delivery modes remain queued while the target is compacting', () => {
  const target = { id: 's', machine: 'm', localId: 'l', controllable: true, summary: { state: 'compacting', pending: false } };
  for (const mode of ['prompt', 'steer', 'follow_up'] as const) {
    const item = { id: 'queued', session: 's', machine: 'm', localId: 'l', text: 'Keep this message', state: 'queued' as const, mode };
    assert.equal(nextSteering([item], [target], 1), undefined);
    assert.equal(nextSteering([item], [{ ...target, summary: { state: 'idle', pending: false } }], 2)?.item.id, 'queued');
  }
});

for (const kind of ['compact', 'slash'] as const) for (const resumed of ['idle', 'working'] as const) test(`the coordinator releases ${kind} compaction when Pi resumes ${resumed}`, async () => {
  const h = await harness(1000); const config = await h.enroll(); const agent = new FakeAgent(config, randomUUID(), { advancedControls: true, autoHeartbeat: false, slashCommands: [{ name: 'compact', description: 'Compact', source: 'builtin' }] });
  try {
    await until(() => agent.registered); await h.login(); const session = h.app.inventory().sessions[0].id;
    const compactControl = kind === 'compact' ? { kind } : { kind, text: '/compact' };
    const send = (kind: string) => h.request('/api/control', { id: randomUUID(), session, requestedAt: Date.now(), control: kind === 'compact' ? compactControl : { kind, text: 'Not during compaction' } });
    assert.equal((await send('compact')).status, 202); await until(() => agent.commands.length === 1);
    for (const mode of ['prompt', 'steer', 'follow_up']) assert.equal((await send(mode)).status, 409);
    assert.equal(agent.commands.length, 1);
    agent.result(agent.commands[0]); await until(() => h.app.inventory().commands.some(command => command.id === agent.commands[0].id && command.status === 'invoked'));
    assert.equal((await send('steer')).status, 409);
    agent.summary.state = 'compacting'; agent.beat();
    await until(() => h.app.inventory().sessions[0].summary.state === 'compacting');
    assert.equal((await send('steer')).status, 409);
    agent.summary.state = resumed; agent.beat(); await until(() => h.app.inventory().sessions[0].summary.state === resumed);
    assert.equal((await send('steer')).status, 202); await until(() => agent.commands.length === 2);
    assert.equal(agent.commands[1].control.kind, 'steer'); agent.result(agent.commands[1]);
  } finally { agent.close(); await h.close(); }
});

test('completed compaction releases its guard when the invocation receipt arrives after the working heartbeat', async () => {
  const h = await harness(1000); const config = await h.enroll(); const agent = new FakeAgent(config, randomUUID(), { advancedControls: true, autoHeartbeat: false });
  try {
    await until(() => agent.registered); await h.login(); const session = h.app.inventory().sessions[0].id;
    const send = (kind: string) => h.request('/api/control', { id: randomUUID(), session, requestedAt: Date.now(), control: kind === 'compact' ? { kind } : { kind, text: 'Resume steering' } });
    assert.equal((await send('compact')).status, 202); await until(() => agent.commands.length === 1);
    agent.summary.state = 'compacting'; agent.beat(); await until(() => h.app.inventory().sessions[0].summary.state === 'compacting');
    agent.summary.state = 'working'; agent.beat(); await until(() => h.app.inventory().sessions[0].summary.state === 'working');
    assert.equal((await send('steer')).status, 409);
    agent.result(agent.commands[0]); await until(() => h.app.inventory().commands.some(command => command.id === agent.commands[0].id && command.status === 'invoked'));
    assert.equal((await send('steer')).status, 202); await until(() => agent.commands.length === 2); agent.result(agent.commands[1]);
  } finally { agent.close(); await h.close(); }
});

test('agents that hold input through compaction receive steering and follow-ups while a prompt still waits', async () => {
  const h = await harness(1000); const config = await h.enroll();
  const agent = new FakeAgent(config, randomUUID(), { advancedControls: true, autoHeartbeat: false, headers: { 'x-starchoir-compaction-hold': '1' } });
  try {
    await until(() => agent.registered); await h.login(); const session = h.app.inventory().sessions[0].id;
    const send = (kind: string) => h.request('/api/control', { id: randomUUID(), session, requestedAt: Date.now(), control: kind === 'compact' ? { kind } : { kind, text: 'Held through compaction' } });
    assert.equal((await send('compact')).status, 202); await until(() => agent.commands.length === 1);
    assert.equal((await send('prompt')).status, 409);
    assert.equal((await send('steer')).status, 202); assert.equal((await send('follow_up')).status, 202);
    await until(() => agent.commands.length === 3);
    assert.deepEqual(agent.commands.slice(1).map(command => command.control.kind), ['steer', 'follow_up']);
    for (const command of agent.commands) agent.result(command);
  } finally { agent.close(); await h.close(); }
});

test('input an agent still holds after the command lifetime stays accepted until its result arrives', { timeout: 60_000 }, async () => {
  const h = await harness(1000); const config = await h.enroll();
  let release!: (outcome: 'invoked') => void; const held = new Set<string>();
  const client = new AgentClient({ config, runtime: randomUUID(), status: () => {}, compactionHold: true, summary: () => ({ localId: 'held', cwd: '/held', name: 'Held', state: 'compacting', pending: true }),
    execute: command => { held.add(command.id); return new Promise(resolve => { release = outcome => { held.delete(command.id); resolve(outcome); }; }); },
    receipts: commands => commands.map(command => ({ ...command, outcome: held.has(command.id) ? null : 'invoked' as const })) });
  try {
    client.start(); await until(() => h.app.inventory().sessions.some(session => session.status === 'online'), 5000); await h.login();
    const session = h.app.inventory().sessions[0].id, id = randomUUID();
    assert.equal((await h.request('/api/control', { id, session, requestedAt: Date.now(), control: { kind: 'follow_up', text: 'Held past the lifetime' } })).status, 202);
    await until(() => held.has(id), 5000);
    const status = () => h.app.inventory().commands.find(command => command.id === id)?.status;
    for (const end = Date.now() + 40_000; Date.now() < end;) { assert.equal(status(), 'accepted'); await new Promise(resolve => setTimeout(resolve, 250)); }
    release('invoked'); await until(() => status() === 'invoked', 5000);
  } finally { client.stop(); await h.close(); }
});
