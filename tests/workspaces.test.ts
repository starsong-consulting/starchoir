import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import WebSocket from 'ws';
import { Workspaces } from '../apps/coordinator/src/workspaces.ts';
import { WorkspaceApprovals } from '../apps/coordinator/src/workspace-approvals.ts';
import { Store } from '../apps/coordinator/src/store.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { sessionKey, type Command } from '../packages/protocol/src/index.ts';
import { DEFAULT_WORKSPACE } from '../packages/protocol/src/workspaces.ts';
import { harness, temp, until } from '../packages/test-fixtures/fakes.ts';

test('workspace assignments persist by conversation; launch bindings are machine-bound and single-use', () => {
  const dir = temp(); let store = new Store(dir);
  try {
    const initial = new Workspaces(store);
    assert.ok(initial.create('Team A')); assert.equal(initial.create('team a'), undefined);
    const workspace = initial.list().find(row => row.name === 'Team A')!.id;
    assert.equal(initial.setCrosstalk(workspace, true), true);
    const parent = { machine: 'machine-1', localId: 'parent' };
    const child = { machine: 'machine-1', localId: 'child' };
    initial.assign(parent, workspace);
    initial.bindLaunch('launch', parent.machine, workspace);
    initial.applyLaunch('launch', { ...child, machine: 'machine-2' });
    assert.equal(initial.get({ ...child, machine: 'machine-2' }), DEFAULT_WORKSPACE);
    store.close(); store = new Store(dir);
    const reopened = new Workspaces(store);
    assert.equal(reopened.get(parent), workspace);
    assert.deepEqual([...reopened.crosstalk()], [workspace]);
    reopened.applyLaunch('launch', child); assert.equal(reopened.get(child), workspace);
    const other = { ...child, localId: 'other' };
    reopened.applyLaunch('launch', other); assert.equal(reopened.get(other), DEFAULT_WORKSPACE);
    reopened.inherit(parent, other); assert.equal(reopened.get(other), workspace);
    reopened.assign(other, DEFAULT_WORKSPACE); reopened.inherit(parent, other);
    assert.equal(reopened.get(other), DEFAULT_WORKSPACE);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('expiring or denying an approval removes the unapproved text and never calls dispatch', () => {
  const buffer = new WorkspaceApprovals(); let delivered = 0;
  const endpoint = { name: 'Synthetic', session: 'session', workspaceId: DEFAULT_WORKSPACE };
  const request = { from: endpoint, to: endpoint, text: 'Unapproved text', mode: 'follow_up' as const, dispatch: () => ++delivered };
  assert.ok(buffer.request('one', 'owner', 'fingerprint', request));
  buffer.prune(buffer.list()[0].expiresAt); assert.equal(buffer.lookup('one')?.status, 'rejected_expired');
  assert.deepEqual(buffer.list(), []); assert.equal(buffer.decide('one', true), undefined);
  assert.ok(buffer.request('two', 'owner', 'fingerprint', request));
  buffer.decide('two', false); assert.equal(buffer.lookup('two')?.status, 'rejected_scope');
  assert.deepEqual(buffer.list(), []); assert.equal(buffer.decide('two', true), undefined);
  assert.equal(delivered, 0);
});

test('peer discovery and project assignments are scoped; each cross-workspace send or reply needs one operator decision', async () => {
  const h = await harness(1000);
  const received: { target: string; frame: Command }[] = [];
  const clients: AgentClient[] = [];
  async function connect(config: Awaited<ReturnType<typeof h.enroll>>, localId: string, legacy = false) {
    let connected = false; const runtime = randomUUID();
    const client = new AgentClient({ config, runtime, peers: true, messageChannels: true, content: true, largeFileReads: true, files: operation => operation.kind === 'read' && operation.path === '/example/shared.txt' ? { name: 'shared.txt', data: 'b2s=', offset: 2, total: 2, complete: true, version: 'current', mime: 'text/plain' } : { error: 'denied' }, ...(legacy ? { socket: (url: URL) => new WebSocket(url) } : {}), summary: () => ({ localId, cwd: '/example', name: `Example ${localId}`, state: 'idle', pending: false }), execute: frame => { received.push({ target: localId, frame }); return 'invoked'; }, status: status => { connected = status.startsWith('connected'); } });
    clients.push(client); client.start(); await until(() => connected);
    return { client, runtime, localId, session: sessionKey(config.machine, runtime, localId), machine: config.machine };
  }
  try {
    assert.equal((await h.request('/api/workspaces', { action: 'create', name: 'Team A' })).status, 401);
    assert.equal((await h.request('/api/workspace-approvals')).status, 401);
    const machine = await h.enroll(); await h.login();
    await h.request('/api/peer-machines', { machine: machine.machine, enabled: true });
    const [source, target, same, legacy] = await Promise.all([connect(machine, 'source'), connect(machine, 'target/with-slash'), connect(machine, 'same'), connect(machine, 'legacy', true)]);
    const creation = await h.request('/api/workspaces', { action: 'create', name: 'Team A' });
    assert.equal(creation.status, 200);
    const { workspaces } = await creation.json(); const scope = workspaces.find((row: { name: string }) => row.name === 'Team A').id as string;
    async function move(session: string, previous: string, workspaceId: string) {
      const response = await h.request('/api/workspaces', { action: 'assign', session, workspaceId, previous }); assert.equal(response.status, 200);
    }
    await move(target.session, DEFAULT_WORKSPACE, scope);
    const visible = await source.client.peer({ method: 'sessions', offset: 0 });
    assert.equal(visible.kind, 'sessions'); if (visible.kind !== 'sessions') throw new Error('sessions');
    assert.deepEqual(visible.entries.map(row => row.localId).sort(), ['legacy', 'same']);
    const projectState = await source.client.projectState();
    assert.ok(projectState); assert.ok(!projectState.sessions.some(row => row.localId === target.localId));
    assert.deepEqual(await source.client.applyProjects({ projects: [{ name: 'Example Project' }], assignments: [{ machine: machine.machine, localId: target.localId, project: 'Example Project' }] }), { error: 'denied' });
    assert.deepEqual((await (await h.request('/api/search', { query: 'Example', workspaceId: scope })).json()).matches.map((row: { session: string }) => row.session), [target.session]);
    function send(to: typeof target, text: string) { return { method: 'send' as const, id: randomUUID(), session: to.session, runtime: to.runtime, localId: to.localId, mode: 'follow_up' as const, text, requestedAt: Date.now() }; }
    async function waitForStatus(agent: typeof source, id: string, state: string) {
      await until(async () => {
        const result = await agent.client.peer({ method: 'status', id }); return result.kind === 'message' && result.status === state;
      });
    }
    const local = send(same, 'Within Default');
    await source.client.peer(local); await until(() => received.length === 1);
    assert.equal(received[0].target, same.localId);
    assert.equal((await legacy.client.peer(send(target, 'Old client'))).kind, 'error');
    assert.equal(h.app.inventory().workspaceApprovalCount, 0);
    const cross = send(target, '<script>synthetic</script>');
    const expected = { kind: 'message', id: cross.id, status: 'approval_pending' };
    assert.deepEqual(await source.client.peer(cross), expected);
    assert.deepEqual(await source.client.peer(cross), expected);
    assert.equal((await source.client.peer({ ...cross, text: 'Changed text' })).kind, 'error');
    assert.deepEqual(await source.client.peer({ method: 'status', id: cross.id }), expected);
    assert.equal((await same.client.peer({ method: 'status', id: cross.id })).kind, 'error');
    assert.equal(received.length, 1);
    const inbox = await h.request('/api/workspace-approvals'); assert.equal(inbox.headers.get('cache-control'), 'no-store');
    const { approvals } = await inbox.json(); assert.equal(approvals.length, 1); assert.equal(approvals[0].text, cross.text); assert.equal(approvals[0].to.workspaceId, scope);
    assert.ok(!JSON.stringify(h.app.inventory()).includes(cross.text));
    assert.equal((await h.request('/api/workspace-approvals', { id: approvals[0].id, approve: true }, { Cookie: '' })).status, 401);
    const approve = (id: string, decision = true) => h.request('/api/workspace-approvals', { id, approve: decision });
    assert.equal((await approve(approvals[0].id)).status, 200);
    assert.equal((await approve(approvals[0].id)).status, 409);
    await until(() => received.length === 2);
    assert.equal(received[1].target, target.localId);
    assert.deepEqual(received[1].frame.control, { kind: 'follow_up', text: cross.text });
    await waitForStatus(source, cross.id, 'invoked');
    assert.deepEqual(await source.client.peer(cross), { kind: 'message', id: cross.id, status: 'invoked' });
    const reply = { method: 'reply' as const, id: randomUUID(), replyTo: received[1].frame.peer!.id, requestedAt: Date.now(), mode: 'follow_up' as const, text: 'Separate reply' };
    assert.deepEqual(await target.client.peer(reply), { kind: 'message', id: reply.id, status: 'approval_pending' });
    const replyQueue = await (await h.request('/api/workspace-approvals')).json();
    assert.equal((await approve(replyQueue.approvals[0].id, false)).status, 200);
    await waitForStatus(target, reply.id, 'rejected_scope');
    const invalidated = send(target, 'Move invalidates this request');
    assert.deepEqual(await source.client.peer(invalidated), { kind: 'message', id: invalidated.id, status: 'approval_pending' });
    const moveQueue = await (await h.request('/api/workspace-approvals')).json();
    await move(target.session, scope, DEFAULT_WORKSPACE);
    assert.equal((await approve(moveQueue.approvals[0].id)).status, 409);
    assert.deepEqual(await source.client.peer(invalidated), { kind: 'message', id: invalidated.id, status: 'rejected_scope' });
    await move(target.session, DEFAULT_WORKSPACE, scope);
    const pendingDisconnect = send(target, 'Do not retarget a replacement');
    await source.client.peer(pendingDisconnect);
    const disconnectQueue = await (await h.request('/api/workspace-approvals')).json();
    target.client.stop(); await until(() => h.app.inventory().workspaceApprovalCount === 0);
    const replacement = await connect(machine, target.localId);
    assert.equal(h.app.inventory().sessions.find(row => row.id === replacement.session)?.workspaceId, scope);
    assert.equal((await approve(disconnectQueue.approvals[0].id)).status, 409);
    assert.equal(received.length, 2);

    const metaCreation = await h.request('/api/workspaces', { action: 'create', name: 'Cross-team' });
    const meta = (await metaCreation.json()).created.id as string;
    await move(legacy.session, DEFAULT_WORKSPACE, meta);
    const policy = { action: 'set_crosstalk', workspaceId: meta, enabled: true };
    assert.equal((await h.request('/api/workspaces', policy, { Cookie: '' })).status, 401);
    assert.equal((await h.request('/api/workspaces', policy)).status, 200);
    async function discover(agent: typeof source) {
      const result = await agent.client.peer({ method: 'sessions', offset: 0 });
      assert.equal(result.kind, 'sessions'); return result.kind === 'sessions' ? result.entries.map(row => row.localId).sort() : [];
    }
    assert.deepEqual(await discover(source), ['legacy', 'same']);
    assert.deepEqual(await discover(replacement), ['legacy']);
    assert.deepEqual(await discover(legacy), ['same', 'source', replacement.localId]);
    const viaMeta = send(replacement, 'Direct from crosstalk space');
    await legacy.client.peer(viaMeta); await until(() => received.length === 3);
    const back = { ...reply, replyTo: received[2].frame.peer!.id, id: randomUUID(), requestedAt: Date.now() };
    await replacement.client.peer(back); await until(() => received.length === 4);
    assert.equal(received[3].target, legacy.localId);
    assert.equal(h.app.inventory().workspaceApprovalCount, 0);
    const unrelated = send(replacement, 'Still needs approval');
    assert.deepEqual(await source.client.peer(unrelated), { kind: 'message', id: unrelated.id, status: 'approval_pending' });
    assert.equal((await h.request('/api/workspaces', { ...policy, enabled: false })).status, 200);
    assert.deepEqual(await discover(replacement), []);
    const crossing = send(legacy, 'Crosstalk disabled');
    assert.deepEqual(await replacement.client.peer(crossing), { kind: 'message', id: crossing.id, status: 'approval_pending' });
    assert.equal(received.length, 4);

    // A thread and its parent message each other across workspaces; the machine id works as session.
    assert.equal((await h.request('/api/threads', { action: 'move', session: replacement.session, parent: source.session })).status, 200);
    const toChild = { ...send(replacement, 'Parent to thread'), session: machine.machine };
    assert.deepEqual(await source.client.peer(toChild), { kind: 'message', id: toChild.id, status: 'accepted' });
    await until(() => received.length === 5);
    const toParent = send(source, 'Thread to parent');
    assert.equal((await replacement.client.peer(toParent) as { status?: string }).status, 'accepted');
    await until(() => received.length === 6);
    assert.equal((await h.request('/api/threads', { action: 'move', session: replacement.session, parent: null })).status, 200);

    const address = { session: replacement.session, runtime: replacement.runtime, localId: replacement.localId };
    const rule = (source: string, target: string, access: string | null) => h.request('/api/workspaces', { action: 'set_access', source, target, access });
    await move(same.session, DEFAULT_WORKSPACE, meta);
    assert.equal((await rule(meta, '*', 'history_message')).status, 200);
    assert.equal((await rule(DEFAULT_WORKSPACE, '*', 'history_files')).status, 200);
    assert.deepEqual(await discover(replacement), []);
    replacement.client.content({ id: randomUUID(), kind: 'message', role: 'assistant', state: 'complete', text: '[Shared](/example/shared.txt)', truncated: false });
    replacement.client.content({ id: randomUUID(), kind: 'message', role: 'custom', state: 'complete', text: '[Internal](/example/private.txt)', truncated: false });
    await until(() => (h.app.liveContent.view(address.session)?.rows.length ?? 0) === 2);
    const history = await source.client.peer({ method: 'history', ...address });
    assert.equal(history.kind, 'history');
    if (history.kind === 'history') assert.deepEqual(history.messages.map(row => row.text), ['[Shared](/example/shared.txt)']);
    const requestFile = { method: 'file' as const, ...address, offset: 0, path: '/example/shared.txt' };
    assert.equal((await source.client.peer(requestFile)).kind, 'file');
    assert.equal((await same.client.peer(requestFile)).kind, 'error');
    assert.equal((await source.client.peer({ ...requestFile, path: '/example/private.txt' })).kind, 'error');
    // Peers are addressed by conversation: a stale runtime still reaches it, another conversation does not.
    assert.equal((await source.client.peer({ ...requestFile, runtime: randomUUID() })).kind, 'file');
    assert.equal((await source.client.peer({ ...requestFile, localId: 'other-conversation' })).kind, 'error');
    const readOnlySend = send(replacement, 'Still requires approval for read-only workspace');
    assert.deepEqual(await source.client.peer(readOnlySend), { kind: 'message', id: readOnlySend.id, status: 'approval_pending' });
    const privilegedSend = send(replacement, 'Direct outbound');
    await same.client.peer(privilegedSend); await until(() => received.length === 7);
    assert.equal((await rule(DEFAULT_WORKSPACE, scope, 'approval')).status, 200);
    assert.equal((await source.client.peer({ method: 'history', ...address })).kind, 'error');
    assert.equal((await source.client.peer(requestFile)).kind, 'error');
  } finally { clients.forEach(client => client.stop()); await h.close(); }
});

test('cross-workspace reads ask instead of failing, and approvals can cover once, the session, or always', async () => {
  const h = await harness(1000); const received: string[] = []; const clients: AgentClient[] = [];
  async function connect(config: Awaited<ReturnType<typeof h.enroll>>, localId: string) {
    let connected = false; const runtime = randomUUID();
    const client = new AgentClient({ config, runtime, peers: true, messageChannels: true, content: true, largeFileReads: true, files: operation => operation.kind === 'read' && operation.path === '/example/shared.txt' ? { name: 'shared.txt', data: 'b2s=', offset: 2, total: 2, complete: true, version: 'current', mime: 'text/plain' } : { error: 'denied' }, summary: () => ({ localId, cwd: '/example', name: `Example ${localId}`, state: 'idle', pending: false }), execute: frame => { received.push(localId); return 'invoked'; }, status: status => { connected = status.startsWith('connected'); } });
    clients.push(client); client.start(); await until(() => connected);
    return { client, runtime, localId, session: sessionKey(config.machine, runtime, localId) };
  }
  try {
    const machine = await h.enroll(); await h.login();
    await h.request('/api/peer-machines', { machine: machine.machine, enabled: true });
    const [source, target] = await Promise.all([connect(machine, 'source'), connect(machine, 'target')]);
    const team = (await (await h.request('/api/workspaces', { action: 'create', name: 'Team B' })).json()).workspaces.find((row: { name: string }) => row.name === 'Team B').id as string;
    await h.request('/api/workspaces', { action: 'assign', session: target.session, workspaceId: team, previous: DEFAULT_WORKSPACE });
    target.client.content({ id: randomUUID(), kind: 'message', role: 'assistant', state: 'complete', text: '[Shared](/example/shared.txt)', truncated: false });
    await until(() => (h.app.liveContent.view(target.session)?.rows.length ?? 0) === 1);
    const address = { session: target.session, runtime: target.runtime, localId: target.localId };
    const pending = async () => (await (await h.request('/api/workspace-approvals')).json()).approvals as { id: string; kind?: string; text: string }[];
    const decide = (id: string, scope: string) => h.request('/api/workspace-approvals', { id, approve: true, scope });
    const read = () => source.client.peer({ method: 'history', ...address });

    // Once: the next retry passes, the one after asks again; repeated asks don't pile up.
    assert.deepEqual(await read(), { kind: 'error', error: 'approval_pending' }); assert.deepEqual(await read(), { kind: 'error', error: 'approval_pending' });
    let asks = await pending(); assert.deepEqual(asks.map(row => row.kind), ['history']);
    await decide(asks[0].id, 'once');
    assert.equal((await read()).kind, 'history'); assert.deepEqual(await read(), { kind: 'error', error: 'approval_pending' });
    // Session: every later read from this conversation passes.
    asks = await pending(); await decide(asks[0].id, 'session');
    assert.equal((await read()).kind, 'history'); assert.equal((await read()).kind, 'history');

    // Always: a file read widens the workspace rule.
    const file = { method: 'file' as const, ...address, offset: 0, path: '/example/shared.txt' };
    assert.deepEqual(await source.client.peer(file), { kind: 'error', error: 'approval_pending' });
    asks = await pending(); assert.deepEqual(asks.map(row => [row.kind, row.text]), [['file', '/example/shared.txt']]);
    await decide(asks[0].id, 'always');
    assert.equal((await source.client.peer(file)).kind, 'file');
    assert.deepEqual(h.app.inventory().workspaceRules.filter((rule: { source: string }) => rule.source === DEFAULT_WORKSPACE).map((rule: object) => ({ ...rule })), [{ source: DEFAULT_WORKSPACE, target: team, access: 'history_files' }]);

    // A message approved for the session lets later messages through without asking.
    const send = (text: string) => ({ method: 'send' as const, id: randomUUID(), ...address, mode: 'follow_up' as const, text, requestedAt: Date.now() });
    assert.equal((await source.client.peer(send('first')) as { status?: string }).status, 'approval_pending');
    asks = await pending(); await decide(asks[0].id, 'session'); await until(() => received.length === 1);
    await source.client.peer(send('second')); await until(() => received.length === 2);
    assert.deepEqual(await pending(), []);
  } finally { for (const client of clients) client.stop(); await h.close(); }
});
