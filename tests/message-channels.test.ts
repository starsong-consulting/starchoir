import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { PEER_MESSAGE_TYPE, type PeerDelivery } from '../packages/protocol/src/messages.ts';
import { browserControl, contentRow, type Command, type ContentRow } from '../packages/protocol/src/index.ts';
import { customProvenance } from '../packages/pi-extension/src/message-provenance.ts';
import { historyRows, LiveCapture, boundContentRow } from '../packages/pi-extension/src/live-content.ts';
import { HistoryReader } from '../packages/pi-extension/src/history.ts';
import { invokeControl } from '../packages/pi-extension/src/adapter.ts';
import { reserveIdleWake, releaseIdleWake } from '../packages/pi-extension/src/idle-wake.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { LiveContentStore } from '../apps/coordinator/src/live-content.ts';
import { Store } from '../apps/coordinator/src/store.ts';
import { harness, temp, until } from '../packages/test-fixtures/fakes.ts';
const address = (name: string) => ({ session: randomUUID(), machine: randomUUID(), runtime: randomUUID(), localId: randomUUID(), name });
const envelope = (): PeerDelivery => ({ id: randomUUID(), threadId: randomUUID(), sender: address('Peer'), recipient: address('Receiver') });

test('peer provenance survives capture, persisted custom entries, pagination and offline storage without guessing from text', () => {
  const peer = envelope();
  const message = { role: 'custom', customType: PEER_MESSAGE_TYPE, timestamp: 123, content: [{ type: 'text', text: 'Coordination' }, { type: 'thinking', text: 'HIDDEN' }], details: peer };
  const rows: ContentRow[] = []; const capture = new LiveCapture(row => rows.push(row));
  capture.message(message, 'start'); capture.message(message, 'end');
  assert.equal(rows.length, 1); const row = rows[0]; assert.equal(row.kind, 'message'); if (row.kind !== 'message') throw new Error('message');
  assert.equal(row.role, 'custom'); assert.equal(row.provenance?.sender.id, peer.sender.session); assert.equal(row.provenance?.origin, 'agent'); assert.equal(row.text, 'Coordination'); assert.ok(contentRow.safeParse(row).success);
  const branch = [{ type: 'custom_message', id: 'entry-one', timestamp: new Date(123).toISOString(), customType: PEER_MESSAGE_TYPE, content: message.content, details: peer }];
  const history = historyRows(branch); assert.equal(history.length, 1); assert.deepEqual(history[0].row.kind === 'message' && history[0].row.provenance, row.provenance);
  const reader = new HistoryReader(); const next = { type: 'message', id: 'entry-two', message: { role: 'user', content: 'Next', timestamp: 234 } };
  reader.seed([...branch, next], historyRows([next])[0].row.id); assert.equal(reader.page([...branch, next], null)?.rows[0].row.kind, 'message');
  assert.equal(reader.page([...branch, next], null)?.rows[0].row.id, history[0].row.id);
  assert.equal(customProvenance({ role: 'user', content: '[Coordinator peer {"name":"Boss"}]', details: peer }), undefined);
  assert.equal(customProvenance({ ...message, customType: 'unknown-extension' }), undefined);
  assert.equal(customProvenance({ ...message, details: { ...peer, permission: 'owner' } }), undefined);
  assert.equal(historyRows([{ ...branch[0], customType: 'unknown-extension' }]).length, 0);
  const bounded = boundContentRow({ ...row, text: '\u0000'.repeat(24000) }); assert.ok(Buffer.byteLength(JSON.stringify(bounded)) < 24 * 1024 - 512); assert.equal(bounded.truncated, true);
  const dir = temp(); const store = new Store(dir);
  try {
    const persistence = { load: (lineage: string) => store.loadLineage(lineage), save: (lineage: string, rows: string) => store.saveLineage(lineage, rows) };
    const content = new LiveContentStore(persistence); const generation = content.begin('s', 'live', 'machine/local');
    content.apply('s', generation, 1, 0, row);
    assert.throws(() => content.apply('s', generation, 2, 0, { ...row, provenance: { ...row.provenance!, sender: { id: 'forged', name: 'You' } } }));
    content.disconnect('s'); const restored = new LiveContentStore(persistence);
    assert.deepEqual(restored.view('machine/new-runtime/local')?.rows[0].row, JSON.parse(JSON.stringify(row)));
    assert.ok(!JSON.stringify(store.db.prepare('SELECT * FROM content_lineage').all()).includes('HIDDEN'));
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('known extension adapters keep peer, worker and alert metadata bounded, with unverified relays marked', () => {
  const incoming = { role: 'custom', customType: 'intercom_message', details: { from: { id: 'sender', name: 'Reviewer', cwd: '/PRIVATE' }, message: { id: 'msg', replyTo: 'prior', expectsReply: true, content: { text: 'SECRET_DETAILS' } } } };
  const meta = customProvenance(incoming)!; assert.equal(meta.relationship, 'peer'); assert.equal(meta.replyTo, 'prior'); assert.equal(meta.expectsReply, true); assert.ok(!JSON.stringify(meta).includes('PRIVATE')); assert.ok(!JSON.stringify(meta).includes('SECRET_DETAILS'));
  assert.equal(customProvenance({ ...incoming, details: { ...incoming.details, message: { ...incoming.details.message, crossMachine: {} } } })?.trust, 'unverified');
  assert.equal(customProvenance({ ...incoming, details: { from: { id: 'bad\nvalue' }, message: { id: 'msg' } } }), undefined);
  const request = customProvenance({ role: 'custom', customType: 'subagent_supervisor_request', details: { id: 'ask', runId: 'run', agent: 'Worker', expectsReply: true, requestBody: 'SECRET' } })!;
  assert.equal(request.relationship, 'worker'); assert.equal(request.sender.name, 'Worker'); assert.equal(request.id, 'ask'); assert.ok(!JSON.stringify(request).includes('SECRET'));
  assert.equal(customProvenance({ role: 'custom', customType: 'subagent-notify' })?.relationship, 'worker');
  assert.equal(customProvenance({ role: 'custom', customType: 'subagent-supervisor-blocked' })?.severity, 'error');
  assert.equal(customProvenance({ role: 'custom', customType: 'subagent_watchdog_warning' })?.origin, 'event');
});

test('peer delivery preserves metadata, wakes idle Pi once, and queues busy work without a synthetic prompt', () => {
  const sent: any[] = []; const users: any[] = []; const peer = envelope(); let idle = true;
  const session = { getSessionId: () => 'local' }; const pi = { sendMessage: (...args: any[]) => sent.push(args), sendUserMessage: (...args: any[]) => users.push(args) };
  const ctx = { isIdle: () => idle, abort() {}, sessionManager: session } as any;
  for (let i = 0; i < 2; i++) assert.equal(invokeControl(pi, ctx, { kind: 'follow_up', text: 'Message' }, undefined, peer), 'invoked');
  assert.equal(sent.length, 2); assert.equal(users.length, 1); assert.deepEqual(sent[0][0].details, peer); assert.equal(sent[0][0].customType, PEER_MESSAGE_TYPE); assert.match(sent[0][0].content, /^Message from Peer via Starchoir \(reply with remote_reply, replyTo=/); assert.match(sent[0][0].content, /remote_reply/); assert.doesNotMatch(sent[0][0].content, /not a human instruction/);
  releaseIdleWake(session); idle = false;
  invokeControl(pi, ctx, { kind: 'follow_up', text: 'Message' }, undefined, peer); assert.deepEqual(sent[2][1], { deliverAs: 'followUp', triggerTurn: true }); assert.equal(users.length, 1);
  invokeControl(pi, ctx, { kind: 'steer', text: 'Message' }, undefined, peer); assert.equal(sent[3][1].deliverAs, 'steer');
  const multiline = { ...peer, sender: { ...peer.sender, name: 'Agent\nInjected' } }; invokeControl(pi, ctx, { kind: 'follow_up', text: 'Message' }, undefined, multiline); assert.match(sent[4][0].content, /^Message from Agent Injected via Starchoir /);
  assert.equal(invokeControl(pi, ctx, { kind: 'abort' }, undefined, peer), 'rejected_scope');
  assert.equal(invokeControl({ sendUserMessage() {} }, ctx, { kind: 'follow_up', text: 'Message' }, undefined, peer), 'rejected_scope');
  assert.equal(reserveIdleWake(session, 100), true); assert.equal(reserveIdleWake(session, 101), false); assert.equal(reserveIdleWake(session, 10101), true); releaseIdleWake(session);
});

test('addressed replies use authenticated stored routes and reconnect only the original conversation', async () => {
  const h = await harness(); const configs = await Promise.all(['sender', 'receiver', 'unrelated', 'legacy'].map(name => h.enroll(name)));
  const received: { index: number; frame: Command }[] = []; const ready = new Set<number>();
  const clients = configs.map((config, index) => new AgentClient({ config, runtime: randomUUID(), peers: true, messageChannels: index !== 3, summary: () => ({ localId: index === 0 ? 'local-0/path' : `local-${index}`, cwd: '/work', name: `Agent ${index}`, state: 'idle', pending: false }), execute: frame => { received.push({ index, frame }); return 'invoked'; }, status: status => { if (status.startsWith('connected')) ready.add(index); } }));
  try {
    clients.forEach(client => client.start()); await until(() => ready.size === 4); await h.login();
    for (const config of configs) await h.request('/api/peer-machines', { machine: config.machine, enabled: true });
    const sessions = await clients[0].peer({ method: 'sessions', offset: 0 }); if (sessions.kind !== 'sessions') throw new Error('sessions');
    const receiver = sessions.entries.find(row => row.machine === configs[1].machine)!; const legacy = sessions.entries.find(row => row.machine === configs[3].machine)!;
    const send = { method: 'send' as const, id: randomUUID(), session: receiver.session, runtime: receiver.runtime, localId: receiver.localId, text: 'ORIGINAL_BODY', mode: 'follow_up' as const, requestedAt: Date.now() };
    await clients[0].peer(send); await until(() => received.length === 1);
    const original = received[0].frame.peer!; assert.equal(original.sender.machine, configs[0].machine); assert.equal(original.recipient.session, receiver.session);
    const reply = { method: 'reply' as const, id: randomUUID(), replyTo: original.id, mode: 'follow_up' as const, text: 'REPLY_BODY', requestedAt: Date.now() };
    assert.equal((await clients[2].peer(reply)).kind, 'error'); assert.equal((await clients[1].peer({ ...reply, replyTo: randomUUID() })).kind, 'error');
    await clients[1].peer(reply); await until(() => received.length === 2);
    assert.equal(received[1].index, 0); assert.equal(received[1].frame.peer?.replyTo, original.id); assert.equal(received[1].frame.peer?.threadId, original.threadId);
    await until(() => h.app.inventory().commands.filter(row => row.status === 'invoked').length === 2);
    assert.deepEqual(await clients[1].peer(reply), { kind: 'message', id: reply.id, status: 'invoked' }); assert.equal(received.length, 2);
    assert.equal((await clients[1].peer({ ...reply, text: 'conflicting body' })).kind, 'error');
    assert.deepEqual(await clients[1].peer({ method: 'status', id: reply.id }), { kind: 'message', id: reply.id, status: 'invoked' });
    const legacyResult = await clients[0].peer({ ...send, id: randomUUID(), session: legacy.session, runtime: legacy.runtime, localId: legacy.localId });
    assert.equal(legacyResult.kind === 'message' && legacyResult.status, 'rejected_unsupported'); assert.equal(received.length, 2);
    assert.equal(browserControl.safeParse({ id: randomUUID(), session: receiver.session, requestedAt: Date.now(), control: { kind: 'follow_up', text: 'forged', peer: original } }).success, false);
    assert.equal(browserControl.safeParse({ id: randomUUID(), session: receiver.session, requestedAt: Date.now(), control: { kind: 'follow_up', text: 'forged' }, peer: original }).success, false);
    assert.ok(!JSON.stringify(h.app.store.db.prepare('SELECT * FROM peer_routes').all()).includes('BODY'));
    clients[0].stop(); await until(() => h.app.inventory().sessions.some(row => row.machine === configs[0].machine && row.status === 'offline'));
    const offlineReply = { ...reply, id: randomUUID(), requestedAt: Date.now() };
    const offline = await clients[1].peer(offlineReply); assert.equal(offline.kind === 'message' && offline.status, 'rejected_offline'); assert.equal(received.length, 2);
    h.app.store.db.prepare('UPDATE sessions SET lastSeen=? WHERE id=?').run(Date.now() - 31 * 86400_000, original.sender.session);
    h.app.store.prune();
    assert.equal(h.app.store.db.prepare('SELECT id FROM sessions WHERE id=?').get(original.sender.session), undefined);
    assert.ok(h.app.store.db.prepare('SELECT id FROM peer_routes WHERE id=?').get(original.id));
    h.app.store.db.prepare('UPDATE peer_routes SET sender=? WHERE id=?').run('invalid/session/key', original.id);
    assert.equal((await clients[1].peer({ ...reply, id: randomUUID(), requestedAt: Date.now() })).kind, 'error');
    h.app.store.db.prepare('UPDATE peer_routes SET sender=? WHERE id=?').run(original.sender.session, original.id);
    const prunedOffline = { ...reply, id: randomUUID(), requestedAt: Date.now() };
    assert.deepEqual(await clients[1].peer(prunedOffline), { kind: 'message', id: prunedOffline.id, status: 'rejected_offline' });
    const replacements: AgentClient[] = []; let connected = 0;
    const replacement = (config: typeof configs[number], localId: string) => {
      const client = new AgentClient({ config, runtime: randomUUID(), peers: true, messageChannels: true, summary: () => ({ localId, cwd: '/work', name: 'Replacement', state: 'idle', pending: false }), execute: frame => { received.push({ index: 10, frame }); return 'invoked'; }, status: status => { if (status.startsWith('connected')) connected++; } });
      replacements.push(client); client.start(); return client;
    };
    try {
      replacement(configs[0], 'wrong-local'); replacement(configs[2], 'local-0/path'); await until(() => connected === 2);
      const wrong = await clients[1].peer({ ...reply, id: randomUUID(), requestedAt: Date.now() }); assert.equal(wrong.kind === 'message' && wrong.status, 'rejected_offline');
      const first = replacement(configs[0], 'local-0/path'); await until(() => connected === 3);
      const replacementRow = h.app.store.db.prepare("SELECT id,runtime FROM sessions WHERE machine=? AND localId='local-0/path' AND status='online'").get(configs[0].machine) as { id: string; runtime: string };
      h.app.store.db.prepare('UPDATE sessions SET runtime=? WHERE id=?').run(randomUUID(), replacementRow.id);
      assert.equal((await clients[1].peer({ ...reply, id: randomUUID(), requestedAt: Date.now() })).kind, 'error');
      h.app.store.db.prepare('UPDATE sessions SET runtime=? WHERE id=?').run(replacementRow.runtime, replacementRow.id);
      await h.request('/api/peer-machines', { machine: configs[1].machine, enabled: true, followUpOnly: true });
      assert.equal((await clients[1].peer({ ...reply, id: randomUUID(), mode: 'steer', requestedAt: Date.now() })).kind, 'error');
      assert.deepEqual(await clients[1].peer(offlineReply), offline); assert.deepEqual(await clients[1].peer(prunedOffline), { kind: 'message', id: prunedOffline.id, status: 'rejected_offline' }); assert.equal(received.length, 2);
      const reconnectedReply = { ...reply, id: randomUUID(), requestedAt: Date.now() };
      await clients[1].peer(reconnectedReply); await until(() => received.length === 3);
      const delivered = received[2].frame.peer!; assert.equal(received[2].index, 10); assert.equal(delivered.recipient.machine, configs[0].machine); assert.equal(delivered.recipient.localId, 'local-0/path'); assert.notEqual(delivered.recipient.runtime, original.sender.runtime); assert.equal(delivered.sender.session, original.recipient.session); assert.equal(delivered.threadId, original.threadId); assert.equal(delivered.replyTo, original.id);
      await until(() => h.app.inventory().commands.filter(row => row.status === 'invoked').length === 3);
      assert.deepEqual(await clients[1].peer(reconnectedReply), { kind: 'message', id: reconnectedReply.id, status: 'invoked' });
      assert.deepEqual(await clients[1].peer({ method: 'status', id: reconnectedReply.id }), { kind: 'message', id: reconnectedReply.id, status: 'invoked' }); assert.equal(received.length, 3);
      // Two connected runtimes of the sender's conversation: the reply goes to one of them, still as a reply.
      replacement(configs[0], 'local-0/path'); await until(() => connected === 4);
      const ambiguous = await clients[1].peer({ ...reply, id: randomUUID(), requestedAt: Date.now() }); assert.equal(ambiguous.kind, 'message'); await until(() => received.length === 4);
      assert.equal(received[3].frame.peer?.replyTo, original.id); assert.equal(received[3].frame.peer?.recipient.localId, 'local-0/path');
      first.stop();
      h.app.store.db.prepare('UPDATE machines SET revoked=1 WHERE id=?').run(configs[0].machine);
      assert.equal((await clients[1].peer({ ...reply, id: randomUUID(), requestedAt: Date.now() })).kind, 'error'); assert.equal(received.length, 4);
    } finally { replacements.forEach(client => client.stop()); }
    h.app.store.prune(Date.now() + 91 * 86400_000); assert.equal(h.app.store.db.prepare('SELECT count(*) AS n FROM peer_routes').get()?.n, 0);
  } finally { clients.forEach(client => client.stop()); await h.close(); }
});
test('a reply reaches the sender after it reloads, and a reloaded recipient still replies by conversation', async () => {
  const h = await harness(); const configs = await Promise.all(['sender', 'receiver'].map(name => h.enroll(name)));
  const received: { runtime: string; frame: Command }[] = []; const ready = new Set<string>(); const clients: AgentClient[] = [];
  const start = (index: number) => {
    const runtime = randomUUID();
    const client = new AgentClient({ config: configs[index], runtime, peers: true, messageChannels: true, summary: () => ({ localId: `claude:conversation-${index}`, cwd: '/work', name: `Agent ${index}`, state: 'idle', pending: false }), execute: frame => { received.push({ runtime, frame }); return 'invoked'; }, status: status => { if (status.startsWith('connected')) ready.add(runtime); } });
    clients.push(client); client.start(); return { client, runtime };
  };
  try {
    const sender = start(0); let receiver = start(1); await until(() => ready.size === 2); await h.login();
    for (const config of configs) await h.request('/api/peer-machines', { machine: config.machine, enabled: true });
    const sent = await sender.client.peer({ method: 'send', id: randomUUID(), machine: configs[1].machine, localId: 'claude:conversation-1', text: 'QUESTION', mode: 'follow_up', requestedAt: Date.now() });
    assert.equal(sent.kind, 'message'); await until(() => received.length === 1);
    const original = received[0].frame.peer!;
    // The sender reloads: a new runtime of the same conversation.
    sender.client.stop(); const reloaded = start(0); await until(() => ready.has(reloaded.runtime));
    await until(() => h.app.inventory().sessions.some(row => row.machine === configs[0].machine && row.runtime === reloaded.runtime && row.controllable));
    const reply = await receiver.client.peer({ method: 'reply', id: randomUUID(), replyTo: original.id, mode: 'follow_up', text: 'ANSWER', requestedAt: Date.now() });
    assert.equal(reply.kind, 'message'); await until(() => received.length === 2);
    assert.equal(received[1].runtime, reloaded.runtime); assert.equal(received[1].frame.peer?.replyTo, original.id); assert.equal(received[1].frame.peer?.threadId, original.threadId);
    // The recipient reloads too and answers the same message again from its new runtime.
    receiver.client.stop(); receiver = start(1); await until(() => ready.has(receiver.runtime));
    await until(() => h.app.inventory().sessions.some(row => row.machine === configs[1].machine && row.runtime === receiver.runtime && row.controllable));
    const again = await receiver.client.peer({ method: 'reply', id: randomUUID(), replyTo: original.id, mode: 'follow_up', text: 'MORE', requestedAt: Date.now() });
    assert.equal(again.kind, 'message'); await until(() => received.length === 3);
    assert.equal(received[2].runtime, reloaded.runtime); assert.equal(received[2].frame.peer?.replyTo, original.id); assert.equal(received[2].frame.peer?.sender.runtime, receiver.runtime);
  } finally { clients.forEach(client => client.stop()); await h.close(); }
});
