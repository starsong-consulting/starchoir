import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { createCoordinator } from '../apps/coordinator/src/server.ts';
import { Store } from '../apps/coordinator/src/store.ts';
import { FakeAgent, harness, until, sleep, temp } from '../packages/test-fixtures/fakes.ts';

test('fresh challenge rejects replay; registered agents discard out-of-scope and malformed frames', async () => {
  const h = await harness(500); const config = await h.enroll(); const agents: FakeAgent[] = [];
  try {
    await h.login(); const a = new FakeAgent(config); agents.push(a); await until(() => a.registered);
    const duplicate = new FakeAgent(config, a.runtime); agents.push(duplicate); await until(() => duplicate.closed); assert.equal(duplicate.registered, false);
    const replay = new FakeAgent(config, a.runtime, { signatureOverride: a.signature }); agents.push(replay); await until(() => replay.closed); assert.equal(replay.registered, false);
    const target = h.app.inventory().sessions[0].id;
    const old = await h.request('/api/control', { id: randomUUID(), session: target, requestedAt: Date.now() - 60000, control: { kind: 'abort' } }); assert.notEqual(old.status, 409);
    for (let i = 0; i < 120; i++) a.send({ v: 1, type: 'event', event: 'tool_started' });
    await until(() => h.app.inventory().sessions[0].activity.length === 100);
    a.send({ v: 1, type: 'heartbeat', summary: { ...a.summary, localId: 'wrong-session' } });
    a.summary = { ...a.summary, name: 'Valid heartbeat' }; a.beat();
    await until(() => h.app.inventory().sessions.find(row => row.runtime === a.runtime)?.summary.name === 'Valid heartbeat');
    assert.equal(a.closed, false); assert.equal(h.app.inventory().sessions.find(row => row.runtime === a.runtime)?.localId, 'same-local-session');
    const oversized = new FakeAgent(config); agents.push(oversized); await until(() => oversized.registered); oversized.ws.send('x'.repeat(32769)); oversized.send({ v: 1, type: 'event', event: 'tool_started' }); await until(() => h.app.inventory().sessions.find(row => row.runtime === oversized.runtime)!.activity.length > 0); assert.equal(oversized.closed, false);
    const malformed = new FakeAgent(config); agents.push(malformed); await until(() => malformed.registered); malformed.ws.send('{'); malformed.send({ v: 1, type: 'event', event: 'tool_started' }); await until(() => h.app.inventory().sessions.find(row => row.runtime === malformed.runtime)!.activity.length > 0); assert.equal(malformed.closed, false);
    assert.equal((await h.request('/api/control', { huge: 'x'.repeat(16 * 1024 * 1024 + 1) })).status, 413);
    const hostStatus = await new Promise<number | undefined>(resolve => { const req = httpRequest(h.origin + '/api/inventory', { headers: { Host: 'attacker.example', Origin: h.origin, Cookie: h.cookie } }, res => { res.resume(); resolve(res.statusCode); }); req.end(); });
    assert.equal(hostStatus, 403);
  } finally { agents.forEach(a => a.close()); await h.close(); }
});
test('restart preserves command audit and logins, expires them on time, and does not dispatch uncertain work', async () => {
  const h = await harness(500); const config = await h.enroll(); const a = new FakeAgent(config); let restarted: ReturnType<typeof createCoordinator> | undefined; let b: FakeAgent | undefined; let originalClosed = false;
  try {
    await h.login(); await until(() => a.registered);
    assert.throws(() => createCoordinator({ dir: h.dir, origin: h.origin, port: 0 }));
    const session = h.app.inventory().sessions[0].id; const id = randomUUID();
    await h.request('/api/control', { id, session, requestedAt: Date.now(), control: { kind: 'prompt', text: 'RESTART_SECRET' } }); await until(() => a.commands.length === 1);
    const cli = new Store(h.dir); assert.equal((cli.db.prepare('SELECT status FROM commands WHERE id=?').get(id) as { status: string }).status, 'accepted'); cli.close();
    await h.app.close(); originalClosed = true;
    restarted = createCoordinator({ dir: h.dir, origin: h.origin, port: Number(new URL(h.origin).port), heartbeatMs: 500 }); await restarted.listen();
    // Browser logins are persisted, so restarting the coordinator does not sign the user out.
    assert.equal((await h.request('/api/inventory')).status, 200);
    restarted.store.db.prepare('UPDATE browser_sessions SET expires=?').run(Date.now() - 1);
    assert.equal((await h.request('/api/inventory')).status, 401);
    assert.equal(restarted.inventory().commands.find(c => c.id === id)?.status, 'uncertain');
    b = new FakeAgent(config, a.runtime); await until(() => b!.registered); await sleep(30); assert.equal(b.commands.length, 0); assert.equal(restarted.inventory().sessions.length, 1);
    assert.equal(JSON.stringify(restarted.store.db.prepare('SELECT * FROM commands').all()).includes('RESTART_SECRET'), false);
  } finally { a.close(); b?.close(); if (restarted) await restarted.close(); if (!originalClosed) await h.app.close(); rmSync(h.dir, { recursive: true, force: true }); }
});
test('retention removes old offline metadata and rejects expired enrollment capabilities', () => {
  const dir = temp(); const store = new Store(dir);
  try {
    const tokenFile = join(dir, 'token'); store.enrollmentToken(tokenFile); const token = readFileSync(tokenFile, 'utf8').trim();
    store.db.prepare('UPDATE enrollments SET expires=0').run(); assert.throws(() => store.enroll(token, 'expired', 'unused'));
    const old = Date.now() - 91 * 86400_000;
    store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)').run('old', 'machine', 'runtime', 'local', '{}', old, 'offline');
    store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)').run('online', 'machine', 'live', 'local', '{}', old, 'online');
    store.db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run('old', 'old', 'runtime', 1, 'abort', 'hash', 0, old, old + 30000, 'uncertain', 'hash', 'local-admin');
    store.prune(); assert.equal(store.count('sessions'), 1); assert.equal(store.count('commands'), 0); assert.equal(store.count('enrollments'), 0);
  } finally { store.close(); rmSync(dir, { recursive: true }); }
});
