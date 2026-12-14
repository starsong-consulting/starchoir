import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { Ledger } from '../packages/pi-extension/src/ledger.ts';
import { COMMAND_TTL } from '../packages/protocol/src/index.ts';
import { createCoordinator } from '../apps/coordinator/src/server.ts';
import { harness, temp, until } from '../packages/test-fixtures/fakes.ts';
test('exact-runtime ledger receipts recover an invoked result after a lost socket result without executing a prompt again', async () => {
  const dir = temp(); const ledger = new Ledger(join(dir, 'ledger')); const h = await harness(); const config = await h.enroll(); const runtime = randomUUID(); let executions = 0;
  const client = new AgentClient({ config, runtime, summary: () => ({ localId: 'session', cwd: '/work', state: 'idle', pending: false }), receipts: commands => ledger.receipts(runtime, commands), execute: frame => ledger.execute(frame, runtime, 'session', () => { executions++; return 'invoked'; }), status: () => {} });
  try {
    client.start(); await until(() => h.app.inventory().sessions.length === 1); const session = h.app.inventory().sessions[0].id; await h.login(); const id = randomUUID(); const at = Date.now();
    const frame = { v: 1 as const, type: 'command' as const, id, runtime, localId: 'session', seq: 1, issuedAt: at, expiresAt: at + COMMAND_TTL, control: { kind: 'steer' as const, text: 'sensitive prompt stays local' } };
    assert.equal(ledger.execute(frame, runtime, 'session', () => { executions++; return 'invoked'; }), 'invoked');
    h.app.store.db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, session, runtime, 1, 'steer', 'hash', 28, at, at + COMMAND_TTL, 'uncertain', 'request-hash', 'local-admin');
    const query = { commands: [{ id, session, created: at - 90_000 }] }; assert.equal((await h.request('/api/command-receipts', query, { Origin: 'https://evil.example' })).status, 403); const first = await (await h.request('/api/command-receipts', query)).json(); assert.equal(first.commands[0].status, 'uncertain');
    await until(() => (h.app.store.db.prepare('SELECT status FROM commands WHERE id=?').get(id) as { status: string }).status === 'invoked'); const recovered = await (await h.request('/api/command-receipts', query)).json(); assert.equal(recovered.commands[0].status, 'invoked'); assert.equal(recovered.commands[0].created, at); assert.equal(executions, 1); assert.doesNotMatch(JSON.stringify(recovered), /sensitive prompt/);
    const other = await (await h.request('/api/command-receipts', { commands: [{ id, session: 'different', created: at }] })).json(); assert.deepEqual(other.commands, [{ id, session: 'different', status: 'unknown' }]);
  } finally { client.stop(); await h.close(); ledger.close(); rmSync(dir, { recursive: true, force: true }); }
});
test('coordinator restart recovers a persisted agent receipt without replaying the accepted message', async () => {
  const dir = temp(); const runtime = randomUUID(); const ledger = new Ledger(join(dir, 'ledger')); const h = await harness(); const config = await h.enroll(); let executed = 0;
  const client = new AgentClient({ config, runtime, summary: () => ({ localId: 's', cwd: '/work', state: 'idle', pending: false }), receipts: commands => ledger.receipts(runtime, commands), execute: () => { executed++; return 'invoked'; }, status: () => {} });
  let restored: ReturnType<typeof createCoordinator> | undefined;
  try {
    client.start(); await until(() => h.app.inventory().sessions.length === 1); await h.login(); const session = h.app.inventory().sessions[0].id; const id = randomUUID(); const at = Date.now();
    const frame = { v: 1 as const, type: 'command' as const, id, runtime, localId: 's', seq: 1, issuedAt: at, expiresAt: at + COMMAND_TTL, control: { kind: 'follow_up' as const, text: 'existing queued work' } };
    assert.equal(ledger.execute(frame, runtime, 's', () => { executed++; return 'invoked'; }), 'invoked'); h.app.store.db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, session, runtime, 1, 'follow_up', 'hash', 20, at, at + COMMAND_TTL, 'accepted', 'request-hash', 'local-admin');
    const port = Number(new URL(h.origin).port); const stateDir = h.dir; client.stop(); await h.app.close();
    restored = createCoordinator({ dir: stateDir, origin: h.origin, port, heartbeatMs: 500 }); await restored.listen();
    assert.equal((restored.store.db.prepare('SELECT status FROM commands WHERE id=?').get(id) as { status: string }).status, 'uncertain'); client.start(); await until(() => restored!.inventory().sessions.some(row => row.id === session && row.controllable));
    const lookup = () => fetch(`${h.origin}/api/command-receipts`, { method: 'POST', headers: { Origin: h.origin, Cookie: h.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ commands: [{ id, session, created: at }] }) });
    assert.ok(['uncertain', 'invoked'].includes((await (await lookup()).json() as any).commands[0].status)); await until(() => (restored!.store.db.prepare('SELECT status FROM commands WHERE id=?').get(id) as { status: string }).status === 'invoked'); assert.equal((await (await lookup()).json() as any).commands[0].status, 'invoked'); assert.equal(executed, 1);
  } finally { client.stop(); if (restored) await restored.close(); ledger.close(); rmSync(h.dir, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); }
});
test('the coordinator resolves uncertain commands of every kind when the agent reconnects', async () => {
  const dir = temp(); const runtime = randomUUID(); const ledger = new Ledger(join(dir, 'ledger')); const h = await harness(); const config = await h.enroll(); let executed = 0;
  const client = new AgentClient({ config, runtime, summary: () => ({ localId: 's', cwd: '/work', state: 'idle', pending: false }), receipts: commands => ledger.receipts(runtime, commands), execute: () => { executed++; return 'invoked'; }, status: () => {} });
  const status = (id: string) => (h.app.store.db.prepare('SELECT status FROM commands WHERE id=?').get(id) as { status: string }).status;
  try {
    client.start(); await until(() => h.app.inventory().sessions.length === 1); const session = h.app.inventory().sessions[0].id; client.stop(); await until(() => !h.app.inventory().sessions[0].controllable);
    const at = Date.now(); const invoked = randomUUID(); const missing = randomUUID(); const old = randomUUID(); const insert = h.app.store.db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
    const frame = { v: 1 as const, type: 'command' as const, id: invoked, runtime, localId: 's', seq: 1, issuedAt: at, expiresAt: at + COMMAND_TTL, control: { kind: 'model' as const, provider: 'p', modelId: 'm' } };
    assert.equal(ledger.execute(frame, runtime, 's', () => 'invoked'), 'invoked');
    insert.run(invoked, session, runtime, 1, 'model', 'hash', 3, at, at + COMMAND_TTL, 'uncertain', 'request-hash', 'local-admin');
    insert.run(missing, session, runtime, 2, 'reload', 'hash', 0, at - COMMAND_TTL * 2, at - COMMAND_TTL, 'uncertain', 'request-hash', 'local-admin');
    insert.run(old, 'other/runtime/conversation', randomUUID(), 1, 'prompt', 'hash', 1, at - 2 * 3600_000, at - 2 * 3600_000 + COMMAND_TTL, 'uncertain', 'request-hash', 'local-admin');
    client.start(); await until(() => status(invoked) === 'invoked' && status(missing) === 'rejected_expired');
    assert.equal(executed, 0); assert.equal(status(old), 'uncertain');
    h.app.store.expire(); assert.equal(status(old), 'unconfirmed');
  } finally { client.stop(); await h.close(); ledger.close(); rmSync(dir, { recursive: true, force: true }); }
});
test('only a sufficiently old missing command within retention is safe to classify as never recorded', async () => {
  const h = await harness(); try { await h.login(); const id = randomUUID(); const session = 'machine/runtime/local';
    for (const [created, expected] of [[Date.now(), 'unknown'], [Date.now() - COMMAND_TTL - 6000, 'not_recorded'], [Date.now() - 90 * 86400_000, 'unknown']] as const) { const response = await h.request('/api/command-receipts', { commands: [{ id, session, created }] }); assert.equal((await response.json()).commands[0].status, expected); }
  } finally { await h.close(); }
});
test('a missing receipt cannot authorize old tabs to retry into a switching or retired session', async () => {
  const h = await harness();
  try {
    await h.login();
    const db = h.app.store.db;
    db.prepare(`INSERT INTO harness_switches(id,logical,source,destination,cwd,workspace,phase,reason,pointer,ending,switched,hold) VALUES(?,?,?,?,?,?,'waiting','',?,?,0,0)`)
      .run(randomUUID(), 'old', 'old', 'new', '/work', 'default', randomUUID(), randomUUID());
    const commands = ['old', 'new'].map(session => ({ session, id: randomUUID(), created: Date.now() - COMMAND_TTL - 6000 }));
    const receipts = async () => (await (await h.request('/api/command-receipts', { commands })).json()).commands.map((c: any) => c.status);
    assert.deepEqual(await receipts(), ['unknown', 'unknown']);
    db.prepare("UPDATE harness_switches SET phase='complete',switched=1").run();
    assert.deepEqual(await receipts(), ['unknown', 'not_recorded']);
  } finally { await h.close(); }
});
test('missing and reserved-only ledger records remain uncertain and never trigger replay', async () => {
  const dir = temp(); const ledger = new Ledger(dir); const h = await harness(); const config = await h.enroll(); const runtime = randomUUID(); let executed = 0; const client = new AgentClient({ config, runtime, summary: () => ({ localId: 's', cwd: '/work', state: 'idle', pending: false }), receipts: commands => ledger.receipts(runtime, commands), execute: () => { executed++; return 'invoked'; }, status: () => {} });
  try {
    client.start(); await until(() => h.app.inventory().sessions.length === 1); await h.login(); const session = h.app.inventory().sessions[0].id; const at = Date.now(); const id = randomUUID();
    h.app.store.db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, session, runtime, 1, 'follow_up', 'hash', 1, at, at + COMMAND_TTL, 'uncertain', 'req', 'local-admin');
    for (let i = 0; i < 2; i++) { await h.request('/api/command-receipts', { commands: [{ id, session, created: at }] }); await new Promise(resolve => setTimeout(resolve, 30)); }
    assert.equal((h.app.store.db.prepare('SELECT status FROM commands WHERE id=?').get(id) as { status: string }).status, 'uncertain'); assert.equal(executed, 0);
    assert.deepEqual(ledger.receipts(runtime, [{ id, seq: 1 }]), []); assert.deepEqual(ledger.receipts(randomUUID(), [{ id, seq: 1 }]), []);
  } finally { client.stop(); await h.close(); ledger.close(); rmSync(dir, { recursive: true, force: true }); }
});
