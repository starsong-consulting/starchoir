import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { COMMAND_LEDGER_LIMIT, Store } from '../apps/coordinator/src/store.ts';
import { ReloadQueue, ReloadQueueError, type ReloadTarget } from '../apps/coordinator/src/reloads.ts';
import { FakeAgent, harness, sleep, temp, until } from '../packages/test-fixtures/fakes.ts';
import type { ReloadJob } from '../packages/protocol/src/reloads.ts';

function fixture() {
  const dir = temp(); let store = new Store(dir);
  const targets = new Map<string, ReloadTarget>(['a', 'b'].map(id => [id, { id, machine: 'machine', runtime: id, localId: id, seen: 1, connected: true, supported: true, ready: false }]));
  const sent: { session: string; id: string }[] = [];
  const build = () => new ReloadQueue(store, id => targets.get(id), (session, id, owner, kind = 'reload') => {
    sent.push({ session, id });
    store.db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, session, session, 1, kind, '', 0, Date.now(), Date.now() + 30000, 'accepted', id, owner);
    return { status: 'accepted' };
  });
  let queue = build();
  return { dir, targets, sent, get queue() { return queue; }, get store() { return store; }, result(status: string) { store.db.prepare('UPDATE commands SET status=? WHERE id=?').run(status, sent.at(-1)!.id); }, restart() { store.close(); store = new Store(dir); store.db.prepare("UPDATE commands SET status='uncertain' WHERE status='accepted'").run(); queue = build(); }, close() { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('coordinator reload batches are durable, idempotent, exact-runtime scoped and cancellable before dispatch', () => {
  const f = fixture();
  try {
    const id = randomUUID(); const jobs = f.queue.enqueue(id, ['a', 'b'], 'admin');
    assert.deepEqual(jobs.map(job => job.status), ['waiting', 'waiting']); assert.equal(f.sent.length, 0);
    assert.deepEqual(f.queue.enqueue(id, ['b', 'a'], 'admin'), jobs);
    assert.deepEqual(f.queue.enqueue(randomUUID(), ['a'], 'admin'), [jobs[0]]);
    assert.throws(() => f.queue.enqueue(id, ['a'], 'admin'), ReloadQueueError);
    assert.throws(() => f.queue.enqueue(id, ['a', 'b'], 'other'), ReloadQueueError);
    f.restart(); assert.equal(f.queue.list().length, 2);
    f.targets.get('a')!.ready = true; f.queue.tick(); assert.equal(f.sent.length, 1);
    assert.equal(f.queue.cancel([jobs[0].id], 'admin')[0].status, 'sending');
    f.queue.tick(); assert.equal(f.sent.length, 1);
    f.result('invoked'); f.queue.tick(); assert.equal(f.queue.list().find(job => job.id === jobs[0].id)!.status, 'invoked');
    assert.equal(f.queue.enqueue(id, ['a', 'b'], 'admin')[0].status, 'invoked'); assert.equal(f.sent.length, 1);
    assert.throws(() => f.queue.cancel([jobs[1].id], 'other'), ReloadQueueError);
    assert.equal(f.queue.cancel([jobs[1].id], 'admin')[0].status, 'cancelled');
    f.targets.get('b')!.ready = true; f.queue.tick(); assert.equal(f.sent.length, 1);
    const scoped = f.queue.enqueue(randomUUID(), ['b'], 'admin')[0];
    // A waiting job follows its conversation to a reconnected runtime instead of failing.
    f.targets.get('b')!.runtime = 'replacement'; f.result('rejected_busy'); f.queue.tick();
    assert.equal(f.queue.list().find(job => job.id === scoped.id)!.status, 'sending'); assert.equal(f.sent.length, 3);
  } finally { f.close(); }
});

test('reloads retry known busy rejections only after cooldown and fresh readiness, never replay uncertain dispatches', t => {
  let now = Date.now(); t.mock.method(Date, 'now', () => now);
  const f = fixture();
  try {
    f.targets.get('a')!.ready = true;
    const job = f.queue.enqueue(randomUUID(), ['a'], 'admin')[0]; assert.equal(f.sent.length, 1);
    f.result('rejected_busy'); f.queue.tick(); assert.equal(f.sent.length, 1);
    now += 59_000; f.targets.get('a')!.seen = now; f.queue.tick(); assert.equal(f.sent.length, 1);
    now += 1_001; f.queue.tick(); assert.equal(f.sent.length, 1);
    f.targets.get('a')!.seen = now; f.queue.tick(); assert.equal(f.sent.length, 2); assert.notEqual(f.sent[0].id, f.sent[1].id);
    f.restart(); f.targets.get('a')!.seen++; f.queue.tick();
    assert.equal(f.queue.list().find(row => row.id === job.id)!.status, 'uncertain'); assert.equal(f.sent.length, 2);
    f.queue.tick(); assert.equal(f.sent.length, 2);
    f.result('invoked'); f.queue.tick(); assert.equal(f.queue.list().find(row => row.id === job.id)!.status, 'invoked');
  } finally { f.close(); }
});

test('transient maintenance refusals age out without losing a current receipt or a direct command', t => {
  let now = Date.now(); t.mock.method(Date, 'now', () => now);
  const f = fixture();
  try {
    f.targets.get('a')!.ready = true; const job = f.queue.enqueue(randomUUID(), ['a'], 'admin')[0];
    for (let attempt = 0; attempt < 6; attempt++) {
      f.result('rejected_busy'); f.queue.tick(); now += 60_001; f.targets.get('a')!.seen = now; f.queue.tick();
    }
    assert.equal(f.sent.length, 7); assert.equal(f.queue.list().find(row => row.id === job.id)!.status, 'sending');
    f.result('rejected_busy'); // This refusal is still needed by the job after a restart.
    const direct = randomUUID();
    f.store.db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(direct, 'b', 'b', 1, 'reload', '', 0, now, now + 30_000, 'rejected_busy', direct, 'admin');
    f.store.prune(now + 2 * 3600_000);
    assert.deepEqual(new Set(f.store.db.prepare('SELECT id FROM commands').all().map(row => row.id)), new Set([direct, f.sent.at(-1)!.id]));
    f.queue.tick(); assert.equal(f.queue.list().find(row => row.id === job.id)!.status, 'waiting');
  } finally { f.close(); }
});

test('a crowded command ledger postpones deferred reloads and still accepts a browser prompt', async () => {
  const h = await harness(100); const agent = new FakeAgent(await h.enroll(), randomUUID(), { advancedControls: true });
  try {
    await until(() => agent.registered); await h.login();
    const session = h.app.inventory().sessions[0].id; const now = Date.now();
    h.app.store.db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<?)
      INSERT INTO commands SELECT 'prior-'||i,'old-session','old-runtime',i,'reload','',0,?,?,'rejected_busy','fixture','reload-job/admin' FROM n`).run(COMMAND_LEDGER_LIMIT - 1_000, now, now + 30_000);
    const queued = await h.request('/api/reloads', { id: randomUUID(), sessions: [session] });
    assert.equal(queued.status, 202); assert.equal((await queued.json() as { jobs: ReloadJob[] }).jobs[0].status, 'waiting');
    assert.equal(h.app.store.count('commands'), COMMAND_LEDGER_LIMIT - 1_000);
    const id = randomUUID();
    const response = await h.request('/api/control', { id, session, requestedAt: now, control: { kind: 'prompt', text: 'Still available' } });
    assert.equal(response.status, 202);
    await until(() => agent.commands.length === 1);
    assert.deepEqual(agent.commands[0].control, { kind: 'prompt', text: 'Still available' });
  } finally { agent.close(); await h.close(); }
});

test('reload HTTP scheduling requires control auth and waits for native queues and dialogs without a browser', async () => {
  const h = await harness(100); const config = await h.enroll();
  const agent = new FakeAgent(config, randomUUID(), { advancedControls: true, content: true });
  agent.summary.state = 'working'; agent.summary.pending = true;
  try {
    await until(() => agent.registered); agent.beat();
    const session = h.app.inventory().sessions[0].id;
    const request = { id: randomUUID(), sessions: [session] };
    assert.equal((await h.request('/api/reloads', request)).status, 401); await h.login();
    assert.equal((await h.request('/api/reloads/cancel', { ids: Array.from({ length: 1000 }, () => randomUUID()) })).status, 404);
    assert.equal((await h.request('/api/reloads', request, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await h.request('/api/reloads', { ...request, sessions: ['missing'] })).status, 409);
    const response = await h.request('/api/reloads', request); assert.equal(response.status, 202);
    const { jobs } = await response.json() as { jobs: { id: string; status: string }[] }; assert.equal(jobs[0].status, 'waiting');
    agent.summary.state = 'idle'; agent.beat(); await sleep(250); assert.equal(agent.commands.length, 0);
    agent.summary.pending = false; agent.summary.terminalUi = { kind: 'input', since: Date.now() }; agent.beat(); await sleep(250); assert.equal(agent.commands.length, 0);
    const question = { id: randomUUID(), questions: [{ question: 'Proceed?', header: 'Choice', multiSelect: false, options: [{ label: 'Yes', description: '' }, { label: 'No', description: '' }] }] };
    agent.send({ v: 1, type: 'question', request: question }); await until(() => !!h.app.inventory().sessions[0].question);
    delete agent.summary.terminalUi; agent.beat(); await sleep(250); assert.equal(agent.commands.length, 0);
    agent.send({ v: 1, type: 'question', request: null });
    await until(() => agent.commands.length === 1); assert.deepEqual(agent.commands[0].control, { kind: 'reload' });
    agent.result(agent.commands[0]); await until(() => h.app.inventory().reloads[0].status === 'invoked');
    assert.equal((await h.request('/api/reloads', request)).status, 202); await sleep(200); assert.equal(agent.commands.length, 1);
    agent.summary.state = 'working'; agent.beat(); await until(() => h.app.inventory().sessions[0].summary.state === 'working');
    const another = await h.request('/api/reloads', { id: randomUUID(), sessions: [session] });
    const pending = await another.json() as { jobs: { id: string }[] };
    const cancelled = await h.request('/api/reloads/cancel', { ids: [pending.jobs[0].id] }); assert.equal(cancelled.status, 200);
    agent.summary.state = 'idle'; agent.beat(); await sleep(250); assert.equal(agent.commands.length, 1);
  } finally { agent.close(); await h.close(); }
});


test('restart jobs require restart capability and dispatch a restart control', () => {
  const f = fixture();
  try {
    f.targets.get('a')!.restart = true;
    const id = randomUUID(); const jobs = f.queue.enqueue(id, ['a'], 'admin', 'restart'); assert.equal(jobs[0].kind, 'restart');
    f.targets.get('a')!.ready = true; f.queue.tick(); assert.equal(f.sent.length, 1);
    assert.equal((f.store.db.prepare('SELECT kind FROM commands WHERE id=?').get(f.sent[0].id) as { kind: string }).kind, 'restart');
    f.result('invoked'); f.queue.tick(); assert.equal(f.queue.list()[0].status, 'invoked');
  } finally { f.close(); }
});

test('maintenance batches reject unsupported actions and never substitute a pending restart for reload', () => {
  const f = fixture();
  try {
    f.targets.get('a')!.restart = true; f.targets.get('b')!.supported = false;
    assert.throws(() => f.queue.enqueue(randomUUID(), ['a', 'b'], 'admin'), ReloadQueueError);
    assert.throws(() => f.queue.enqueue(randomUUID(), ['b'], 'admin', 'restart'), ReloadQueueError);
    assert.equal(f.queue.list().length, 0);
    const restart = f.queue.enqueue(randomUUID(), ['a'], 'admin', 'restart')[0];
    assert.equal(restart.kind, 'restart'); assert.throws(() => f.queue.enqueue(randomUUID(), ['a'], 'admin', 'reload'), ReloadQueueError);
    assert.deepEqual(f.queue.list(), [restart]); assert.equal(f.sent.length, 0);
  } finally { f.close(); }
});

test('finished reload jobs stay in the database; the inventory lists a day and older pages load on demand', () => {
  const f = fixture();
  try {
    const now = Date.now(), day = 86_400_000;
    const put = (id: string, updated: number, status = 'invoked') => f.store.db.prepare('INSERT INTO reload_jobs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, 'machine/a/a', 'machine', 'a', 'a', 'admin', status, null, updated, updated, 1, 0, 'reload');
    put('00000000-0000-4000-8000-000000000001', now - 1000);
    for (let i = 0; i < 150; i++) put(`00000000-0000-4000-8000-${String(1000 + i).padStart(12, '0')}`, now - 2 * day - i * 1000);
    put('00000000-0000-4000-8000-000000000002', now - 200 * day, 'failed');
    f.store.prune(now);
    assert.deepEqual(f.queue.list().map(job => job.id), ['00000000-0000-4000-8000-000000000001']);
    const first = f.queue.older();
    assert.equal(first.jobs.length, 100); assert.equal(first.jobs[0].id, '00000000-0000-4000-8000-000000001000'); assert.ok(first.next);
    const second = f.queue.older(first.next!);
    assert.equal(second.jobs.length, 51); assert.equal(second.next, null);
    assert.equal(second.jobs.at(-1)!.id, '00000000-0000-4000-8000-000000000002');
    assert.equal(new Set([...first.jobs, ...second.jobs].map(job => job.id)).size, 151);
  } finally { f.close(); }
});
