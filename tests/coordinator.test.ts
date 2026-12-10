import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { FakeAgent, harness, until, sleep } from '../packages/test-fixtures/fakes.ts';

const control = (session: string) => ({ id: randomUUID(), session, requestedAt: Date.now(), control: { kind: 'prompt', text: 'TOP_SECRET_PROMPT' } });
test('distinct retained conversations cannot block new agents, reconnects, inventory or search', async () => {
  const h = await harness(); const config = await h.enroll(); let agent: FakeAgent | undefined;
  try {
    const insert = h.app.store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)');
    const now = Date.now();
    h.app.store.transaction(() => {
      for (let i = 0; i < 1500; i++) {
        const localId = `conversation-${i}`;
        insert.run(`old-${i}`, config.machine, `runtime-${i}`, localId, JSON.stringify({ localId, cwd: '/fixture', name: `retained-${i}`, state: 'idle', pending: false }), now + i, 'offline');
      }
    });
    agent = new FakeAgent(config);
    await until(() => agent!.registered || agent!.closed);
    assert.equal(agent.registered, true);
    assert.equal(h.app.store.count('sessions'), 1501);
    const first = h.app.inventory();
    assert.equal(first.sessions.length, 1501);
    assert.ok(first.sessions.some(row => row.id === 'old-0'));
    assert.ok(first.sessions.some(row => row.runtime === agent!.runtime && row.controllable));
    await h.login();
    const search = await h.request('/api/search', { query: 'retained-0' });
    assert.equal(search.status, 200);
    assert.ok(JSON.stringify(await search.json()).includes('old-0'));
    const runtime = agent.runtime;
    agent.close();
    await until(() => h.app.inventory().sessions.find(row => row.runtime === runtime)?.status === 'offline');
    agent = new FakeAgent(config, runtime);
    await until(() => agent!.registered || agent!.closed);
    assert.equal(agent.registered, true);
    assert.equal(h.app.store.count('sessions'), 1501);
  } finally { agent?.close(); await h.close(); }
});
test('two machines with same local ID, command acceptance/results, duplicate and cross-agent denial', async () => {
  const h = await harness(); const agents: FakeAgent[] = [];
  try {
    await h.login(); const a = new FakeAgent(await h.enroll('A')); const b = new FakeAgent(await h.enroll('B')); agents.push(a, b);
    await until(() => a.registered && b.registered);
    const sessions = h.app.inventory().sessions; assert.equal(sessions.length, 2); assert.notEqual(sessions[0].id, sessions[1].id);
    assert.equal(sessions[0].localId, sessions[1].localId); assert.equal(sessions[0].summary.cwd, '/full/workspace');
    const target = sessions.find(s => s.runtime === a.runtime)!; const request = control(target.id);
    assert.equal((await h.request('/api/control', request)).status, 202);
    await until(() => a.commands.length === 1); assert.equal(b.commands.length, 0);
    assert.equal((await h.request('/api/control', request)).status, 200); await sleep(30); assert.equal(a.commands.length, 1);
    assert.equal((await h.request('/api/control', { ...request, control: { kind: 'abort' } })).status, 409);
    b.result(a.commands[0]); b.send({ v: 1, type: 'event', event: 'tool_started' });
    await until(() => h.app.inventory().sessions.find(s => s.runtime === b.runtime)!.activity.length > 0);
    assert.equal(b.closed, false); assert.equal(h.app.inventory().commands.find(c => c.id === request.id)?.status, 'accepted');
    a.result(a.commands[0]); await until(() => h.app.inventory().commands.some(c => c.id === request.id && c.status === 'invoked'));
    a.result(a.commands[0]); await sleep(30); assert.equal(a.closed, false);
    a.result(a.commands[0], 'failed'); a.send({ v: 1, type: 'event', event: 'tool_started' });
    await until(() => h.app.inventory().sessions.find(s => s.runtime === a.runtime)!.activity.length > 0); assert.equal(a.closed, false);
    assert.equal(h.app.inventory().commands.find(c => c.id === request.id)?.status, 'invoked');
    const rows = JSON.stringify(h.app.store.db.prepare('SELECT * FROM commands').all()); assert.equal(rows.includes('TOP_SECRET_PROMPT'), false);
    for (const name of ['coordinator.sqlite', 'coordinator.sqlite-wal', 'admin-token']) assert.equal(statSync(join(h.dir, name)).mode & 0o777, 0o600);
  } finally { agents.forEach(a => a.close()); await h.close(); }
});
test('new controls never reach older connected agents without an explicit capability', async () => {
  const h = await harness(); const config = await h.enroll(); const legacy = new FakeAgent(config); const current = new FakeAgent(config, randomUUID(), { advancedControls: true });
  try {
    await h.login(); await until(() => legacy.registered && current.registered);
    const sessions = h.app.inventory().sessions;
    const older = sessions.find(item => item.runtime === legacy.runtime)!;
    const newer = sessions.find(item => item.runtime === current.runtime)!;
    assert.equal(older.advancedControls, false);
    assert.equal(newer.advancedControls, true);
    const request = (session: string) => ({ id: randomUUID(), session, requestedAt: Date.now(), control: { kind: 'model', provider: 'openai-codex', modelId: 'gpt-6.1-sol' } });
    const denied = request(older.id);
    assert.equal((await h.request('/api/control', denied)).status, 409);
    assert.equal(h.app.inventory().commands.find(item => item.id === denied.id)?.status, 'rejected_unsupported');
    assert.equal(legacy.commands.length, 0);
    assert.equal(legacy.closed, false);
    assert.equal((await h.request('/api/control', { ...denied, id: randomUUID(), control: { kind: 'prompt', text: 'still works' } })).status, 202);
    await until(() => legacy.commands.length === 1);
    const accepted = request(newer.id);
    assert.equal((await h.request('/api/control', accepted)).status, 202);
    await until(() => current.commands.length === 1);
    current.result(current.commands[0]);
    await until(() => h.app.inventory().commands.some(item => item.id === accepted.id && item.status === 'invoked'));
  } finally { legacy.close(); current.close(); await h.close(); }
});

test('todo snapshots appear only for live-content sessions and persist after disconnect', async () => {
  const h = await harness(); const config = await h.enroll(); const a = new FakeAgent(config, randomUUID(), { content: true });
  try {
    await until(() => a.registered);
    const tasks = [{ id: 1, subject: 'Review', status: 'in_progress', activeForm: 'reviewing' }];
    a.send({ v: 1, type: 'todos', tasks });
    await until(() => h.app.inventory().sessions[0].todos?.length === 1);
    assert.deepEqual(h.app.inventory().sessions[0].todos, tasks);
    // Checklists are persisted per conversation so the Work board keeps them while the session is offline.
    a.close(); await until(() => h.app.inventory().sessions[0].status === 'offline'); assert.deepEqual(h.app.inventory().sessions[0].todos, tasks);
    const b = new FakeAgent(config, randomUUID(), { content: false }); b.summary = { ...b.summary, localId: 'no-content-session' };
    try { await until(() => b.registered); b.send({ v: 1, type: 'todos', tasks }); b.send({ v: 1, type: 'event', event: 'tool_started' }); await until(() => h.app.inventory().sessions.find(row => row.runtime === b.runtime)!.activity.length > 0); assert.equal(b.closed, false); assert.equal(h.app.inventory().sessions.find(row => row.runtime === b.runtime)!.todos, undefined); }
    finally { b.close(); }
  } finally { a.close(); await h.close(); }
});

test('remote questionnaires are scoped to a live request and never redelivered after disconnect', async () => {
  const h = await harness(); const a = new FakeAgent(await h.enroll());
  try {
    await until(() => a.registered);
    const session = h.app.inventory().sessions[0].id;
    const request = { id: randomUUID(), questions: [{ question: 'Which one?', header: 'Choice', multiSelect: false, options: [{ label: 'A', description: 'First' }, { label: 'B', description: 'Second' }] }] };
    const answer = { session, response: { id: request.id, cancelled: false, answers: [{ questionIndex: 0, selected: [1] }] } };
    assert.equal((await h.request('/api/question-answer', answer)).status, 401);
    await h.login();
    assert.equal((await h.request('/api/question-answer', answer)).status, 409);
    a.send({ v: 1, type: 'question', request });
    await until(() => h.app.inventory().sessions[0].question?.id === request.id);
    assert.deepEqual(h.app.inventory().sessions[0].question, request);
    assert.equal((await h.request('/api/question-answer', { ...answer, response: { ...answer.response, id: randomUUID() } })).status, 409);
    assert.equal((await h.request('/api/question-answer', { ...answer, response: { ...answer.response, answers: [{ questionIndex: 0, selected: [7] }] } })).status, 400);
    assert.equal((await h.request('/api/question-answer', answer)).status, 202);
    await until(() => a.questionAnswers.length === 1);
    assert.deepEqual(a.questionAnswers[0], answer.response);
    assert.equal((await h.request('/api/question-answer', answer)).status, 409);
    assert.equal(h.app.inventory().sessions[0].question, undefined);
    a.send({ v: 1, type: 'question', request });
    await until(() => h.app.inventory().sessions[0].question?.id === request.id);
    a.close(); await until(() => h.app.inventory().sessions[0].question === undefined);
    assert.equal((await h.request('/api/question-answer', answer)).status, 409);
  } finally { a.close(); await h.close(); }
});

test('stale, disconnect and reconnect: stable runtime inventory, no offline queue or redelivery', async () => {
  const h = await harness(100); const config = await h.enroll(); const a = new FakeAgent(config, randomUUID(), { autoHeartbeat: false }); let b: FakeAgent | undefined;
  try {
    await h.login(); await until(() => a.registered);
    const session = h.app.inventory().sessions[0].id;
    const request = control(session); await h.request('/api/control', request); await until(() => a.commands.length === 1);
    await until(() => h.app.inventory().sessions[0].status === 'stale');
    assert.equal((await h.request('/api/control', control(session))).status, 409);
    await until(() => a.closed);
    assert.equal(h.app.inventory().sessions[0].status, 'offline');
    b = new FakeAgent(config, a.runtime); await until(() => b!.registered);
    assert.equal(h.app.inventory().sessions.length, 1); assert.equal(b.commands.length, 0);
    assert.equal(h.app.inventory().commands.find(c => c.id === request.id)?.status, 'uncertain');
    b.result(a.commands[0]); await until(() => h.app.inventory().commands.find(c => c.id === request.id)?.status === 'invoked');
  } finally { a.close(); b?.close(); await h.close(); }
});
test('one-time enrollment, cookie/auth/origin checks, malformed frames and revoke', async () => {
  const h = await harness(); const agents: FakeAgent[] = [];
  try {
    assert.equal((await h.request('/api/inventory')).status, 401);
    assert.equal((await h.request('/api/login', { token: 'a'.repeat(64) })).status, 401);
    const login = await h.login(); const cookie = login.headers.get('set-cookie')!;
    for (const flag of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/']) assert.ok(cookie.includes(flag));
    assert.equal((await h.request('/api/inventory', undefined, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await h.request('/api/control', {}, { Origin: '' })).status, 403);
    const config = await h.enroll();
    const reuse = await fetch(h.origin + '/api/enroll', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: config.token, label: 'reuse', publicKey: config.publicKey }) }); assert.equal(reuse.status, 400);
    const browserEnroll = await h.request('/api/enroll', { token: config.token, label: 'browser', publicKey: config.publicKey }); assert.equal(browserEnroll.status, 403);
    const bad = new FakeAgent(config, randomUUID(), { badSignature: true }); agents.push(bad); await until(() => bad.closed); assert.equal(bad.registered, false);
    const origin = new FakeAgent(config, randomUUID(), { origin: h.origin }); agents.push(origin); await until(() => origin.closed); assert.equal(origin.registered, false);
    const malformed = new FakeAgent(config); agents.push(malformed); await until(() => malformed.registered); malformed.send({ v: 999, type: 'heartbeat' }); malformed.send({ v: 1, type: 'event', event: 'tool_started' }); await until(() => h.app.inventory().sessions.find(row => row.runtime === malformed.runtime)!.activity.length > 0); assert.equal(malformed.closed, false);
    const a = new FakeAgent(config); agents.push(a); await until(() => a.registered);
    h.app.store.db.prepare('UPDATE machines SET revoked=1 WHERE id=?').run(config.machine);
    const target = h.app.inventory().sessions.find(s => s.runtime === a.runtime)!;
    assert.equal((await h.request('/api/control', control(target.id))).status, 409);
    await until(() => a.closed);
    const revoked = new FakeAgent(config); agents.push(revoked); await until(() => revoked.closed); assert.equal(revoked.registered, false);
    assert.equal((await h.request('/api/logout', {})).status, 200);
    assert.equal((await h.request('/api/inventory')).status, 401);
    assert.equal(readFileSync(join(h.dir, 'coordinator.sqlite')).includes(Buffer.from(config.privateKey)), false);
  } finally { agents.forEach(a => a.close()); await h.close(); }
});

test('multibyte control fitting HTTP but exceeding command frame is rejected before acceptance without disconnect', async () => {
  const { MAX_FRAME, COMMAND_TTL } = await import('../packages/protocol/src/index.ts');
  const h = await harness(500); const a = new FakeAgent(await h.enroll());
  try {
    await h.login(); await until(() => a.registered);
    const session = h.app.inventory().sessions[0];
    const request = { id: randomUUID(), session: session.id, requestedAt: Date.now(), control: { kind: 'prompt', text: '€'.repeat(540) + 'é'.repeat(15460) } };
    const frame = { v: 1, type: 'command', id: request.id, runtime: session.runtime, localId: session.localId, seq: 1, issuedAt: request.requestedAt, expiresAt: request.requestedAt + COMMAND_TTL, control: request.control };
    assert.ok(Buffer.byteLength(JSON.stringify(request), 'utf8') <= MAX_FRAME);
    assert.ok(Buffer.byteLength(JSON.stringify(frame), 'utf8') > MAX_FRAME);
    assert.equal((await h.request('/api/control', request)).status, 413);
    assert.equal(h.app.store.count('commands'), 0);
    assert.equal(h.app.store.db.prepare('SELECT * FROM counters WHERE runtime=?').get(session.runtime), undefined);
    assert.equal(a.closed, false); assert.equal(a.commands.length, 0);
    assert.equal(h.app.inventory().sessions[0].controllable, true);
    // Retry of rejected bytes must not surprise-dispatch; a corrected request remains usable.
    assert.equal((await h.request('/api/control', request)).status, 413);
    const corrected = { ...request, control: { kind: 'prompt', text: 'fits' } };
    assert.equal((await h.request('/api/control', corrected)).status, 202);
    await until(() => a.commands.length === 1);
    assert.equal(a.commands[0].seq, 1); assert.deepEqual(a.commands[0].control, corrected.control);
    a.result(a.commands[0]); await until(() => h.app.inventory().commands[0]?.status === 'invoked');
    assert.equal((await h.request('/api/control', corrected)).status, 200);
    assert.equal(h.app.store.count('commands'), 1); assert.equal(a.commands.length, 1); assert.equal(a.closed, false);
  } finally { a.close(); await h.close(); }
});

test('live content frames require a registered generation, honor opt-out, and never reach command handling', async () => {
  const h = await harness(); const config = await h.enroll();
  const live = new FakeAgent(config, randomUUID(), { content: true });
  const optedOut = new FakeAgent(config, randomUUID(), { content: false, autoHeartbeat: false });
  optedOut.summary = { ...optedOut.summary, localId: 'opted-out-session' };
  try {
    await h.login();
    await until(() => live.registered && optedOut.registered);
    assert.ok(live.captureGeneration);
    const session = h.app.inventory().sessions.find(s => s.runtime === live.runtime)!;
    assert.equal(session.content?.mode, 'live');
    const disabled = h.app.inventory().sessions.find(s => s.runtime === optedOut.runtime)!;
    assert.equal(disabled.content?.mode, 'disabled');
    const messageRow = { id: randomUUID(), kind: 'message', role: 'user', text: 'hello from the TUI', state: 'complete', truncated: false };
    live.content(1, messageRow);
    await until(() => (h.app.liveContent.view(h.app.inventory().sessions.find(s => s.runtime === live.runtime)!.id)?.rows.length ?? 0) === 1);
    const applied = h.app.liveContent.view(session.id)!;
    assert.equal(applied.mode, 'live');
    assert.equal(applied.connected, true);
    assert.equal(applied.rows[0].row.kind === 'message' && applied.rows[0].row.text, 'hello from the TUI');
    // A stale generation must not be applied, while subsequent valid frames remain usable.
    live.content(2, { ...messageRow, id: randomUUID() }, { generation: randomUUID() });
    live.send({ v: 1, type: 'event', event: 'tool_started' });
    await until(() => h.app.inventory().sessions.find(s => s.runtime === live.runtime)!.activity.length > 0);
    const refused = h.app.liveContent.view(session.id)!;
    assert.equal(refused.connected, true); assert.equal(live.closed, false);
    assert.equal(refused.rows.length, 1);
    assert.equal(refused.rows[0].row.kind === 'message' && refused.rows[0].row.text, 'hello from the TUI');
    // Opted-out sessions never accept content, even if a frame is forged for them.
    optedOut.content(1, messageRow); optedOut.send({ v: 1, type: 'event', event: 'tool_started' });
    await until(() => h.app.inventory().sessions.find(s => s.runtime === optedOut.runtime)!.activity.length > 0); assert.equal(optedOut.closed, false);
    const disabledView = h.app.liveContent.view(h.app.inventory().sessions.find(s => s.runtime === optedOut.runtime)!.id)!;
    assert.equal(disabledView.mode, 'disabled'); assert.equal(disabledView.rows.length, 0);
    // Content cannot carry a command: the session still has no accepted commands and stays controllable.
    assert.equal(h.app.inventory().commands.length, 0);
    assert.equal(h.app.inventory().sessions.find(s => s.runtime === optedOut.runtime)!.controllable, true);
  } finally { live.close(); optedOut.close(); await h.close(); }
});

test('inventory carries only a content summary while /api/content serves rows for the selected session', async () => {
  const h = await harness(); const config = await h.enroll();
  const agent = new FakeAgent(config, randomUUID(), { content: true });
  try {
    await until(() => agent.registered);
    const sessionId = h.app.inventory().sessions[0].id;
    agent.content(1, { id: randomUUID(), kind: 'message', role: 'user', text: 'only-in-content-endpoint', state: 'complete', truncated: false });
    await until(() => (h.app.liveContent.view(sessionId)?.rows.length ?? 0) === 1);
    await h.login();
    const inventory = await h.request('/api/inventory');
    const text = await inventory.text();
    assert.equal(text.includes('only-in-content-endpoint'), false);
    const summary = (JSON.parse(text).sessions[0].content as { rowCount: number; rows?: unknown });
    assert.equal(summary.rowCount, 1);
    assert.equal(summary.rows, undefined);
    const view = (await (await h.request(`/api/content?session=${encodeURIComponent(sessionId)}`)).json() as { content: { rows: { row: { text: string } }[] } }).content;
    assert.equal(view.rows[0].row.text, 'only-in-content-endpoint');
    assert.equal((await fetch(`${h.origin}/api/content?session=${encodeURIComponent(sessionId)}`)).status, 401);
    assert.equal((await h.request('/api/content?session=does-not-exist')).status, 404);
  } finally { agent.close(); await h.close(); }
});

test('image previews are generation-scoped, bounded, served as bytes and cleared with the capture', async () => {
  const h = await harness(); const config = await h.enroll();
  const agent = new FakeAgent(config, randomUUID(), { content: true });
  try {
    await until(() => agent.registered);
    const sessionId = h.app.inventory().sessions[0].id;
    const toolRow = { id: 'c'.repeat(64), kind: 'tool', name: 'bash', input: '{}', output: 'captured', details: '', state: 'running', media: 1, truncated: false };
    agent.content(1, toolRow);
    await until(() => (h.app.liveContent.view(sessionId)?.rows.length ?? 0) === 1);
    agent.media(toolRow.id, 'image/png', 'aGVsbG8=', { seq: 2 });
    await until(() => (h.app.liveContent.view(sessionId)?.media?.length ?? 0) === 1);
    assert.equal(h.app.liveContent.view(sessionId)!.media![0].mime, 'image/png');
    await h.login();
    const image = await h.request(`/api/media?session=${encodeURIComponent(sessionId)}&row=${toolRow.id}`);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.equal(await image.text(), 'hello');
    assert.equal((await fetch(`${h.origin}/api/media?session=${encodeURIComponent(sessionId)}&row=${toolRow.id}`)).status, 401);
    assert.equal((await h.request(`/api/media?session=${encodeURIComponent(sessionId)}&row=${'d'.repeat(64)}`)).status, 404);
    // Previews for an unknown row are ignored, and a wrong generation is refused outright.
    agent.media('d'.repeat(64), 'image/png', 'aGVsbG8=', { seq: 3 });
    agent.media(toolRow.id, 'image/png', 'aGVsbG8=', { generation: randomUUID(), seq: 4 });
    agent.send({ v: 1, type: 'event', event: 'tool_started' }); await until(() => h.app.inventory().sessions[0].activity.length > 0);
    assert.equal(agent.closed, false); assert.equal(h.app.liveContent.view(sessionId)!.media?.length, 1);
    agent.close(); await until(() => h.app.liveContent.retainedMediaBytes === 0);
    assert.equal(h.app.liveContent.retainedMediaBytes, 0);
    assert.equal(h.app.liveContent.view(sessionId)!.media?.length ?? 0, 0);
  } finally { agent.close(); await h.close(); }
});

test('backfilled history keeps its original position and timestamps ahead of live rows', async () => {
  const h = await harness(); const config = await h.enroll();
  const agent = new FakeAgent(config, randomUUID(), { content: true });
  try {
    await until(() => agent.registered);
    const sessionId = h.app.inventory().sessions[0].id;
    const history = { id: randomUUID(), kind: 'message', role: 'user', text: 'earlier request', state: 'complete', truncated: false };
    agent.content(1, history, { history: true, at: 1_600_000_000_000 });
    agent.content(2, { id: randomUUID(), kind: 'message', role: 'assistant', text: 'earlier reply', state: 'complete', truncated: false }, { history: true, at: 1_600_000_001_000 });
    await until(() => (h.app.liveContent.view(sessionId)?.rows.length ?? 0) === 2);
    // A history row that arrives late still belongs before live activity (history keeps arrival
    // order, which the extension always sends chronologically).
    agent.content(3, { id: randomUUID(), kind: 'message', role: 'assistant', text: 'live reply', state: 'complete', truncated: false });
    await until(() => (h.app.liveContent.view(sessionId)?.rows.length ?? 0) === 3);
    agent.content(4, { id: randomUUID(), kind: 'message', role: 'user', text: 'older note', state: 'complete', truncated: false }, { history: true, at: 1_600_000_000_500 });
    await until(() => (h.app.liveContent.view(sessionId)?.rows.length ?? 0) === 4);
    const rows = h.app.liveContent.view(sessionId)!.rows;
    assert.deepEqual(rows.map(entry => entry.row.kind === 'message' && entry.row.text), ['earlier request', 'earlier reply', 'older note', 'live reply']);
    assert.deepEqual(rows.map(entry => entry.history === true), [true, true, true, false]);
    assert.deepEqual(rows.map(entry => entry.at), [1_600_000_000_000, 1_600_000_001_000, 1_600_000_000_500, rows[3].at]);
  } finally { agent.close(); await h.close(); }
});

test('agent-reported git branch passes through to the inventory', async () => {
  const h = await harness(); const agents: FakeAgent[] = [];
  try {
    await h.login(); const a = new FakeAgent(await h.enroll()); agents.push(a);
    a.summary = { ...a.summary, branch: 'feature/x' };
    await until(() => a.registered);
    assert.equal(h.app.inventory().sessions[0].summary.branch, 'feature/x');
    a.summary = { ...a.summary, branch: undefined };
    await until(() => h.app.inventory().sessions[0].summary.branch === undefined);
  } finally { agents.forEach(agent => agent.close()); await h.close(); }
});

test('browser paths serve the app shell; assets stay allowlisted', async () => {
  const h = await harness();
  try {
    const shell = await h.request('/m/11111111-2222-4333-8444-555555555555/some-session');
    assert.equal(shell.status, 200);
    assert.match(shell.headers.get('content-type') ?? '', /text\/html/);
    assert.equal((await h.request('/s/linked-session')).status, 200);
    assert.equal((await h.request('/assets/definitely-missing.js')).status, 404);
    // A raw traversal path never reaches the filesystem branch: the asset allowlist rejects
    // it, so it is served the app shell like any other unknown path.
    const traversal = await new Promise<number | undefined>(resolve => {
      const req = httpRequest(h.origin + '/assets/../../machine.json', res => { res.resume(); resolve(res.statusCode); });
      req.end();
    });
    assert.equal(traversal, 200);
  } finally { await h.close(); }
});
