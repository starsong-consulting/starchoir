import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/coordinator/src/store.ts';
import { SessionRecency } from '../apps/coordinator/src/session-recency.ts';
import { FakeAgent, harness, sleep, temp, until } from '../packages/test-fixtures/fakes.ts';
import type { ContentRow, Summary } from '../packages/protocol/src/index.ts';
const summary = (state: Summary['state'] = 'idle', pending = false): Summary => ({ localId: 'conversation', cwd: '/work', createdAt: 10, state, pending });
const message = (role: 'user' | 'assistant' | 'custom', at: number): Extract<ContentRow, { kind: 'message' }> => ({ id: randomUUID(), kind: 'message', role, messageAt: at, text: 'fixture text', state: 'complete', truncated: false });

test('coordinator completion recency survives restart and runtime replacement without heartbeat promotion', () => {
  const dir = temp(); let store = new Store(dir);
  try {
    let order = new SessionRecency(store); order.observe('machine', summary(), false, 20); assert.equal(order.at('machine', summary()), 10);
    order.observe('machine', summary('working'), false, 30); order.observe('machine', summary('working'), true, 40); assert.equal(order.at('machine', summary()), 40);
    order.observe('machine', summary(), false, 50); assert.equal(order.at('machine', summary()), 40); store.close(); store = new Store(dir); order = new SessionRecency(store);
    order.observe('machine', summary(), false, 5000); assert.equal(order.at('machine', summary()), 40); order.register('machine', summary()); assert.equal(order.at('machine', summary()), 40); assert.equal(order.at('other-machine', summary()), 10);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('only completed nonempty assistant responses outside a running turn advance message recency', () => {
  const dir = temp(); const store = new Store(dir); const order = new SessionRecency(store);
  try {
    order.register('machine', summary('working')); order.message('machine', summary(), message('user', 100), false, 100); order.message('machine', summary(), message('custom', 200), true, 200); assert.equal(order.at('machine', summary()), 10);
    order.message('machine', summary(), { ...message('assistant', 30), state: 'streaming' }, false, 300); assert.equal(order.at('machine', summary()), 10);
    order.message('machine', summary('working'), message('assistant', 30), false, 350); order.message('machine', summary('compacting'), message('assistant', 30), false, 360); assert.equal(order.at('machine', summary()), 10);
    order.message('machine', summary(), message('assistant', 30), false, 400); assert.equal(order.at('machine', summary()), 400);
    order.message('machine', summary(), { ...message('assistant', 500), text: '  ' }, false, 500); order.message('machine', summary(), message('assistant', 40), true, 9000); assert.equal(order.at('machine', summary()), 400);
    order.observe('machine', summary('working'), true, 600); order.observe('machine', summary(), false, 700); assert.equal(order.at('machine', summary()), 600);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('waiting for input and completed compaction promote, but answering, run starts and repeated states do not', () => {
  const dir = temp(); const store = new Store(dir); const order = new SessionRecency(store);
  try {
    order.register('machine', summary()); order.start('machine', summary()); assert.equal(order.at('machine', summary()), 10);
    order.milestone('machine', summary('working'), 'waiting_for_user', 20); order.observe('machine', summary('waiting_for_user'), false, 30); order.milestone('machine', summary('waiting_for_user'), 'waiting_for_user', 40); assert.equal(order.at('machine', summary()), 20);
    order.observe('machine', summary(), false, 50); assert.equal(order.at('machine', summary()), 20);
    order.observe('machine', summary('working'), false, 60); order.observe('machine', summary('compacting'), false, 70); assert.equal(order.at('machine', summary()), 20);
    order.observe('machine', summary('working'), false, 80); assert.equal(order.at('machine', summary()), 80); order.milestone('machine', summary('working'), 'compacted', 90); order.observe('machine', summary('working'), false, 100); assert.equal(order.at('machine', summary()), 90);
    order.observe('machine', summary(), false, 110); assert.equal(order.at('machine', summary()), 110);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('cancelled queues do not look like completed turns and authoritative settlement wins over idle acknowledgment', () => {
  const dir = temp(); const store = new Store(dir); const order = new SessionRecency(store);
  try {
    order.register('machine', summary()); order.observe('machine', summary('idle', true), false, 20); order.observe('machine', summary(), false, 30); assert.equal(order.at('machine', summary()), 10);
    order.start('machine', summary()); order.observe('machine', summary('working', true), false, 40); order.observe('machine', summary('working', true), true, 50); assert.equal(order.at('machine', summary()), 50);
    order.observe('machine', summary(), false, 60); assert.equal(order.at('machine', summary()), 50); order.observe('machine', summary('working'), false, 70); order.observe('machine', summary(), false, 80); assert.equal(order.at('machine', summary()), 80);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('startup restores completed assistant history and ignores newer user messages and alerts', () => {
  const dir = temp(); let store = new Store(dir);
  try {
    const order = new SessionRecency(store); order.register('machine', summary()); store.saveLineage('machine/conversation', JSON.stringify([{ at: 9000, history: true, row: message('assistant', 300) }, { at: 10000, history: true, row: message('user', 10000) }, { at: 20000, history: true, row: message('custom', 20000) }]));
    store.close(); store = new Store(dir); const restored = new SessionRecency(store); assert.equal(restored.at('machine', summary()), 300); restored.register('machine', summary('working')); restored.register('machine', summary()); assert.equal(restored.at('machine', summary()), 300);
    assert.equal((store.db.prepare('SELECT entry FROM session_recency').get() as { entry: string }).entry.includes('fixture text'), false);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('live inventory ignores passive history, peer deliveries and mid-run responses but promotes reported dashboard sends, settled runs and waiting', async () => {
  const h = await harness(5000); const config = await h.enroll(); const agent = new FakeAgent(config, randomUUID(), { content: true, autoHeartbeat: false }); agent.summary.createdAt = 1;
  try {
    await until(() => agent.registered); const session = h.app.inventory().sessions[0].id; const at = () => h.app.inventory().sessions[0].orderAt;
    agent.content(1, message('user', 100), { history: true, at: 100 }); await until(() => h.app.inventory().sessions[0].content?.rowCount === 1); assert.equal(at(), 1);
    agent.summary.state = 'working'; agent.beat(); agent.send({ v: 1, type: 'event', event: 'run_started' }); await until(() => h.app.inventory().sessions[0].activity.length === 1); assert.equal(at(), 1);
    const provenance = { source: 'intercom' as const, origin: 'agent' as const, trust: 'local-extension' as const, sender: { id: 'peer', name: 'Peer' } };
    agent.content(2, { ...message('user', 200), provenance }); agent.content(3, message('assistant', 30), { at: 300 }); await until(() => h.app.inventory().sessions[0].content?.rowCount === 3); assert.equal(at(), 1);
    agent.summary.state = 'waiting_for_user'; agent.beat(); await until(() => at() > 1); const paused = at(); agent.send({ v: 1, type: 'event', event: 'waiting_for_user' }); agent.send({ v: 1, type: 'event', event: 'user_ready' }); agent.summary.state = 'idle'; agent.beat(); await until(() => h.app.inventory().sessions[0].summary.state === 'idle'); assert.equal(at(), paused);
    await h.login(); for (const kind of ['prompt', 'steer', 'follow_up'] as const) { const id = randomUUID(); const before = at(); const response = await h.request('/api/control', { id, session, requestedAt: Date.now(), control: { kind, text: 'fixture input' } }); assert.equal(response.status, 202); await until(() => agent.commands.some(c => c.id === id)); const command = agent.commands.find(c => c.id === id)!; agent.result(command); await until(() => h.app.inventory().commands.some(c => c.id === command.id && c.status === 'invoked')); assert.equal(at(), before);
      // The dashboard reports the send when the user switches away, so the sidebar does not reorder mid-work.
      assert.equal((await h.request('/api/session-touch', { session })).status, 200); await until(() => at() > before); }
    const touched = at(); await sleep(10); agent.send({ v: 1, type: 'event', event: 'run_settled' }); await until(() => at() > touched); const finished = at(); agent.beat(); await sleep(20); assert.ok(at() >= finished);
  } finally { agent.close(); await h.close(); }
});
