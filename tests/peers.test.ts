import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { coordinatorPeers, peerListener, peerTools } from '../packages/pi-extension/src/peers.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Command } from '../packages/protocol/src/index.ts';

test('peer discovery and messages require administrator opt-in on both machines and retain native audit/dedup/scope', async () => {
  const h = await harness(); const configs = await Promise.all(['source', 'target', 'private'].map(label => h.enroll(label))); const connected = new Set<string>(); const received: Command[] = [];
  const clients = configs.map((config, index) => new AgentClient({ config, runtime: randomUUID(), peers: true, messageChannels: true, summary: () => ({ localId: 'local-' + index, cwd: '/SECRET/workspace/' + index, name: 'Session ' + index, state: 'idle', pending: false }), execute: command => { received.push(command); return 'invoked'; }, status: status => { if (status.startsWith('connected')) connected.add(config.machine); } }));
  try {
    clients.forEach(client => client.start()); await until(() => connected.size === 3);
    assert.deepEqual(await clients[0].peer({ method: 'sessions', offset: 0 }), { kind: 'error', error: 'denied' });
    assert.equal((await h.request('/api/peer-machines', { machine: configs[0].machine, enabled: true })).status, 401); await h.login();
    assert.equal((await h.request('/api/peer-machines', { machine: configs[0].machine, enabled: true }, { Origin: 'https://evil.example' })).status, 403);
    for (const config of configs.slice(0, 2)) assert.equal((await h.request('/api/peer-machines', { machine: config.machine, enabled: true })).status, 200);
    const list = await clients[0].peer({ method: 'sessions', offset: 0 }); assert.equal(list.kind, 'sessions'); if (list.kind !== 'sessions') throw new Error('Expected sessions');
    assert.equal(list.entries.length, 1); assert.equal(list.entries[0].machine, configs[1].machine); assert.ok(!JSON.stringify(list).includes('SECRET')); assert.ok(!JSON.stringify(list).includes(configs[2].machine));
    const target = list.entries[0]; const beforeDelivery = h.app.inventory().sessions.find(session => session.id === target.session)!.orderAt; const id = randomUUID(); const operation = { method: 'send' as const, id, session: target.session, runtime: target.runtime, localId: target.localId, mode: 'follow_up' as const, text: 'Bounded authorized request', requestedAt: Date.now() };
    assert.equal((await h.request('/api/peer-machines', { machine: configs[0].machine, enabled: true, followUpOnly: true })).status, 200);
    assert.deepEqual(await clients[0].peer({ ...operation, mode: 'steer' }), { kind: 'error', error: 'denied', id });
    assert.equal((await h.request('/api/peer-machines', { machine: configs[0].machine, enabled: true })).status, 200);
    assert.deepEqual(await clients[0].peer({ ...operation, mode: 'steer' }), { kind: 'error', error: 'denied', id });
    const result = await clients[0].peer(operation); assert.equal(result.kind, 'message'); await until(() => received.length === 1);
    assert.equal(received[0].control.kind, 'follow_up'); if (received[0].control.kind !== 'follow_up') throw new Error('Expected follow-up'); assert.equal(received[0].control.text, operation.text); assert.equal(received[0].peer?.sender.machine, configs[0].machine); assert.equal(received[0].peer?.recipient.session, target.session);
    await until(() => h.app.inventory().commands.some(command => command.status === 'invoked'));
    assert.equal(h.app.inventory().sessions.find(session => session.id === target.session)!.orderAt, beforeDelivery);
    assert.deepEqual(await clients[0].peer({ method: 'status', id }), { kind: 'message', id, status: 'invoked' });
    assert.deepEqual(await clients[0].peer({ ...operation, requestedAt: Date.now() }), { kind: 'message', id, status: 'invoked' }); assert.equal(received.length, 1);
    assert.equal((await clients[1].peer({ method: 'status', id })).kind, 'error'); assert.equal((await clients[0].peer({ ...operation, text: 'Different task' })).kind, 'error'); assert.equal(received.length, 1);
    assert.equal((await clients[0].peer({ ...operation, id: randomUUID(), text: '😀'.repeat(60_000) })).kind, 'error');
    assert.equal((await clients[0].peer({ ...operation, id: randomUUID(), text: 'x'.repeat(100_000), requestedAt: Date.now() })).kind, 'message');
    await until(() => received.length === 2); assert.equal(received[1].control.kind === 'follow_up' && received[1].control.text.length, 100_000);
    await h.request('/api/peer-machines', { machine: configs[1].machine, enabled: false }); assert.equal((await clients[0].peer({ ...operation, id: randomUUID() })).kind, 'error');
    clients[0].stop(); assert.equal((await clients[0].peer(operation)).kind, 'error'); assert.equal(received.length, 2);
    assert.ok(!JSON.stringify(h.app.store.db.prepare('SELECT * FROM commands').all()).includes('Bounded authorized request'));
  } finally { clients.forEach(client => client.stop()); await h.close(); }
});
test('offline history cannot crowd connected sessions out of peer discovery', async () => {
  const h = await harness(); const config = await h.enroll(); const connected = new Set<number>();
  const clients = [0, 1].map(index => new AgentClient({ config, runtime: randomUUID(), peers: true, summary: () => ({ localId: `live-${index}`, cwd: '/fixture', state: 'idle', pending: false }), execute: () => 'invoked', status: status => { if (status.startsWith('connected')) connected.add(index); } }));
  try {
    clients.forEach(client => client.start()); await until(() => connected.size === 2);
    const insert = h.app.store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)');
    h.app.store.transaction(() => {
      for (let i = 0; i < 1500; i++) {
        const localId = `history-${i}`;
        insert.run(`!history-${i}`, config.machine, `runtime-${i}`, localId, JSON.stringify({ localId, cwd: '/fixture', state: 'idle', pending: false }), Date.now(), 'offline');
      }
    });
    await h.login();
    assert.equal((await h.request('/api/peer-machines', { machine: config.machine, enabled: true })).status, 200);
    const result = await clients[0].peer({ method: 'sessions', offset: 0 });
    assert.equal(result.kind, 'sessions');
    if (result.kind !== 'sessions') throw new Error('Expected sessions');
    assert.deepEqual(result.entries.map(row => row.localId), ['live-1']);
  } finally { clients.forEach(client => client.stop()); await h.close(); }
});
test('extension facade uses scoped versioned RPC and registers standard bounded tools without credentials', async () => {
  const handlers = new Map<string, Set<(value: any) => void>>(); const tools: any[] = [];
  const events = { on: (name: string, fn: (value: any) => void) => { const set = handlers.get(name) ?? new Set(); set.add(fn); handlers.set(name, set); return () => { set.delete(fn); if (!set.size) handlers.delete(name); }; }, emit: (name: string, value: any) => { for (const fn of handlers.get(name) ?? []) fn(value); } };
  const pi = { events, registerTool: (tool: any) => tools.push(tool) } as unknown as ExtensionAPI;
  const stop = peerListener(pi, async operation => operation.method === 'sessions' ? { kind: 'sessions', entries: [] } : 'id' in operation ? { kind: 'message', id: operation.id, status: 'invoked' } : { kind: 'error', error: 'denied' });
  try {
    const api = coordinatorPeers(pi); assert.deepEqual(await api.sessions(), { kind: 'sessions', entries: [] }); assert.deepEqual(await api.status('11111111-1111-4111-8111-111111111111'), { kind: 'message', id: '11111111-1111-4111-8111-111111111111', status: 'invoked' }); assert.equal(handlers.size, 1);
    peerTools(pi, async () => ({ kind: 'error', error: 'unavailable' })); assert.deepEqual(tools.map(tool => tool.name), ['remote_history', 'remote_read_file', 'remote_sessions', 'remote_message', 'remote_reply', 'open_session', 'resume_session', 'dispatcher_result', 'notify_user', 'mark_file_changed', 'search_sessions', 'end_session', 'remote_message_status', 'thread_create', 'thread_family', 'thread_message', 'thread_report', 'thread_answer', 'switch_session', 'archive_session', 'thread_move', 'thread_rename']);
    const response = await tools.find(tool => tool.name === 'remote_message').execute('call', { session: 'target', runtime: randomUUID(), localId: 'l', text: 'hello' }); assert.equal(response.details.kind, 'error'); assert.ok(response.details.id); assert.ok(!JSON.stringify(tools.map(tool => tool.parameters)).includes('token'));
  } finally { stop(); } assert.equal(handlers.size, 0);
});
test('remote_message with a stale runtime or session id reaches the conversation\'s live runtime', async () => {
  const h = await harness(); const configs = await Promise.all(['source', 'target'].map(label => h.enroll(label))); const received: { runtime: string; frame: Command }[] = []; const ready = new Set<string>(); const clients: AgentClient[] = [];
  const start = (index: number) => {
    const runtime = randomUUID();
    const client = new AgentClient({ config: configs[index], runtime, peers: true, messageChannels: true, summary: () => ({ localId: `local-${index}`, cwd: '/work', name: `Session ${index}`, state: 'idle', pending: false }), execute: frame => { received.push({ runtime, frame }); return 'invoked'; }, status: status => { if (status.startsWith('connected')) ready.add(runtime); } });
    clients.push(client); client.start(); return { client, runtime };
  };
  try {
    const source = start(0); const old = start(1); await until(() => ready.size === 2); await h.login();
    for (const config of configs) await h.request('/api/peer-machines', { machine: config.machine, enabled: true });
    const staleSession = `${configs[1].machine}/${old.runtime}/local-1`;
    old.client.stop(); await until(() => h.app.inventory().sessions.some(row => row.id === staleSession && !row.controllable));
    const send = (fields: { session?: string; runtime?: string; machine?: string }) => source.client.peer({ method: 'send', id: randomUUID(), localId: 'local-1', ...fields, mode: 'follow_up', text: 'hello', requestedAt: Date.now() } as never);
    const offline = await send({ session: staleSession, runtime: old.runtime }); assert.equal(offline.kind === 'message' && offline.status, 'rejected_offline');
    const reloaded = start(1); await until(() => h.app.inventory().sessions.some(row => row.runtime === reloaded.runtime && row.controllable));
    for (const fields of [{ session: staleSession, runtime: old.runtime }, { session: configs[1].machine, runtime: old.runtime }, { machine: configs[1].machine }, {}]) {
      const result = await send(fields); assert.equal(result.kind, 'message', JSON.stringify(fields)); assert.notEqual(result.kind === 'message' && result.status, 'rejected_scope');
    }
    await until(() => received.length === 4);
    assert.ok(received.every(row => row.runtime === reloaded.runtime && row.frame.peer?.recipient.runtime === reloaded.runtime));
  } finally { clients.forEach(client => client.stop()); await h.close(); }
});
test('a peer message refused after acceptance notifies the sender, and an outcome that settles across a reconnect still lands', async () => {
  const h = await harness(); const configs = await Promise.all(['source', 'target'].map(label => h.enroll(label))); const ready = new Set<string>();
  const toSource: Command[] = []; const settle: ((outcome: 'invoked' | 'rejected_scope') => void)[] = [];
  const clients = configs.map((config, index) => new AgentClient({ config, runtime: randomUUID(), peers: true, messageChannels: true,
    summary: () => ({ localId: `local-${index}`, cwd: '/work', name: index ? 'Target' : 'Source', state: 'idle', pending: false }),
    execute: frame => { if (index === 0) { toSource.push(frame); return 'invoked'; } return new Promise(resolve => settle.push(resolve)); },
    status: status => { if (status.startsWith('connected')) ready.add(config.machine); } }));
  try {
    clients.forEach(client => client.start()); await until(() => ready.size === 2); await h.login();
    for (const config of configs) await h.request('/api/peer-machines', { machine: config.machine, enabled: true });
    const send = (id: string) => clients[0].peer({ method: 'send', id, machine: configs[1].machine, localId: 'local-1', mode: 'follow_up', text: 'synthetic task', requestedAt: Date.now() });
    const refused = randomUUID(); assert.equal((await send(refused) as { status: string }).status, 'accepted');
    await until(() => settle.length === 1); settle[0]('rejected_scope');
    await until(() => toSource.length === 1);
    assert.equal(toSource[0].control.kind, 'follow_up'); assert.equal(toSource[0].peer, undefined);
    assert.match('text' in toSource[0].control ? toSource[0].control.text : '', /^\[Starchoir delivery\] Your message to "Target", sent at \d\d:\d\d UTC, was accepted but not delivered \(rejected_scope\)/);
    assert.deepEqual(await clients[0].peer({ method: 'status', id: refused }), { kind: 'message', id: refused, status: 'rejected_scope' });

    const late = randomUUID(); assert.equal((await send(late) as { status: string }).status, 'accepted');
    await until(() => settle.length === 2); ready.delete(configs[1].machine);
    (clients[1] as unknown as { ws: { terminate(): void } }).ws.terminate();
    await until(() => ready.has(configs[1].machine)); settle[1]('invoked');
    await until(async () => ((await clients[0].peer({ method: 'status', id: late })) as { status?: string }).status === 'invoked');
    assert.equal(toSource.length, 1);
  } finally { clients.forEach(client => client.stop()); await h.close(); }
});
