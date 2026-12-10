import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { CoordinatorLink, fixedLookup } from '../packages/coordinator-link/src/bridge.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';
import type { Command } from '../packages/protocol/src/index.ts';

test('a pinned link address supports Node lookup modes and rejects hostnames', () => {
  assert.throws(() => fixedLookup('hostname.example'));
  const lookup = fixedLookup('100.64.0.10');
  lookup('peer.example', { family: 0, hints: 0, all: true }, (error, addresses) => { assert.equal(error, null); assert.deepEqual(addresses, [{ address: '100.64.0.10', family: 4 }]); });
  lookup('peer.example', { family: 0, hints: 0, all: false }, (error, address, family) => { assert.equal(error, null); assert.equal(address, '100.64.0.10'); assert.equal(family, 4); });
});

test('paired coordinators relay only opted-in session discovery and bounded messages, with scoped replies', async () => {
  const a = await harness(); const b = await harness(); const dir = mkdtempSync(join(tmpdir(), 'starchoir-link-')); const ac = await a.enroll('bridge A'); const bc = await b.enroll('bridge B'); const sourceConfig = await a.enroll('source'); const targetConfig = await b.enroll('target'); const privateConfig = await b.enroll('private');
  assert.equal((await a.request('/api/linked-sessions')).status, 401); assert.equal((await a.request('/api/linked-bridge', { machine: ac.machine, enabled: true, origin: 'https://b.example' })).status, 401);
  await a.login(); await b.login(); assert.equal((await a.request('/api/linked-bridge', { machine: ac.machine, enabled: true, origin: 'http://b.example' })).status, 400); for (const [h, configs] of [[a, [ac, sourceConfig]], [b, [bc, targetConfig]]] as const) for (const config of configs) assert.equal((await h.request('/api/peer-machines', { machine: config.machine, enabled: true })).status, 200);
  assert.equal((await b.request('/api/linked-bridge', { machine: bc.machine, enabled: true, origin: 'https://a.example' })).status, 200);
  assert.equal((await b.request('/api/peer-machines', { machine: privateConfig.machine, enabled: true })).status, 200);
  assert.equal((await b.request('/api/service-conversation', { machine: privateConfig.machine, localId: 'hidden', hidden: true })).status, 200);
  const received: Command[] = []; const targetReceived: Command[] = []; const connected = new Set<string>();
  const client = (config: typeof ac, localId: string, out: Command[]) => new AgentClient({ config, runtime: randomUUID(), peers: true, messageChannels: true, summary: () => ({ localId, cwd: '/PRIVATE/workspace', name: localId, state: 'idle', pending: false }), execute: frame => { out.push(frame); return 'invoked'; }, status: status => { if (status.startsWith('connected')) connected.add(config.machine); } });
  const source = client(sourceConfig, 'source', received); const target = client(targetConfig, 'target', targetReceived); const hidden = client(privateConfig, 'hidden', []); const link = new CoordinatorLink([ac, bc], ['A', 'B'], dir, undefined, [null, null], ['https://a.example', 'https://b.example']);
  try {
    source.start(); target.start(); hidden.start(); link.start(); await until(() => connected.size === 3 && a.app.inventory().sessions.some(s => s.machine === ac.machine && s.status === 'online') && !!b.app.store.db.prepare("SELECT 1 FROM sessions WHERE machine=? AND status='online'").get(bc.machine));
    let visible = await (await a.request('/api/linked-sessions')).json() as { links: unknown[] }; assert.equal(visible.links.length, 0);
    assert.equal((await a.request('/api/linked-bridge', { machine: ac.machine, enabled: true, origin: 'https://wrong.example' })).status, 200);
    visible = await (await a.request('/api/linked-sessions')).json() as { links: unknown[] }; assert.equal(visible.links.length, 0);
    assert.equal((await a.request('/api/linked-bridge', { machine: ac.machine, enabled: true, origin: 'https://b.example' })).status, 200);
    const approved = await (await a.request('/api/linked-sessions')).json() as { links: { origin: string; result: { entries: { machine: string }[] } }[] }; assert.equal(approved.links[0].origin, 'https://b.example'); assert.deepEqual(approved.links[0].result.entries.map(entry => entry.machine), [targetConfig.machine]);
    const local = await source.peer({ method: 'sessions', offset: 0 }); assert.equal(local.kind, 'sessions'); if (local.kind !== 'sessions') throw Error('no bridge'); const bridge = local.entries.find(entry => entry.machine === ac.machine)!; assert.ok(bridge);
    const sendBridge = (text: string) => source.peer({ method: 'send', id: randomUUID(), session: bridge.session, runtime: bridge.runtime, localId: bridge.localId, text, mode: 'follow_up', requestedAt: Date.now() });
    await sendBridge(JSON.stringify({ op: 'send', session: 'x', runtime: randomUUID(), localId: 'x', text: 'bad', mode: 'steer' })); await until(() => received.length >= 1); const invalid = JSON.parse((received.shift()!.control as { text: string }).text); assert.equal(invalid.error, 'invalid_request'); assert.match(invalid.help, /sessions/);
    await sendBridge(JSON.stringify({ op: 'sessions' })); await until(() => received.length >= 1); const inventory = JSON.parse((received[0].control as { text: string }).text); assert.equal(inventory.kind, 'sessions'); assert.equal(inventory.entries.length, 1); assert.equal(inventory.entries[0].machine, targetConfig.machine); assert.ok(!JSON.stringify(inventory).includes('PRIVATE')); assert.ok(!JSON.stringify(inventory).includes(privateConfig.machine));
    const remote = inventory.entries[0]; await sendBridge(JSON.stringify({ op: 'send', session: remote.session, runtime: remote.runtime, localId: remote.localId, text: 'Authorized nonsecret request' })); await until(() => targetReceived.length === 1 && received.length >= 2); assert.match((targetReceived[0].control as { text: string }).text, /Authorized nonsecret request/); const delivered = JSON.parse((received[1].control as { text: string }).text); assert.equal(delivered.kind, 'message');
    await target.peer({ method: 'reply', id: randomUUID(), replyTo: targetReceived[0].peer!.id, text: 'Task result', mode: 'follow_up', requestedAt: Date.now() }); await until(() => received.length >= 3); assert.equal((received[2].control as { text: string }).text, 'Task result');
    const routeDb = new DatabaseSync(join(dir, 'routes.sqlite'), { readOnly: true }); try { assert.ok(!JSON.stringify(routeDb.prepare('SELECT * FROM routes').all()).includes('Authorized nonsecret request')); } finally { routeDb.close(); }
    await sendBridge(JSON.stringify({ op: 'status', id: delivered.id })); await until(() => received.length >= 4); assert.equal(JSON.parse((received[3].control as { text: string }).text).id, delivered.id);
    // A runtime from before a reload still reaches the conversation, as does machine + localId alone.
    await sendBridge(JSON.stringify({ op: 'send', session: remote.session, runtime: randomUUID(), localId: remote.localId, text: 'Stale runtime' })); await until(() => received.length >= 5 && targetReceived.length === 2); assert.notEqual(JSON.parse((received[4].control as { text: string }).text).status, 'rejected_scope');
    await sendBridge(JSON.stringify({ op: 'send', machine: remote.machine, localId: remote.localId, text: 'Stable address' })); await until(() => received.length >= 6 && targetReceived.length === 3);
    await b.request('/api/peer-machines', { machine: targetConfig.machine, enabled: false }); await sendBridge(JSON.stringify({ op: 'sessions' })); await until(() => received.length >= 7); assert.deepEqual(JSON.parse((received[6].control as { text: string }).text).entries, []);
  } finally { link.stop(); source.stop(); target.stop(); hidden.stop(); await a.close(); await b.close(); rmSync(dir, { recursive: true, force: true }); }
});
