import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { sessionKey } from '../packages/protocol/src/index.ts';
// Native hosts default to the operator's real Pi intercom broker; tests must never join it.
process.env.STARCHOIR_NATIVE_INTERCOM_SOCKET ??= 'off';

type Harness = Awaited<ReturnType<typeof harness>>;
type Config = Awaited<ReturnType<Harness['enroll']>>;
const ends = (agent: FakeAgent) => agent.commands.filter(command => command.control.kind === 'end');
const ids = (rows: { localId: string }[]) => rows.map(row => row.localId).sort();

async function family(h: Harness, config: Config, names: string[]) {
  const agents = Object.fromEntries(names.map(localId => {
    const agent = new FakeAgent(config, randomUUID(), { advancedControls: true, lifecycle: { detach: true, end: true } });
    agent.summary = { localId, cwd: '/work', state: 'idle', pending: false, name: localId };
    return [localId, agent];
  }));
  await until(() => h.app.inventory().sessions.filter((row: { status: string }) => row.status === 'online').length >= names.length);
  return agents;
}
const thread = (h: Harness, config: Config, localId: string, parent: string, archived = false) =>
  h.app.store.db.prepare('INSERT INTO threads(machine,localId,parentMachine,parentLocalId,archived,created) VALUES (?,?,?,?,?,?)').run(config.machine, localId, config.machine, parent, Number(archived), Date.now());
async function work(h: Harness, agent: FakeAgent, state: 'idle' | 'working') {
  agent.summary = { ...agent.summary, state }; agent.beat();
  await until(() => h.app.inventory().sessions.find((row: { runtime: string }) => row.runtime === agent.runtime)?.summary.state === state);
}
const endControl = (h: Harness, config: Config, agent: FakeAgent) =>
  h.request('/api/control', { id: randomUUID(), session: sessionKey(config.machine, agent.runtime, agent.summary.localId), requestedAt: Date.now(), control: { kind: 'end' } });

test('ending a parent ends idle threads at once and the busy rest with the parent once they are idle', async () => {
  const h = await harness(300); const config = await h.enroll(); await h.login();
  const a = await family(h, config, ['parent', 'idle', 'busy', 'archived', 'other']);
  try {
    thread(h, config, 'idle', 'parent'); thread(h, config, 'busy', 'parent'); thread(h, config, 'archived', 'idle', true);
    await work(h, a.busy, 'working');
    const response = await endControl(h, config, a.parent);
    assert.equal(response.status, 202);
    const result = await response.json();
    assert.equal(result.status, 'pending_threads');
    assert.deepEqual([ids(result.threads.ended), ids(result.threads.pending)], [['archived', 'idle'], ['busy']]);
    await until(() => ends(a.idle).length === 1 && ends(a.archived).length === 1);
    assert.deepEqual([a.parent, a.busy, a.other].map(agent => ends(agent).length), [0, 0, 0]);
    assert.deepEqual(h.app.inventory().familyEnds.map((end: { name: string; busy: { localId: string }[] }) => [end.name, ids(end.busy)]), [['parent', ['busy']]]);
    await work(h, a.busy, 'idle');
    await until(() => ends(a.parent).length === 1 && ends(a.busy).length === 1, 5_000);
    assert.deepEqual(h.app.inventory().familyEnds, []);
    assert.equal(ends(a.other).length, 0);
  } finally { for (const agent of Object.values(a)) agent.close(); await h.close(); }
});

test('done ephemeral threads end only on an idle, empty heartbeat; durable done threads need End and archive', async () => {
  const h = await harness(300); const config = await h.enroll(); await h.login();
  const a = await family(h, config, ['parent', 'worker', 'durable']);
  try {
    await work(h, a.worker, 'working');
    for (const name of ['worker', 'durable']) thread(h, config, name, 'parent');
    const db = h.app.store.db;
    db.prepare('UPDATE threads SET done=1,ephemeral=(localId=?),reportId=?').run('worker', randomUUID());
    a.worker.summary = { ...a.worker.summary, state: 'idle', pending: true }; a.worker.beat();
    await until(() => h.app.inventory().sessions.some(row => row.runtime === a.worker.runtime && row.summary.pending));
    assert.deepEqual([ends(a.worker).length, ends(a.durable).length], [0, 0]);
    a.worker.summary = { ...a.worker.summary, pending: false }; a.worker.beat();
    await until(() => ends(a.worker).length === 1); assert.equal(db.prepare('SELECT archived FROM threads WHERE localId=?').get('worker')?.archived, 0); a.worker.result(ends(a.worker)[0]);
    await until(() => !!db.prepare('SELECT archived FROM threads WHERE localId=?').get('worker')?.archived, 5000);
    assert.deepEqual(ends(a.worker).map(c => c.control), [{ kind: 'end' }]); assert.equal(ends(a.durable).length, 0);
    const id = sessionKey(config.machine, a.durable.runtime, 'durable');
    assert.equal((await h.request('/api/threads', { action: 'end_archive', session: id, id: randomUUID() })).status, 200);
    await until(() => ends(a.durable).length === 1); a.durable.result(ends(a.durable)[0]);
    await until(() => !!db.prepare('SELECT archived FROM threads WHERE localId=?').get('durable')?.archived, 5000);
    assert.deepEqual(ends(a.durable).map(c => c.control), [{ kind: 'end' }]); assert.equal(ends(a.parent).length, 0);
  } finally { for (const agent of Object.values(a)) agent.close(); await h.close(); }
});

test('a root session is archived only after its graceful end is confirmed', async () => {
  const h = await harness(300); const config = await h.enroll(); await h.login();
  const a = await family(h, config, ['root']);
  try {
    const session = sessionKey(config.machine, a.root.runtime, 'root');
    const id = randomUUID();
    assert.equal((await h.request('/api/threads', { action: 'end_archive', session, id })).status, 200);
    await until(() => ends(a.root).length === 1);
    const archived = () => h.app.inventory().sessions.find(row => row.id === session)?.thread?.archived;
    assert.equal(archived(), false);
    assert.deepEqual(ends(a.root)[0].control, { kind: 'end' });
    a.root.result(ends(a.root)[0]);
    await until(() => archived() === true);
  } finally { a.root.close(); await h.close(); }
});

test('the operator keeps a pending end running or force-ends the whole family', async () => {
  const h = await harness(300); const config = await h.enroll(); await h.login();
  const a = await family(h, config, ['root', 'worker']);
  try {
    thread(h, config, 'worker', 'root'); await work(h, a.worker, 'working');
    assert.equal((await (await endControl(h, config, a.root)).json()).status, 'pending_threads');
    let [pending] = h.app.inventory().familyEnds as { id: string }[];
    assert.equal((await h.request('/api/family-ends', { id: pending.id, action: 'keep' })).status, 200);
    assert.deepEqual(h.app.inventory().familyEnds, []);
    assert.equal((await (await endControl(h, config, a.root)).json()).status, 'pending_threads');
    [pending] = h.app.inventory().familyEnds as { id: string }[];
    const forced = await (await h.request('/api/family-ends', { id: pending.id, action: 'force' })).json();
    assert.deepEqual(ids(forced.threads.ended), ['worker']);
    await until(() => ends(a.root).length === 1 && ends(a.worker).length === 1);
    assert.deepEqual([ends(a.root)[0].control, ends(a.worker)[0].control], [{ kind: 'end', force: true }, { kind: 'end', force: true }]);
    assert.deepEqual(h.app.inventory().familyEnds, []);
  } finally { for (const agent of Object.values(a)) agent.close(); await h.close(); }
});

test('end_session reports which threads ended and which are pending', async () => {
  const h = await harness(300); const config = await h.enroll(); await h.login();
  await h.request('/api/peer-machines', { machine: config.machine, enabled: true });
  let connected = false;
  const caller = new AgentClient({ config, runtime: randomUUID(), peers: true, summary: () => ({ localId: 'caller', cwd: '/work', state: 'idle', pending: false }), execute: () => 'invoked', status: status => { connected = status.startsWith('connected'); } });
  const a = await family(h, config, ['lead', 'helper', 'runner']);
  try {
    caller.start(); await until(() => connected);
    thread(h, config, 'helper', 'lead'); thread(h, config, 'runner', 'lead'); await work(h, a.runner, 'working');
    assert.deepEqual(await caller.peer({ method: 'end', localId: 'lead', abort: false }), {
      kind: 'end', session: sessionKey(config.machine, a.lead.runtime, 'lead'), aborted: false, status: 'pending_threads',
      threads: { ended: [{ localId: 'helper', name: 'helper' }], pending: [{ localId: 'runner', name: 'runner' }], failed: [] },
    });
    await until(() => ends(a.helper).length === 1);
    assert.deepEqual([ends(a.lead).length, ends(a.runner).length], [0, 0]);
  } finally { caller.stop(); for (const agent of Object.values(a)) agent.close(); await h.close(); }
});

test('a session ends itself once its turn is over, and only if it can be ended', async () => {
  const h = await harness(300); const config = await h.enroll(); await h.login();
  await h.request('/api/peer-machines', { machine: config.machine, enabled: true });
  let state: 'working' | 'idle' = 'working'; let connected = false; const executed: string[] = [];
  const self = new AgentClient({ config, runtime: randomUUID(), peers: true, lifecycle: { detach: true, end: true }, summary: () => ({ localId: 'self', cwd: '/work', state, pending: false }), execute: command => { executed.push(command.control.kind); return 'invoked'; }, status: s => { connected = s.startsWith('connected'); } });
  const plain = new AgentClient({ config, runtime: randomUUID(), peers: true, summary: () => ({ localId: 'plain', cwd: '/work', state: 'idle', pending: false }), execute: () => 'invoked', status: () => {} });
  try {
    self.start(); plain.start(); await until(() => connected);
    await until(() => h.app.inventory().sessions.filter((row: { status: string }) => row.status === 'online').length === 2);
    assert.deepEqual(await plain.peer({ method: 'end', abort: false }), { kind: 'error', error: 'unavailable' });
    assert.equal(((await self.peer({ method: 'end', abort: false })) as { status: string }).status, 'ends_after_turn');
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.deepEqual(executed, []);
    state = 'idle';
    await until(() => (executed as string[]).includes('end'), 20_000);
  } finally { self.stop(); plain.stop(); await h.close(); }
});
