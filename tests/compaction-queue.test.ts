import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
