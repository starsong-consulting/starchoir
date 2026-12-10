import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { attach, recordRequest } from './fixtures/conversation-records.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';

test('deleting an offline conversation removes all its coordinator records but not another conversation', async () => {
  const h = await harness(); const config = await h.enroll(); const agent = new FakeAgent(config,randomUUID(),{records:true}); let second: FakeAgent | undefined;
  try {
    await h.login(); await until(() => agent.registered);
    const id = h.app.inventory().sessions[0].id;
    assert.equal((await recordRequest(agent,attach)).kind,'records');
    const active = await h.request('/api/session/delete', { session: id }); assert.equal(active.status, 409);
    agent.close(); await until(() => h.app.inventory().sessions[0].status === 'offline');
    second = new FakeAgent(config); await until(() => second!.registered);
    const sessions = h.app.inventory().sessions; assert.equal(sessions.length, 2);
    assert.equal((await h.request('/api/session/delete', { session: id })).status, 409);
    second.close(); await until(() => h.app.inventory().sessions.every(row => row.status === 'offline'));
    const db = h.app.store.db; const row = db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(id) as { machine: string; localId: string };
    const other = 'other-session'; const runtime = randomUUID();
    db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)').run(other, row.machine, runtime, 'other-local', '{}', Date.now(), 'offline');
    const command = randomUUID(); const keepCommand = randomUUID(); const job = randomUUID(); const keepJob = randomUUID(); const batch = randomUUID();
    const insertCommand = db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
    insertCommand.run(command, id, agent.runtime, 1, 'abort', 'hash', 0, Date.now(), Date.now() + 30000, 'uncertain', 'hash', 'owner');
    insertCommand.run(keepCommand, other, runtime, 1, 'abort', 'hash', 0, Date.now(), Date.now() + 30000, 'uncertain', 'hash', 'owner');
    db.prepare('INSERT INTO peer_routes VALUES (?,?,?,?,?)').run(command, id, other, 'thread', null);
    const prunedId = `${row.machine}/${randomUUID()}/${row.localId}`; const prunedCommand = randomUUID(); const prunedRoute = randomUUID(); const keepRoute = keepCommand; // Periodic pruning removes routes without a matching command.
    insertCommand.run(prunedCommand, prunedId, randomUUID(), 1, 'follow_up', 'hash', 0, Date.now(), Date.now() + 30000, 'rejected_offline', 'hash', 'owner');
    db.prepare('INSERT INTO peer_routes VALUES (?,?,?,?,?)').run(prunedRoute, prunedId, other, 'thread', null);
    db.prepare('INSERT INTO peer_routes VALUES (?,?,?,?,?)').run(randomUUID(), other, prunedId, 'thread', null);
    db.prepare('INSERT INTO peer_routes VALUES (?,?,?,?,?)').run(keepRoute, `${row.machine}/${randomUUID()}/other-local`, other, 'thread', null);
    db.prepare('INSERT INTO native_approval_attempts VALUES (?,?,?)').run(id, 'question', 1);
    const insertJob = db.prepare('INSERT INTO reload_jobs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
    insertJob.run(job, id, row.machine, agent.runtime, row.localId, 'owner', 'waiting', null, Date.now(), Date.now(), 0, 0, 'reload');
    insertJob.run(keepJob, other, row.machine, runtime, 'other-local', 'owner', 'waiting', null, Date.now(), Date.now(), 0, 0, 'reload');
    db.prepare('INSERT INTO reload_batches VALUES (?,?,?,?,?)').run(batch, 'owner', 'hash', JSON.stringify([job, keepJob]), Date.now());
    db.prepare('INSERT INTO content_lineage VALUES (?,?,?) ON CONFLICT(lineage) DO UPDATE SET rows=excluded.rows').run(`${row.machine}/${row.localId}`, 1, '[]');
    db.prepare('INSERT INTO content_tool_lineage VALUES (?,?,?) ON CONFLICT(lineage) DO UPDATE SET rows=excluded.rows').run(`${row.machine}/${row.localId}`, 1, '[]');
    db.prepare('INSERT INTO resume_tmux_names VALUES (?,?,?)').run(row.machine, row.localId, 'tmux');
    db.prepare('INSERT INTO labels VALUES (?,?,?,?)').run('label', 'Label', '#ffffff', 1);
    db.prepare('INSERT INTO conversation_labels VALUES (?,?,?)').run(row.machine, row.localId, 'label');
    const labelVersion = (db.prepare('SELECT version FROM labels_clock WHERE id=1').get() as { version: number }).version;
    db.prepare('INSERT INTO launches VALUES (?,?,?,?,?)').run(command, 'hash', 'tmux', Date.now(), 'uncertain');
    db.prepare('INSERT INTO launch_labels VALUES (?,?,?,?)').run(command, row.machine, 'label', 1);
    db.prepare('INSERT INTO migrations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run('migration', 'hash', JSON.stringify({ session: id }), agent.runtime, other, runtime, 'transferring', null, 0, null, Date.now(), Date.now(), 'owner');
    assert.equal((await h.request('/api/session/delete', { session: id })).status, 409);
    assert.equal((db.prepare('SELECT count(*) AS n FROM commands WHERE id=?').get(command) as { n: number }).n, 1);
    assert.equal((db.prepare('SELECT count(*) AS n FROM conversation_labels').get() as { n: number }).n, 1);
    db.prepare("UPDATE migrations SET status='uncertain'").run();
    const response = await h.request('/api/session/delete', { session: id }); assert.equal(response.status, 200);
    const inventory = await response.json() as { sessions: { id: string }[] }; assert.deepEqual(inventory.sessions.map(item => item.id), [other]);
    for (const table of ['conversation_records', 'content_lineage', 'content_tool_lineage', 'session_recency', 'resume_tmux_names', 'conversation_labels', 'native_approval_attempts', 'migrations']) assert.equal((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n, 0, table);
    assert.deepEqual(db.prepare('SELECT id FROM peer_routes').all().map(row => row.id), [keepRoute]);
    assert.equal(db.prepare('SELECT id FROM commands WHERE id=?').get(prunedCommand), undefined);
    assert.equal((db.prepare('SELECT count(*) AS n FROM sessions').get() as { n: number }).n, 1);
    assert.equal((db.prepare('SELECT version FROM labels_clock WHERE id=1').get() as { version: number }).version, labelVersion + 1);
    assert.equal((db.prepare('SELECT count(*) AS n FROM launches').get() as { n: number }).n, 0);
    assert.equal((db.prepare('SELECT count(*) AS n FROM launch_labels').get() as { n: number }).n, 0);
    assert.equal((db.prepare('SELECT count(*) AS n FROM commands WHERE id=?').get(command) as { n: number }).n, 0);
    assert.equal((db.prepare('SELECT count(*) AS n FROM commands WHERE id=?').get(keepCommand) as { n: number }).n, 1);
    assert.deepEqual(JSON.parse((db.prepare('SELECT jobs FROM reload_batches WHERE id=?').get(batch) as { jobs: string }).jobs), [keepJob]);
    assert.equal((await h.request('/api/session/delete', { session: id })).status, 404);
    second = new FakeAgent(config); await until(() => second!.registered);
    const reappeared = h.app.inventory().sessions.find(item => item.localId === row.localId);
    assert.ok(reappeared); assert.equal(reappeared.content?.rowCount ?? 0, 0);
  } finally { agent.close(); second?.close(); await h.close(); }
});

test('deletion requires authenticated administrator and exact same origin', async () => {
  const h = await harness(); const agent = new FakeAgent(await h.enroll());
  try {
    await until(() => agent.registered); const id = h.app.inventory().sessions[0].id;
    assert.equal((await h.request('/api/session/delete', { session: id })).status, 401);
    await h.login(); assert.equal((await h.request('/api/session/delete', { session: id }, { Origin: 'https://attacker.example' })).status, 403);
  } finally { agent.close(); await h.close(); }
});
