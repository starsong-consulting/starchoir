import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/coordinator/src/store.ts';
import { Threads, type Conversation } from '../apps/coordinator/src/threads.ts';
import { threadPeer, type ThreadCaller, type ThreadMember, type ThreadPeerDeps, type ThreadSend, type ThreadStart } from '../apps/coordinator/src/thread-peers.ts';
import { FILE_CHANGES_HEADER, peerOperation, peerResult, THREAD_ANSWER_HEADER, type PeerResult } from '../packages/protocol/src/peers.ts';
import { FakeAgent, harness } from '../packages/test-fixtures/fakes.ts';
import { messageProvenance, peerDelivery, peerInput } from '../packages/protocol/src/messages.ts';
import { scopedPeerId } from '../packages/protocol/src/local.ts';
import { starchoirCapabilities } from '../packages/protocol/src/tool-catalog.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { invokeControl } from '../packages/pi-extension/src/adapter.ts';

const machine = randomUUID(), other = randomUUID();
function world() {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-thread-tools-')); const store = new Store(dir); const threads = new Threads(store);
  const members = new Map<string, ThreadMember>(); const sent: { source: ThreadCaller; target: ThreadMember; message: ThreadSend }[] = []; const created: ThreadStart[] = []; const changed: Conversation[] = [];
  const state = { relay: undefined as { at: number; user: string } | undefined, status: 'accepted' as string, dispatcher: '' };
  const add = (localId: string, parent?: ThreadCaller, options: Partial<ThreadMember> & { creator?: ThreadCaller } = {}): ThreadCaller => {
    const { creator, ...rest } = options; const row = { machine: rest.machine ?? machine, localId }; const runtime = randomUUID();
    members.set(JSON.stringify([row.machine, localId]), { ...row, session: `${row.machine}/${runtime}/${localId}`, runtime, machineName: 'host', name: `Session ${localId}`, online: true, state: 'idle', pending: false, lastActivity: 5, ...rest });
    if (parent) {
      const id = randomUUID();
      threads.plan({ id, machine: row.machine, parentMachine: parent.machine, parentLocalId: parent.localId, title: null, forkPoint: null, creator: creator ? 'agent' : 'operator', creatorMachine: creator?.machine ?? null, creatorLocalId: creator?.localId ?? null, brief: null, model: null, user: null });
      threads.applyLaunch(id, row);
    }
    return { ...row, id: `${row.machine}/${runtime}/${localId}`, runtime };
  };
  const deps: ThreadPeerDeps = {
    threads, member: row => members.get(JSON.stringify([row.machine, row.localId])), operatorTurn: () => state.relay, changed: row => changed.push(row),
    isDispatcher: source => source.localId === state.dispatcher,
    tags: (row): Record<string, string> => row.localId === 'b' ? { origin: 'operator' } : {},
    lookup: (localId, onMachine) => { const found = [...members.values()].filter(row => row.localId === localId && (!onMachine || row.machine === onMachine)); return found.length > 1 ? 'invalid' : found[0] ? { machine: found[0].machine, localId } : 'not_found'; },
    send: (source, target, message) => { sent.push({ source, target, message }); return peerResult.parse({ kind: 'message', id: message.id, status: state.status }); },
    create: (_source, request) => { created.push(request); return { kind: 'thread', id: request.id, title: request.title, status: 'starting' }; },
    question: () => undefined, answer: () => 'unavailable', forward: () => {},
  };
  return { deps, threads, members, sent, created, changed, state, add, close: () => { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}
const message = (to: string, extra: Record<string, unknown> = {}) => peerOperation.parse({ method: 'thread_message', id: randomUUID(), to, text: 'hello', requestedAt: 1, ...extra }) as Extract<ReturnType<typeof peerOperation.parse>, { method: 'thread_message' }>;
const start = (extra: Record<string, unknown> = {}) => peerOperation.parse({ method: 'thread_create', id: randomUUID(), mode: 'brief', brief: 'Look into the flaky test', ...extra }) as Extract<ReturnType<typeof peerOperation.parse>, { method: 'thread_create' }>;

test('thread operations and results validate their shapes', () => {
  const id = randomUUID();
  assert.equal(peerOperation.safeParse({ method: 'thread_create', id, mode: 'fork', at: 'entry-1', title: 'Fix the build', onBehalfOfOperator: true }).success, true);
  assert.equal(peerOperation.safeParse({ method: 'thread_create', id, mode: 'brief', brief: 'x', harness: 'claude', model: 'anthropic/claude' }).success, true);
  for (const bad of [{ mode: 'other' }, { mode: 'fork', title: 'a\nb' }, { mode: 'fork', at: '../x' }, { mode: 'brief', brief: 'x', harness: 'vim' }, { mode: 'brief', brief: 'x'.repeat(25 * 1024) }, { mode: 'fork', onBehalfOfOperator: false }, { mode: 'fork', session: 'x' }])
    assert.equal(peerOperation.safeParse({ method: 'thread_create', id, ...bad }).success, false, JSON.stringify(bad).slice(0, 80));
  assert.equal(peerOperation.safeParse({ method: 'thread_family' }).success, true); assert.equal(peerOperation.safeParse({ method: 'thread_family', offset: 0 }).success, false);
  assert.equal(peerOperation.parse({ method: 'thread_message', id, to: 'parent', text: 'x', requestedAt: 1 }).method === 'thread_message' && message('parent').mode, 'follow_up');
  assert.equal(peerOperation.safeParse({ method: 'thread_message', id, to: '', text: 'x', requestedAt: 1 }).success, false);
  assert.equal(peerOperation.safeParse({ method: 'thread_report', id, text: 'x', requestedAt: 1, mode: 'steer' }).success, false);
  assert.equal(peerOperation.safeParse({ method: 'thread_rename', title: ' Tidy ' }).success, true); assert.equal(peerOperation.safeParse({ method: 'thread_rename', title: '' }).success, false);
  assert.equal(peerResult.safeParse({ kind: 'thread', id, status: 'starting', title: 'Fix the build' }).success, true);
  assert.equal(peerResult.safeParse({ kind: 'thread', id, status: 'running' }).success, false);
  const thread = { relation: 'child', report: true, title: 'Fix the build' } as const;
  const address = { session: 's', machine, runtime: id, localId: 'l', name: 'n' };
  assert.equal(peerDelivery.safeParse({ id, threadId: id, sender: address, recipient: address, thread }).success, true);
  assert.equal(peerDelivery.safeParse({ id, threadId: id, sender: address, recipient: address }).success, true);
  assert.equal(peerDelivery.safeParse({ id, threadId: id, sender: address, recipient: address, thread: { relation: 'cousin' } }).success, false);
  const provenance = messageProvenance.parse({ source: 'coordinator', origin: 'agent', relationship: 'peer', trust: 'authenticated', id, sender: { id: 's', name: 'n' }, thread });
  assert.match(peerInput(provenance, 'done'), new RegExp(`^Report from thread Fix the build \\(n\\) via Starchoir \\(reply with remote_reply, replyTo=${id}\\)\\n`));
  assert.match(peerInput({ ...provenance, thread: { relation: 'parent', title: 'Root' } }, 'go'), /^Message from parent session \(n\) via Starchoir/);
  assert.match(peerInput({ ...provenance, thread: { relation: 'sibling' } }, 'hi'), /^Message from sibling thread \(n\) via Starchoir/);
  assert.match(peerInput({ ...provenance, source: 'intercom' }, 'spoofed'), /^Message from n via Intercom \(reply with intercom_reply, replyTo=/);
  const shown: any[] = []; const pi = { sendUserMessage: () => {}, sendMessage: (value: unknown) => shown.push(value) };
  invokeControl(pi as never, { isIdle: () => false, abort: () => {} } as never, { kind: 'follow_up', text: 'done' }, undefined, { id, threadId: id, sender: address, recipient: address, thread });
  assert.match(shown[0].content, new RegExp(`^Report from thread Fix the build \\(n\\) via Starchoir \\(reply with remote_reply, replyTo=${id}\\)\\nSender address \\(stays valid across reloads\\): machine=${machine} localId=l\\n\\ndone$`));
  const stamped = messageProvenance.parse({ ...provenance, sender: { id: `${machine}/${id}/claude:abc`, name: 'n' } });
  assert.deepEqual(JSON.parse(peerInput(stamped, 'done').split('\n')[1]).sender, { name: 'n', machine, localId: 'claude:abc', runtime: id });
});

test('thread tools reach every harness catalog and explain refusals', async () => {
  const calls: any[] = []; let reply: PeerResult = { kind: 'error', error: 'unsupported' };
  const tools = new Map(starchoirCapabilities({ peer: async op => { calls.push(op); return reply; } }).map(def => [def.name, def]));
  const call = async (name: string, args: Record<string, unknown>) => (await tools.get(name)!.execute(args, { invocationId: randomUUID() } as never) as { data: any }).data;
  for (const name of ['thread_create', 'thread_family', 'thread_message', 'thread_report', 'archive_session', 'thread_rename']) {
    const def = tools.get(name)!; assert.ok(def, name);
    assert.doesNotMatch(def.description + JSON.stringify(def.inputSchema), /[–—←-⇿]/, name);
    assert.doesNotMatch(def.description, /Never retry/, name);
  }
  assert.match((await call('thread_family', {})).note, /unavailable on this coordinator/);
  assert.equal((await call('thread_create', { mode: 'brief' })).error, 'invalid'); assert.equal(calls.length, 1);
  reply = { kind: 'error', error: 'limited' };
  assert.match((await call('thread_create', { mode: 'brief', brief: 'x', onBehalfOfOperator: true })).note, /too many launch records/);
  assert.equal(peerOperation.safeParse(calls[1]).success, true); assert.equal(calls[1].onBehalfOfOperator, undefined);
  const retryId = randomUUID(); await call('thread_create', { mode: 'brief', brief: 'x', id: retryId }); assert.equal(calls.at(-1).id, retryId); calls.pop();
  reply = { kind: 'error', error: 'not_found' };
  const report = await call('thread_report', { text: 'done' }); assert.match(report.note, /no parent session/); assert.equal(report.id, calls[2].id);
  await call('thread_message', { to: 'parent', text: 'x' }); await call('thread_rename', { title: 'Tidy', thread: 'child-1' });
  await call('archive_session', {}); assert.deepEqual(calls.at(-1), { method: 'archive_session', archived: true });
  for (const op of calls) assert.equal(peerOperation.safeParse(op).success, true, op.method);
});

test('an agent on a coordinator without threads never sends a thread operation', async () => {
  const frames: any[] = []; const client = new AgentClient({ config: { machine, privateKey: '', coordinator: 'https://example.invalid' } as never, runtime: randomUUID(), peers: true, summary: () => ({ localId: 'l', cwd: '/', state: 'idle', pending: false }), execute: () => 'invoked', status: () => {} });
  const state = client as any; state.ready = true; state.peerReady = true; state.ws = { readyState: 1, bufferedAmount: 0, send: (value: string) => frames.push(JSON.parse(value)) };
  assert.deepEqual(await client.peer({ method: 'thread_family' }), { kind: 'error', error: 'unsupported' }); assert.equal(frames.length, 0);
  state.threadsReady = true; void client.peer({ method: 'thread_family' });
  assert.deepEqual(await client.peer({ method: 'archive_session', archived: true }), { kind: 'error', error: 'unsupported' });
  // A 0.5 coordinator drops the connection on peer methods it does not know.
  const question = randomUUID();
  assert.deepEqual(await client.peer({ method: 'thread_answer', to: 'child', question, forward: true }), { kind: 'error', error: 'unsupported' });
  assert.deepEqual(await client.peer({ method: 'file_changed', id: randomUUID(), paths: ['/work/a.md'] }), { kind: 'error', error: 'unsupported' });
  assert.deepEqual(frames.map(frame => frame.operation), [{ method: 'thread_family' }]);
  state.threadAnswersReady = true; state.fileChangesReady = true;
  void client.peer({ method: 'thread_answer', to: 'child', question, forward: true }); void client.peer({ method: 'file_changed', id: randomUUID(), paths: ['/work/a.md'] });
  assert.deepEqual(frames.map(frame => frame.operation.method), ['thread_family', 'thread_answer', 'file_changed']);
  for (const pending of state.peerPending.values()) pending.finish({ kind: 'error', error: 'unavailable' });
});

test('the registered frame names thread_answer and file_changed support only to agents that ask', async () => {
  // 0.5 agents parse the registered frame strictly and disconnect on fields they do not know.
  const h = await harness(); const config = await h.enroll();
  const registered = (headers: Record<string, string>) => new Promise<any>(resolve => {
    const agent = new FakeAgent(config, randomUUID(), { peers: true, messageChannels: true, headers });
    agent.ws.on('message', data => { const frame = JSON.parse(data.toString()); if (frame.type === 'registered') { agent.close(); resolve(frame); } });
  });
  try {
    const old = await registered({});
    assert.equal('threadAnswers' in old, false); assert.equal('fileChanges' in old, false);
    const current = await registered({ [THREAD_ANSWER_HEADER]: '1', [FILE_CHANGES_HEADER]: '1' });
    assert.equal(current.threadAnswers, true); assert.equal(current.fileChanges, true);
  } finally { await h.close(); }
});

test('thread_family lists the caller\'s relatives with thread metadata', async () => {
  const w = world();
  try {
    const root = w.add('root'), a = w.add('claude:' + randomUUID(), root), b = w.add('b', root, { online: false, state: 'working', pending: true, lastActivity: 9 }), a1 = w.add('a1', a), stranger = w.add('stranger');
    w.threads.rename(b, 'Second topic'); w.threads.report(b, randomUUID(), 77, 'All\n done'); w.threads.archive(b, true);
    const seen = await threadPeer(w.deps, a, { method: 'thread_family' }); assert.equal(peerResult.safeParse(seen).success, true); if (seen.kind !== 'family') throw new Error('Expected family');
    assert.deepEqual([seen.self.localId, seen.parent?.localId, seen.root.localId, seen.children.map(e => e.localId), seen.siblings.map(e => e.localId)], [a.localId, 'root', 'root', ['a1'], ['b']]);
    assert.equal(seen.self.harness, 'claude'); assert.equal(seen.self.session, a.id);
    assert.partialDeepStrictEqual(seen.siblings[0], { tags: { origin: 'operator' }, state: 'ended', pending: false, title: 'Second topic', harness: 'pi', lastActivity: 9, archived: true, report: { at: 77, excerpt: 'All done', seen: false } });
    const deep = await threadPeer(w.deps, a1, { method: 'thread_family' }); assert.equal(deep.kind === 'family' && deep.root.localId, 'root'); assert.equal(deep.kind === 'family' && deep.parent?.localId, a.localId);
    const alone = await threadPeer(w.deps, stranger, { method: 'thread_family' }); assert.partialDeepStrictEqual(alone, { kind: 'family', children: [], siblings: [] }); assert.equal(alone.kind === 'family' && alone.parent, undefined);
    w.members.delete(JSON.stringify([machine, 'root']));
    const orphan = await threadPeer(w.deps, a, { method: 'thread_family' }); assert.equal(orphan.kind === 'family' && orphan.parent, undefined); assert.equal(orphan.kind === 'family' && orphan.root.localId, a.localId);
  } finally { w.close(); }
});

test('ephemeral creation and explicit done reports carry through the agent operation; blocked reports never mark done', async () => {
  const w = world();
  try {
    const root = w.add('root'), child = w.add('child', root);
    await threadPeer(w.deps, root, start({ ephemeral: true })); assert.equal(w.created[0].ephemeral, true);
    const report = { method: 'thread_report' as const, id: randomUUID(), requestedAt: 1, text: 'Verified.', done: true };
    w.state.status = 'rejected_busy'; await threadPeer(w.deps, child, report); assert.equal(w.threads.get(child)?.done, 0);
    w.state.status = 'accepted'; await threadPeer(w.deps, child, report); assert.equal(w.threads.get(child)?.done, 1);
    assert.match(w.sent.at(-1)!.message.text, /I think I am done/);
    await threadPeer(w.deps, child, { ...report, id: randomUUID(), done: false }); assert.equal(w.threads.get(child)?.done, 0);
  } finally { w.close(); }
});

test('thread_message and thread_report address only the family and stamp the relation', async () => {
  const w = world();
  try {
    const root = w.add('root'), a = w.add('a', root), b = w.add('b', root), a1 = w.add('a1', a), twin = w.add('b', root, { machine: other }), stranger = w.add('stranger');
    w.threads.rename(a, 'First topic');
    assert.equal((await threadPeer(w.deps, a, message('parent', { mode: 'steer', onBehalfOfOperator: true }))).kind, 'message');
    assert.partialDeepStrictEqual(w.sent[0], { source: { localId: 'a' }, target: { localId: 'root' }, message: { text: 'hello', mode: 'steer', onBehalfOfOperator: true, thread: { relation: 'child', title: 'First topic' } } });
    await threadPeer(w.deps, a, message('a1')); assert.deepEqual(w.sent[1].message.thread, { relation: 'parent', title: 'First topic' });
    await threadPeer(w.deps, twin, message('a')); assert.deepEqual(w.sent[2].message.thread, { relation: 'sibling', title: 'Session b' });
    await threadPeer(w.deps, a, message('b', { machine: other })); assert.equal(w.sent[3].target.machine, other);
    // The same localId on two machines needs the machine; nothing outside parent, children and siblings resolves.
    assert.deepEqual(await threadPeer(w.deps, a, message('b')), { kind: 'error', error: 'invalid' });
    assert.deepEqual(await threadPeer(w.deps, a, message('a')), { kind: 'error', error: 'invalid' });
    for (const [from, to] of [[a, 'stranger'], [a1, 'root'], [root, 'a1'], [stranger, 'parent'], [b, 'a1'], [a, 'root:x']] as const) assert.deepEqual(await threadPeer(w.deps, from, message(to)), { kind: 'error', error: 'not_found' }, `${from.localId} to ${to}`);
    assert.deepEqual(await threadPeer(w.deps, a, message('a1', { machine: other })), { kind: 'error', error: 'not_found' });
    assert.equal(w.sent.length, 4);

    const id = randomUUID(); const report = { method: 'thread_report' as const, id, text: '## Done\nThe build is green.', requestedAt: 1 };
    assert.deepEqual(await threadPeer(w.deps, root, report), { kind: 'error', error: 'not_found' });
    assert.deepEqual(await threadPeer(w.deps, a, report, 500), { kind: 'message', id, status: 'accepted' });
    assert.partialDeepStrictEqual(w.sent[4], { target: { localId: 'root' }, message: { mode: 'follow_up', thread: { relation: 'child', report: true, title: 'First topic' } } });
    const delivered = scopedPeerId(`peer/${machine}/a`, id);
    assert.partialDeepStrictEqual(w.threads.get(a), { reportId: delivered, reportAt: 500, reportExcerpt: '## Done The build is green.', reportSeen: 0 }); assert.deepEqual(w.changed, [{ machine, localId: 'a' }]);
    // A status repeat of the same report keeps what the operator already opened.
    w.threads.seen(a); await threadPeer(w.deps, a, report, 900); assert.partialDeepStrictEqual(w.threads.get(a), { reportAt: 500, reportSeen: 1 });
    // A report that was not delivered is not stored.
    w.state.status = 'approval_pending'; await threadPeer(w.deps, a, { ...report, id: randomUUID(), text: 'later' }, 950); assert.equal(w.threads.get(a)!.reportId, delivered);
    w.members.delete(JSON.stringify([machine, 'root'])); assert.deepEqual(await threadPeer(w.deps, a, { ...report, id: randomUUID() }), { kind: 'error', error: 'not_found' });
  } finally { w.close(); }
});

test('thread_rename covers the caller and every session in its family, whoever started it', async () => {
  const w = world();
  try {
    const root = w.add('root'), mine = w.add('mine', root, { creator: root }), theirs = w.add('theirs', root), nested = w.add('nested', mine, { creator: root });
    const rename = (title: string, thread?: string) => peerOperation.parse({ method: 'thread_rename', title, ...(thread ? { thread } : {}) }) as Extract<ReturnType<typeof peerOperation.parse>, { method: 'thread_rename' }>;
    assert.deepEqual(await threadPeer(w.deps, mine, rename(' Own title ')), { kind: 'thread', localId: 'mine', machine, title: 'Own title' }); assert.equal(w.threads.get(mine)!.title, 'Own title');
    assert.deepEqual(await threadPeer(w.deps, mine, rename('Again', 'mine')), { kind: 'thread', localId: 'mine', machine, title: 'Again' });
    assert.equal((await threadPeer(w.deps, root, rename('By creator', 'mine'))).kind, 'thread'); assert.equal(w.threads.get(mine)!.title, 'By creator');
    assert.equal((await threadPeer(w.deps, root, rename('By parent', 'theirs'))).kind, 'thread'); assert.equal(w.threads.get(theirs)!.title, 'By parent');
    assert.equal((await threadPeer(w.deps, mine, rename('By sibling', 'theirs'))).kind, 'thread'); assert.equal(w.threads.get(theirs)!.title, 'By sibling');
    assert.equal((await threadPeer(w.deps, mine, rename('By child', 'parent'))).kind, 'thread'); assert.equal(w.threads.get(root)!.title, 'By child');
    assert.deepEqual(await threadPeer(w.deps, root, rename('No', 'nested')), { kind: 'error', error: 'not_found' });
    assert.equal(w.threads.get(nested)!.title, null); assert.equal(w.changed.length, 6);
  } finally { w.close(); }
});

test('thread_create starts a thread in any turn, however many threads run and however deep the family is', async () => {
  const w = world();
  try {
    const root = w.add('claude:' + randomUUID());
    const first = start({ title: 'Flaky test', harness: 'codex', model: 'openai/gpt', onBehalfOfOperator: true });
    assert.deepEqual(await threadPeer(w.deps, root, first), { kind: 'thread', id: first.id, title: 'Flaky test', status: 'starting' });
    assert.deepEqual(w.created[0], { id: first.id, mode: 'brief', title: 'Flaky test', brief: 'Look into the flaky test', harness: 'codex', model: 'openai/gpt' });
    for (const bad of [{ brief: undefined }, { at: 'entry-1' }]) assert.deepEqual(await threadPeer(w.deps, root, start(bad)), { kind: 'error', error: 'invalid' }, JSON.stringify(bad));
    assert.equal((await threadPeer(w.deps, root, start({ mode: 'fork', harness: 'codex' }))).kind, 'thread');
    assert.equal((await threadPeer(w.deps, w.add('codex:' + randomUUID()), start({ mode: 'fork', harness: 'claude' }))).kind, 'thread');
    assert.equal((await threadPeer(w.deps, root, start({ mode: 'fork', brief: undefined, at: 'entry-1', harness: 'claude' }))).kind, 'thread');
    for (let i = 0; i < 12; i++) w.add(`run-${i}`, root, { creator: root });
    for (let i = 0; i < 6; i++) assert.equal((await threadPeer(w.deps, root, start())).kind, 'thread');
    let level = w.add('level-0');
    for (let i = 1; i <= 6; i++) level = w.add(`level-${i}`, level);
    assert.equal((await threadPeer(w.deps, level, start())).kind, 'thread');
  } finally { w.close(); }
});

test('a session moves and detaches threads below it; the Dispatcher moves and renames any session', async () => {
  const w = world();
  try {
    const root = w.add('root'), child = w.add('child', root), grandchild = w.add('grand', child), stranger = w.add('stranger'), dispatcher = w.add('dispatcher');
    const move = (source: ThreadCaller, thread: string, parent: string | null) => threadPeer(w.deps, source, peerOperation.parse({ method: 'thread_move', thread, parent }) as never);
    const parentOf = (row: Conversation) => w.threads.parent(row)?.localId ?? null;
    assert.deepEqual(await move(root, 'grand', 'root'), { kind: 'thread', localId: 'grand', machine, parent: { machine, localId: 'root' } });
    assert.equal(parentOf(grandchild), 'root');
    assert.equal((await move(root, 'grand', null) as { parent?: unknown }).parent, null);
    assert.equal(parentOf(grandchild), null);
    assert.deepEqual(await move(child, 'stranger', 'child'), { kind: 'error', error: 'not_found' });
    assert.deepEqual(await move(root, 'child', 'stranger'), { kind: 'error', error: 'not_found' });
    w.state.dispatcher = 'dispatcher';
    assert.equal((await move(dispatcher, 'stranger', 'child') as { kind: string }).kind, 'thread');
    assert.equal(parentOf(stranger), 'child');
    assert.deepEqual(await move(dispatcher, 'root', 'stranger'), { kind: 'error', error: 'invalid' });
    const renamed = await threadPeer(w.deps, dispatcher, peerOperation.parse({ method: 'thread_rename', title: 'Renamed', thread: 'root' }) as never);
    assert.equal((renamed as { localId?: string }).localId, 'root');
    assert.deepEqual(await threadPeer(w.deps, child, peerOperation.parse({ method: 'thread_rename', title: 'x', thread: 'dispatcher' }) as never), { kind: 'error', error: 'not_found' });
  } finally { w.close(); }
});
