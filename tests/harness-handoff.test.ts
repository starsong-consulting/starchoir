import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { attach, detached, recordRequest } from './fixtures/conversation-records.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { vibeHandoff } from '../packages/pi-extension/src/source-archive.ts';

test('handoff launches once on the source machine, binds only a new matching conversation, and preserves source work', async () => {
  const h = await harness(800, { launchSessions: true, localLaunchSessions: false });
  const host = await h.enroll(), other = await h.enroll(); const agents: FakeAgent[] = [];
  const connect = (config: typeof host, localId: string, launchId?: string, launcher = false) => {
    const agent = new FakeAgent(config, randomUUID(), { launchSessions: launcher, advancedControls: launcher, records: true }); agents.push(agent);
    agent.summary = { ...agent.summary, localId, launchId }; return agent;
  };
  try {
    const source = connect(host, 'codex:original'); source.summary = { ...source.summary, state: 'working', pending: true };
    const broker = connect(host, 'launcher', undefined, true), otherBroker = connect(other, 'other', undefined, true);
    await until(() => agents.every(agent => agent.registered));
    const session = h.app.inventory().sessions.find(row => row.runtime === source.runtime)!;
    const body = { id: randomUUID(), machine: host.machine, cwd: session.summary.cwd, handoffFrom: session.id };
    const request = (change = {}) => h.request('/api/launch', { ...body, ...change });
    assert.equal((await request()).status, 401); await h.login();
    assert.equal((await h.request('/api/launch', body, { Origin: 'https://wrong.example' })).status, 403);
    for (const change of [{ machine: other.machine }, { machine: undefined }, { cwd: '/other' }, { harness: 'codex' }, { harness: 'agy' }]) assert.equal((await request(change)).status, change.machine === undefined && 'machine' in change ? 403 : 409);
    assert.equal((await request({ handoffFrom: 'absent' })).status, 404);
    const [a, b] = await Promise.all([request(), request()]); assert.deepEqual([a.status, b.status].sort(), [200, 202]);
    assert.equal((await request({ cwd: '/other' })).status, 409);
    await until(() => broker.commands.length === 1); assert.deepEqual(broker.commands[0].control, { kind: 'launch_session', cwd: session.summary.cwd });
    assert.equal(otherBroker.commands.length, 0); broker.result(broker.commands[0]);
    const unrelated = connect(other, 'unrelated', body.id), wrongHarness = connect(host, 'agy:wrong', body.id), existing = connect(host, 'launcher', body.id);
    await until(() => unrelated.registered && wrongHarness.registered && existing.registered);
    assert.ok(h.app.inventory().sessions.every(row => !row.handoffFrom));
    assert.equal((await recordRequest(source,attach)).kind,'records');
    const target = connect(host, 'fresh', body.id); await until(() => target.registered);
    assert.deepEqual(await recordRequest(target,{action:'list'}),detached);
    const linked = () => h.app.inventory().sessions.filter(row => row.handoffFrom === source.summary.localId);
    assert.deepEqual(linked().map(row => row.runtime), [target.runtime]);
    const resumed = connect(host, 'fresh'); await until(() => resumed.registered);
    assert.equal(linked().length, 2); assert.equal(source.closed, false); assert.equal(source.commands.length, 0); assert.equal(target.commands.length, 0);
    assert.deepEqual(h.app.inventory().sessions.find(row => row.id === session.id)!.summary, session.summary);
  } finally { for (const agent of agents) agent.close(); await h.close(); }
});

test('linked handoff out of Vibe sends the shared context from the bound source without using its recovery journal', async () => {
  const h = await harness(800, { launchSessions: true, localLaunchSessions: false });
  const host = await h.enroll(), id = randomUUID();
  const source = new FakeAgent(host, randomUUID(), {content:true, launchSessions:true, advancedControls:true});
  source.summary = {...source.summary, localId:`vibe:${randomUUID()}`, cwd:'/work'};
  let destination: FakeAgent | undefined;
  try {
    await h.login(); await until(()=>source.registered);
    const session = h.app.inventory().sessions.find(row=>row.runtime === source.runtime)!;
    source.content(1, {id:randomUUID(), kind:'message', role:'user', text:'Check the blue build', state:'complete', truncated:false});
    await until(()=>!!h.app.liveContent.view(session.id)?.rows.length);
    assert.equal((await h.request('/api/launch', {id, machine:host.machine, cwd:'/work', handoffFrom:session.id})).status,202);
    await until(()=>source.commands.length === 1); source.result(source.commands[0]);
    destination = new FakeAgent(host, randomUUID(), {advancedControls:true, sourceArchive:true, headers:{'x-starchoir-exact-source-archive':'1'}});
    destination.summary = {...destination.summary, localId:randomUUID(), cwd:'/work', launchId:id};
    await until(()=>!!destination?.registered);
    const target = h.app.inventory().sessions.find(row=>row.runtime === destination!.runtime)!;
    const control = {kind:'source_archive', source:source.summary.localId, instruction:'Take over'};
    assert.equal((await h.request('/api/control', {id:randomUUID(), session:target.id, requestedAt:Date.now(), control})).status,202);
    await until(()=>destination?.commands.length === 1);
    const sent = destination.commands[0].control;
    assert.ok(sent.kind === 'source_archive');
    assert.match(vibeHandoff(sent.source, sent.instruction, sent.recent)!, /Check the blue build[\s\S]*Take over/);
  } finally {source.close(); destination?.close(); await h.close();}
});

test('a thread forked from Codex into Claude Code launches Claude with the handoff, then hands it the source archive with the brief', async () => {
  const h = await harness(800, { launchSessions: true, localLaunchSessions: false });
  const host = await h.enroll(); const agents: FakeAgent[] = [];
  const connect = (localId: string, options: ConstructorParameters<typeof FakeAgent>[2], launchId?: string) => {
    const agent = new FakeAgent(host, randomUUID(), { advancedControls: true, ...options }); agents.push(agent);
    agent.summary = { ...agent.summary, cwd: '/work', localId, launchId }; return agent;
  };
  try {
    const parent = connect('codex:parent', {});
    const broker = connect('launcher', { launchSessions: true, namedLaunchSessions: true, headers: { 'x-starchoir-harnesses': 'claude' } });
    await until(() => parent.registered && broker.registered); await h.login();
    const session = h.app.inventory().sessions.find(row => row.runtime === parent.runtime)!;
    const id = randomUUID();
    assert.equal((await h.request('/api/threads/create', { id, session: session.id, mode: 'fork', harness: 'claude', brief: 'Review the patch' })).status, 202);
    await until(() => broker.commands.length === 1);
    assert.deepEqual(broker.commands[0].control, { kind: 'launch_session', cwd: '/work', harness: 'claude', name: 'Review the patch' });
    broker.result(broker.commands[0]);
    const claude = connect(`claude:${randomUUID()}`, { sourceArchive: true, headers: { 'x-starchoir-exact-source-archive': '1' } }, id);
    await until(() => claude.commands.length === 1);
    assert.deepEqual(claude.commands[0].control, { kind: 'source_archive', source: 'codex:parent', instruction: 'Review the patch' });
    assert.deepEqual(claude.commands[0].archiveLookup, {});
    const row = h.app.inventory().sessions.find(item => item.runtime === claude.runtime)!;
    assert.equal(row.handoffFrom, 'codex:parent');
    assert.deepEqual([row.thread?.parent, row.thread?.title], [{ machine: host.machine, localId: 'codex:parent' }, 'Review the patch']);
  } finally { for (const agent of agents) agent.close(); await h.close(); }
});

for (const [kind, initial, model] of [['claude', 'claude-sonnet-4-5', 'claude-opus-4-1'], ['vibe', 'devstral', 'mistral-large']] as const)
test(`a ${kind} thread applies model then thinking before handing off its brief`, async () => {
  const h = await harness(800, { launchSessions: true, localLaunchSessions: false });
  const host = await h.enroll(); const agents: FakeAgent[] = [];
  const connect = (localId: string, options: ConstructorParameters<typeof FakeAgent>[2], launchId?: string) => {
    const agent = new FakeAgent(host, randomUUID(), { advancedControls: true, ...options }); agents.push(agent);
    agent.summary = { ...agent.summary, cwd: '/work', localId, launchId }; return agent;
  };
  try {
    const parent = connect('codex:parent', {});
    const broker = connect('launcher', { launchSessions: true, namedLaunchSessions: true, headers: { 'x-starchoir-harnesses': kind } });
    await until(() => parent.registered && broker.registered); await h.login();
    const session = h.app.inventory().sessions.find(row => row.runtime === parent.runtime)!;
    const id = randomUUID();
    assert.equal((await h.request('/api/threads/create', { id, session: session.id, mode: 'fork', harness: kind, model: `${kind}/${model}`, thinking: 'high', brief: 'Review the patch' })).status, 202);
    await until(() => broker.commands.length === 1); broker.result(broker.commands[0]);
    // Claude requires the catalog before accepting a model. Vibe confirms selection through ACP.
    const child = connect(`${kind}:${randomUUID()}`, { sourceArchive: true, thinkingControls: true, modelCatalog: [`${kind}/${initial}`, `${kind}/${model}`], headers: { 'x-starchoir-exact-source-archive': '1' } }, id);
    await until(() => child.commands.length === 1 && (kind !== 'claude' || child.modelRequests === 1), 8000);
    // The handoff waits until the host confirmed the model.
    await new Promise(resolve => setTimeout(resolve, 300)); assert.equal(child.commands.length, 1);
    child.result(child.commands[0]);
    await until(() => child.commands.length === 2, 8000);
    assert.deepEqual(child.commands[1].control, { kind: 'thinking', level: 'high' });
    await new Promise(resolve => setTimeout(resolve, 300)); assert.equal(child.commands.length, 2);
    child.result(child.commands[1]);
    await until(() => child.commands.length === 3, 8000);
    assert.deepEqual(child.commands.map(command => command.control), [
      { kind: 'model', provider: kind, modelId: model },
      { kind: 'thinking', level: 'high' },
      { kind: 'source_archive', source: 'codex:parent', instruction: 'Review the patch' },
    ]);
  } finally { for (const agent of agents) agent.close(); await h.close(); }
});

test('an operator thread brief refused as busy is sent again once the model is in', async () => {
  const h = await harness(800, { launchSessions: true, localLaunchSessions: false });
  const host = await h.enroll(); const agents: FakeAgent[] = [];
  const connect = (localId: string, options: ConstructorParameters<typeof FakeAgent>[2], launchId?: string) => {
    const agent = new FakeAgent(host, randomUUID(), { advancedControls: true, ...options }); agents.push(agent);
    agent.summary = { ...agent.summary, cwd: '/work', localId, launchId }; return agent;
  };
  try {
    const parent = connect('claude:parent', {});
    const broker = connect('launcher', { launchSessions: true, namedLaunchSessions: true, headers: { 'x-starchoir-harnesses': 'agy' } });
    await until(() => parent.registered && broker.registered); await h.login();
    const session = h.app.inventory().sessions.find(row => row.runtime === parent.runtime)!;
    const id = randomUUID();
    assert.equal((await h.request('/api/threads/create', { id, session: session.id, mode: 'brief', harness: 'agy', model: 'agy/gemini-hydrogen', brief: 'Review the schedule' })).status, 202);
    await until(() => broker.commands.length === 1); broker.result(broker.commands[0]);
    const agy = connect(`agy:${randomUUID()}`, {}, id);
    agy.summary = { ...agy.summary, models: ['agy/gemini-neon', 'agy/gemini-hydrogen'] };
    await until(() => agy.commands.length === 1, 8000);
    assert.deepEqual(agy.commands[0].control, { kind: 'model', provider: 'agy', modelId: 'gemini-hydrogen' });
    agy.result(agy.commands[0]);
    await until(() => agy.commands.length === 2, 8000);
    assert.deepEqual(agy.commands[1].control, { kind: 'prompt', text: 'Review the schedule' });
    agy.result(agy.commands[1], 'rejected_busy');
    await until(() => agy.commands.length === 3, 8000);
    assert.deepEqual(agy.commands[2].control, { kind: 'prompt', text: 'Review the schedule' });
    agy.result(agy.commands[2]);
    await until(() => !h.app.store.db.prepare('SELECT 1 FROM thread_launches WHERE id=?').get(id), 4000);
  } finally { for (const agent of agents) agent.close(); await h.close(); }
});

test('agent thread startup resolves a renamed Antigravity model and never sends a brief on rejection', async () => {
  const h = await harness(4000, { launchSessions: true, localLaunchSessions: false });
  const host = await h.enroll(); const agents: FakeAgent[] = [];
  const parent = new AgentClient({ config: host, runtime: randomUUID(), peers: true,
    summary: () => ({ localId: 'parent', cwd: '/work', state: 'idle', pending: false }), execute: () => 'invoked', status() {} });
  const broker = new FakeAgent(host, randomUUID(), { launchSessions: true, advancedControls: true, namedLaunchSessions: true, headers: { 'x-starchoir-harnesses': 'agy' } });
  agents.push(broker); parent.start();
  try {
    await until(() => parent.isConnected && broker.registered); await h.login();
    assert.equal((await h.request('/api/peer-machines', { machine: host.machine, enabled: true })).status, 200);
    async function child(model: string) {
      const id = randomUUID(), expected = broker.commands.length + 1;
      const reply = await parent.peer({ method: 'thread_create', id, mode: 'brief', harness: 'agy', model, brief: 'Review the schedule' });
      assert.equal(reply.kind === 'thread' && reply.status, 'starting', JSON.stringify(reply));
      await until(() => broker.commands.length === expected); broker.result(broker.commands.at(-1)!);
      const agy = new FakeAgent(host, randomUUID(), { advancedControls: true, messageChannels: true }); agents.push(agy);
      agy.summary = { ...agy.summary, localId: `agy:${randomUUID()}`, launchId: id, model: 'agy/gemini-4-neon', models: ['agy/gemini-4-neon', 'agy/gemini-4-carbon'] };
      await until(() => agy.commands.length === 1, 8000);
      return { agy, id };
    }
    const { agy } = await child('agy/gemini-carbon');
    assert.deepEqual(agy.commands[0].control, { kind: 'model', provider: 'agy', modelId: 'gemini-4-carbon' });
    assert.equal(agy.commands.length, 1);
    agy.result(agy.commands[0]);
    await until(() => agy.commands.length === 2);
    assert.deepEqual(agy.commands[1].control, { kind: 'follow_up', text: 'Review the schedule' });
    assert.equal(agy.commands[1].peer?.sender.localId, 'parent');
    agy.result(agy.commands[1]);

    // A caller that names the model by its vendor (google/..., anthropic/...) reaches the harness's own catalog entry.
    const vendor = await child('google/gemini-4-neon');
    assert.deepEqual(vendor.agy.commands[0].control, { kind: 'model', provider: 'agy', modelId: 'gemini-4-neon' });
    vendor.agy.result(vendor.agy.commands[0]);
    await until(() => vendor.agy.commands.length === 2);
    assert.equal(vendor.agy.commands[1].control.kind, 'follow_up');
    vendor.agy.result(vendor.agy.commands[1]);

    // While an Antigravity session lists its models, an unknown name is refused before anything launches.
    const refused = await parent.peer({ method: 'thread_create', id: randomUUID(), mode: 'brief', harness: 'agy', model: 'google/gemini-4-neon-high', brief: 'x' });
    assert.equal(refused.kind === 'error' && refused.error, 'invalid');
    // With none connected the name cannot be checked up front, and the host's rejection still holds the brief back.
    for (const agent of agents.slice(1)) agent.close();
    await until(() => !h.app.inventory().sessions.some(row => row.status === 'online' && row.localId.startsWith('agy:')));
    const bad = await child('agy/missing');
    bad.agy.result(bad.agy.commands[0], 'rejected_model');
    const row = () => h.app.inventory().sessions.find(session => session.runtime === bad.agy.runtime);
    await until(() => row()?.thread?.startupModelError === 'agy/missing');
    assert.equal(bad.agy.commands.length, 1);
    assert.deepEqual({ ...h.app.store.db.prepare('SELECT applied,brief FROM thread_launches WHERE id=?').get(bad.id) }, { applied: 2, brief: 'Review the schedule' });
    const family = await parent.peer({ method: 'thread_family', startup: true });
    assert.equal(family.kind === 'family' && family.children.find(entry => entry.localId === bad.agy.summary.localId)?.startupModelError, 'agy/missing');
    // Acknowledging the failure clears the warning and leaves the held brief alone.
    assert.equal((await h.request('/api/threads', { action: 'dismiss_startup', session: row()!.id })).status, 200);
    assert.equal(row()?.thread?.startupModelError, undefined);
    assert.equal(h.app.store.db.prepare('SELECT applied FROM thread_launches WHERE id=?').get(bad.id)?.applied, 2);
  } finally { parent.stop(); for (const agent of agents) agent.close(); await h.close(); }
});

test('thread_create refuses a Pi model the machine does not list and returns the list', async () => {
  const h = await harness(4000, { launchSessions: true, localLaunchSessions: false });
  const host = await h.enroll();
  const parent = new AgentClient({ config: host, runtime: randomUUID(), peers: true,
    summary: () => ({ localId: 'parent', cwd: '/work', state: 'idle', pending: false, model: 'anthropic/claude-opus-5-5', models: ['anthropic/claude-opus-5-5', 'anthropic/claude-sonnet-5-5'] }), execute: () => 'invoked', status() {} });
  parent.start();
  try {
    await until(() => parent.isConnected); await h.login();
    assert.equal((await h.request('/api/peer-machines', { machine: host.machine, enabled: true })).status, 200);
    const reply = await parent.peer({ method: 'thread_create', id: randomUUID(), mode: 'brief', model: 'anthropic/claude-sonnet-5.5', brief: 'Review the schedule' });
    assert.deepEqual(reply, { kind: 'error', error: 'invalid', models: ['anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5'] });
    // A thinking level glued to the name is not a model.
    const suffixed = await parent.peer({ method: 'thread_create', id: randomUUID(), mode: 'brief', model: 'anthropic/claude-sonnet-5-5-high', brief: 'x' });
    assert.equal(suffixed.kind === 'error' && suffixed.error, 'invalid');
    // A Claude caller that leaves the harness out would apply the Pi model name to Claude.
    const claude = new AgentClient({ config: host, runtime: randomUUID(), peers: true,
      summary: () => ({ localId: `claude:${randomUUID()}`, cwd: '/work', state: 'idle', pending: false, model: 'claude/sonnet', models: ['claude/default', 'claude/sonnet'] }), execute: () => 'invoked', status() {} });
    claude.start();
    try {
      await until(() => claude.isConnected);
      const wrong = await claude.peer({ method: 'thread_create', id: randomUUID(), mode: 'brief', model: 'anthropic/claude-sonnet-5-5', brief: 'x' });
      assert.deepEqual(wrong, { kind: 'error', error: 'invalid', models: ['claude/sonnet', 'claude/default'] });
    } finally { claude.stop(); }
  } finally { parent.stop(); await h.close(); }
});
