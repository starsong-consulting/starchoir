import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { LiveContentStore } from '../apps/coordinator/src/live-content.ts';
import { LiveCapture, historyBackfill } from '../packages/pi-extension/src/live-content.ts';
import { HistoryReader } from '../packages/pi-extension/src/history.ts';
import { ToolActivityTracker } from '../packages/pi-extension/src/tool-activity.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import type { ContentRow } from '../packages/protocol/src/index.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';

test('chat rows survive long tool runs and detail retention has separate bounded budgets', () => {
  const saved = new Map<string, string>(); const store = new LiveContentStore({ load: id => saved.get(id), save: (id, rows) => { saved.set(id, rows); } });
  const session = `${randomUUID()}/${randomUUID()}/local`; const generation = store.begin(session, 'live', `${session.split('/')[0]}/local`); let seq = 0;
  const message = (text: string): ContentRow => ({ id: randomUUID(), kind: 'message', role: 'assistant', state: 'complete', text, truncated: false });
  store.apply(session, generation, ++seq, 0, message('before tools'));
  for (let i = 0; i < 250; i++) store.apply(session, generation, ++seq, 0, { id: i.toString(16).padStart(64, '0'), kind: 'tool', name: i % 2 ? 'intercom' : 'bash', input: `private-input-${i}`, output: 'x'.repeat(20_000), details: '', state: 'success', truncated: false });
  store.apply(session, generation, ++seq, 0, message('after tools'));
  const compact = store.compactView(session)!; assert.equal(compact.rows.length, 3); assert.deepEqual(compact.rows.filter(row => row.row.kind === 'message').map(row => row.row.kind === 'message' && row.row.text), ['before tools', 'after tools']);
  const group = compact.rows[1].row; assert.equal(group.kind, 'tool'); if (group.kind !== 'tool') throw new Error('expected group');
  assert.equal(group.groupCount, 250); assert.equal(group.groupConversation, true); assert.equal(group.groupCoordination, true); assert.equal(JSON.stringify(compact).includes('private-input'), false);
  const members = store.toolGroup(session, group.groupId!)!; assert.equal(members.length, 250); assert.equal(JSON.stringify(members).includes('private-input'), false);
  assert.equal(store.toolDetail(session, members[0].row.id), undefined); assert.match(store.toolDetail(session, members.at(-1)!.row.id)!.input, /private-input-249/);
  assert.ok(store.retainedToolDetailBytes <= 1024 * 1024); assert.ok(store.retainedBytes <= 1024 * 1024);
  const revision = store.meta(session)!.revision; const last = members.at(-1)!.row; assert.equal(last.kind, 'tool'); if (last.kind !== 'tool') throw new Error('expected tool');
  assert.equal(revision, store.meta(session)!.revision);
  store.disconnect(session); assert.equal(store.retainedBytes, 0); assert.equal(store.retainedToolDetailBytes, 0);
  const offline = store.compactView(session)!; assert.equal(offline.rows.length, 3); assert.equal(offline.connected, false); assert.equal(store.toolGroup(session, group.groupId!), undefined);
});

test('legacy agents expose only metadata to compact views and serve details on demand within session scope', async () => {
  const h = await harness(); const config = await h.enroll(); const agent = new FakeAgent(config, randomUUID(), { content: true }); const other = new FakeAgent(config, randomUUID(), { content: true });
  try {
    await until(() => agent.registered && other.registered); await h.login();
    const session = h.app.inventory().sessions.find(s => s.runtime === agent.runtime)!.id; const another = h.app.inventory().sessions.find(s => s.runtime === other.runtime)!.id;
    const id = 'a'.repeat(64); agent.content(1, { id, kind: 'tool', name: 'bash', input: 'private-command', output: 'private-output', details: '', state: 'success', truncated: false });
    await until(() => h.app.inventory().sessions.find(s => s.id === session)?.content?.rowCount === 1);
    const view = await (await h.request(`/api/content?session=${encodeURIComponent(session)}&compact=1`)).json() as any;
    assert.equal(JSON.stringify(view).includes('private-command'), false); const group = view.content.rows[0].row.groupId;
    const members = await (await h.request(`/api/tool-group?session=${encodeURIComponent(session)}&group=${group}`)).json() as any; assert.equal(JSON.stringify(members).includes('private-output'), false);
    const detail = await h.request(`/api/tool-detail?session=${encodeURIComponent(session)}&row=${id}`); assert.equal(detail.status, 200); assert.equal((await detail.json() as any).row.output, 'private-output');
    assert.equal((await h.request(`/api/tool-detail?session=${encodeURIComponent(another)}&row=${id}`)).status, 404);
    const legacy = await (await h.request(`/api/content?session=${encodeURIComponent(session)}`)).json() as any; assert.equal(legacy.content.rows[0].row.output, 'private-output');
    agent.close(); await until(() => h.app.inventory().sessions.find(s => s.id === session)?.status === 'offline');
    const offlineGroup = await h.request(`/api/tool-group?session=${encodeURIComponent(session)}&group=${group}`); assert.equal(offlineGroup.status, 200); assert.equal(JSON.stringify(await offlineGroup.json()).includes('private-output'), false);
    const offlineDetail = await h.request(`/api/tool-detail?session=${encodeURIComponent(session)}&row=${id}`); assert.equal(offlineDetail.status, 200); assert.equal(((await offlineDetail.json()) as any).row.output, 'private-output');
  } finally { agent.close(); other.close(); await h.close(); }
});

test('previously persisted tool rows remain available offline on demand', () => {
  const machine = randomUUID(); const session = `${machine}/${randomUUID()}/local`; const group = randomUUID(); const id = 'f'.repeat(64);
  const legacy = JSON.stringify([{ at: 1, group, row: { id, kind: 'tool', name: 'bash', input: 'old command', output: 'old output', details: '', state: 'success', truncated: false } }]);
  const store = new LiveContentStore({ load: () => legacy, save: () => {} });
  const compact = store.compactView(session)!; assert.equal(JSON.stringify(compact).includes('old output'), false);
  assert.equal(store.toolGroup(session, group)?.length, 1); assert.equal(store.toolDetail(session, id)?.output, 'old output');
});

test('lazy history and tool detail requests stay session-scoped and carry no eager payload', async () => {
  const h = await harness(); const config = await h.enroll(); const agent = new FakeAgent(config, randomUUID(), { content: true, history: true, toolDetails: true });
  try {
    await until(() => agent.registered); await h.login(); const session = h.app.inventory().sessions.find(s => s.runtime === agent.runtime)!.id; const liveId = 'c'.repeat(64); const historicId = 'd'.repeat(64);
    const row = (id: string) => ({ id, kind: 'tool' as const, name: 'bash', input: '', output: '', details: '', state: 'success' as const, truncated: false });
    agent.content(1, row(liveId)); await until(() => h.app.inventory().sessions[0].content?.rowCount === 1); assert.equal(agent.toolRequests.length, 0);
    const request = h.request(`/api/tool-detail?session=${encodeURIComponent(session)}&row=${liveId}`); await until(() => agent.toolRequests.length === 1);
    agent.send({ v: 1, type: 'tool_response', id: agent.toolRequests[0].id, row: { ...row(liveId), input: 'requested input', output: 'requested output' } });
    assert.equal(((await (await request).json()) as any).row.output, 'requested output');
    const history = h.request('/api/history', { session, before: null, compact: true }); await until(() => agent.historyRequests.length === 1); assert.equal(agent.historyRequests[0].compact, true);
    agent.send({ v: 1, type: 'history_response', id: agent.historyRequests[0].id, page: { cursor: 'cursor', hasMore: false, rows: [{ at: 1, row: row(historicId), history: true }] } });
    const page = (await (await history).json()) as any; const group = page.page.rows[0].row.groupId; assert.ok(group);
    const members = (await (await h.request(`/api/tool-group?session=${encodeURIComponent(session)}&group=${group}`)).json()) as any; assert.equal(members.rows[0].row.id, historicId);
    const detail = h.request(`/api/tool-detail?session=${encodeURIComponent(session)}&row=${historicId}`); await until(() => agent.toolRequests.length === 2);
    agent.send({ v: 1, type: 'tool_response', id: agent.toolRequests[1].id, row: { ...row(historicId), output: 'history detail' } });
    assert.equal(((await (await detail).json()) as any).row.output, 'history detail');
  } finally { agent.close(); await h.close(); }
});

test('batch frames preserve row order and share the media sequence', async () => {
  const h = await harness(); const config = await h.enroll(); const agent = new FakeAgent(config, randomUUID(), { content: true, toolDetails: true });
  try {
    await until(() => agent.registered); const session = h.app.inventory().sessions[0].id; const first = '1'.repeat(64); const second = '2'.repeat(64);
    const tool = (id: string) => ({ id, kind: 'tool', name: 'bash', input: '', output: '', details: '', state: 'success', truncated: false });
    agent.send({ v: 1, type: 'content_batch', generation: agent.captureGeneration, seq: 1, dropped: 0, rows: [{ row: tool(first), history: true, at: 1 }, { row: tool(second), history: true, at: 2 }] });
    await until(() => h.app.liveContent.view(session)?.rows.length === 2); agent.media(first, 'image/png', 'aGVsbG8=', { seq: 3 });
    await until(() => (h.app.liveContent.view(session)?.media?.length ?? 0) === 1);
    agent.content(4, { id: randomUUID(), kind: 'message', role: 'assistant', text: 'done', state: 'complete', truncated: false });
    await until(() => h.app.liveContent.view(session)?.rows.length === 3); const view = h.app.liveContent.view(session)!; assert.equal(view.gaps, 0); assert.deepEqual(view.rows.slice(0, 2).map(entry => entry.at), [1, 2]);
  } finally { agent.close(); await h.close(); }
});

test('failed live tool searches and offline retention have distinct coverage', async () => {
  const h = await harness(); const config = await h.enroll(); const agent = new FakeAgent(config, randomUUID(), { content: true, toolDetails: true });
  try {
    await until(() => agent.registered); await h.login(); agent.content(1, { id: 'e'.repeat(64), kind: 'tool', name: 'bash', input: '', output: '', details: '', state: 'success', truncated: false });
    await until(() => h.app.inventory().sessions[0].content?.rowCount === 1);
    agent.ws.on('message', data => { if (JSON.parse(data.toString()).type === 'tool_find_request') agent.close(); });
    const result = await (await h.request('/api/search', { query: 'unavailable-needle' })).json() as any; assert.equal(result.partial, true); assert.deepEqual(result.coverage, { offline: 0, unavailable: 1, incomplete: 0, omitted: 0, historyUnavailable: 1 });
    const offline = await (await h.request('/api/search', { query: 'unavailable-needle' })).json() as any; assert.deepEqual(offline.coverage, { offline: 1, unavailable: 0, incomplete: 0, omitted: 0, historyUnavailable: 1 });
  } finally { agent.close(); await h.close(); }
});

test('large groups retain their total count while old tool metadata is discarded', () => {
  const store = new LiveContentStore(); const gen = store.begin('s', 'live');
  for (let index = 1; index <= 530; index++) store.apply('s', gen, index, 0, { id: index.toString(16).padStart(64, '0'), kind: 'tool', name: 'bash', input: '', output: '', details: '', state: 'success', truncated: false });
  const group = store.compactView('s')!.rows[0].row; assert.equal(group.kind, 'tool'); if (group.kind !== 'tool') throw new Error('expected tool group');
  assert.equal(group.groupCount, 530); assert.equal(store.toolGroup('s', group.groupId!)!.length, 500); assert.equal(store.view('s')!.evicted, 30);
});

test('tool detail and historical group caches remain bounded across sessions', () => {
  const store = new LiveContentStore();
  for (let s = 0; s < 8; s++) {
    const session = `s-${s}`; const gen = store.begin(session, 'live');
    for (let index = 1; index <= 80; index++) store.apply(session, gen, index, 0, { id: `${s.toString(16)}${index.toString(16).padStart(63, '0')}`, kind: 'tool', name: 'bash', input: '', output: 'x'.repeat(20_000), details: '', state: 'success', truncated: false });
    for (let page = 0; page < 25; page++) store.compactHistory(session, { cursor: String(page), hasMore: true, rows: Array.from({ length: 20 }, (_, i) => ({ at: i, history: true as const, row: { id: `${s.toString(16)}${(page * 20 + i + 100).toString(16).padStart(63, '0')}`, kind: 'tool' as const, name: 'bash', input: '', output: '', details: '', state: 'success' as const, truncated: false } })) }, true);
  }
  assert.ok(store.retainedToolDetailBytes <= 4 * 1024 * 1024); assert.ok(store.retainedToolHistoryBytes <= 1024 * 1024);
  const history = store.compactHistory('s-0', { cursor: 'last', hasMore: false, rows: [{ at: 1, history: true, row: { id: 'f'.repeat(64), kind: 'tool', name: 'bash', input: '', output: '', details: '', state: 'success', truncated: false } }] }, true);
  assert.ok(history.rows.length); store.applyMedia('s-0', store.view('s-0')!.generation, 'f'.repeat(64), 'image/png', 'aGVsbG8='); assert.ok(store.retainedMediaBytes > 0);
  store.prune(new Set()); assert.equal(store.retainedToolDetailBytes, 0); assert.equal(store.retainedToolHistoryBytes, 0); assert.equal(store.retainedMediaBytes, 0);
});

test('tool updates do not change summary revisions until their status changes', () => {
  const store = new LiveContentStore(); const gen = store.begin('s', 'live'); const id = 'a'.repeat(64);
  const row: Extract<ContentRow, { kind: 'tool' }> = { id, kind: 'tool', name: 'bash', input: 'command', output: '', details: '', state: 'running', truncated: false };
  store.apply('s', gen, 1, 0, row); const revision = store.meta('s')!.revision;
  store.apply('s', gen, 2, 0, { ...row, output: 'new output' }); assert.equal(store.meta('s')!.revision, revision); assert.equal(store.toolDetail('s', id)?.output, 'new output');
  store.apply('s', gen, 3, 0, { ...row, state: 'success', output: 'done' }); assert.notEqual(store.meta('s')!.revision, revision);
});

test('on-demand media participates in the shared frame sequence without inventing a gap', () => {
  const store = new LiveContentStore(); const gen = store.begin('s', 'live'); const id = 'b'.repeat(64);
  const row: Extract<ContentRow, { kind: 'tool' }> = { id, kind: 'tool', name: 'bash', input: '', output: '', details: '', state: 'running', truncated: false };
  store.apply('s', gen, 1, 0, row); store.applyMedia('s', gen, id, 'image/png', 'aGVsbG8=', 2); store.apply('s', gen, 3, 0, { ...row, state: 'success' });
  assert.equal(store.view('s')!.gaps, 0); assert.equal(store.view('s')!.rows[0].row.state, 'success');
});

test('agent transport drops tool updates before queued conversation text when saturated', () => {
  const client = new AgentClient({ config: { url: 'http://localhost', machine: randomUUID(), privateKey: 'fixture' }, runtime: randomUUID(), summary: () => ({ localId: 'l', cwd: '/work', state: 'idle', pending: false }), execute: () => 'invoked', status: () => {} });
  const internal = client as any; internal.ready = true; internal.generation = randomUUID();
  const messageId = randomUUID(); client.content({ id: messageId, kind: 'message', role: 'assistant', text: 'keep this conversation', state: 'complete', truncated: false });
  for (let index = 0; index < 100; index++) client.content({ id: index.toString(16).padStart(64, '0'), kind: 'tool', name: 'bash', input: '', output: '', details: '', state: 'running', truncated: false });
  assert.equal(internal.pending.size, 100); assert.ok(internal.pending.has(messageId)); assert.equal(internal.dropped, 1);
});

test('new agents batch chronological metadata within frame limits', () => {
  const frames: any[] = []; const client = new AgentClient({ config: { url: 'http://localhost', machine: randomUUID(), privateKey: 'fixture' }, runtime: randomUUID(), summary: () => ({ localId: 'l', cwd: '/work', state: 'idle', pending: false }), execute: () => 'invoked', status: () => {} });
  const internal = client as any; internal.ready = true; internal.generation = randomUUID(); internal.lazyTools = true; internal.ws = { readyState: 1, bufferedAmount: 0, send: (payload: string, callback: (error?: Error) => void) => { frames.push(JSON.parse(payload)); callback(); } };
  for (let index = 0; index < 45; index++) client.content({ id: index.toString(16).padStart(64, '0'), kind: 'tool', name: 'bash', input: '', output: '', details: '', state: 'success', truncated: false }, { history: true, at: index });
  internal.flushContent(); internal.flushContent(); internal.flushContent();
  assert.deepEqual(frames.map(frame => [frame.type, frame.seq, frame.rows.length]), [['content_batch', 1, 20], ['content_batch', 21, 20], ['content_batch', 41, 5]]);
  assert.deepEqual(frames.flatMap(frame => frame.rows.map((item: any) => item.at)), Array.from({ length: 45 }, (_, index) => index));
  assert.ok(frames.every(frame => Buffer.byteLength(JSON.stringify(frame)) <= 24 * 1024));
});

test('new agents publish only tool metadata and retain bounded details for on-demand reads', () => {
  const sent: ContentRow[] = []; const media: string[] = []; const capture = new LiveCapture(row => sent.push(row), (_id, _mime, data) => media.push(data), true); const id = 'a'.repeat(64);
  capture.toolStart({ id, name: 'bash', phase: 'started' }, { command: 'private-command' });
  capture.toolUpdate(id, { content: [{ type: 'text', text: 'private-output' }, { type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' }] }, { id, name: 'bash', phase: 'ended', outcome: 'success' });
  assert.ok(sent.every(row => row.kind === 'tool' && row.input === '' && row.output === '' && row.details === ''));
  assert.ok(sent.some(row => row.kind === 'tool' && row.preview === 'private-command'));
  assert.equal(JSON.stringify(sent).includes('private-output'), false);
  assert.match(capture.detail(id)?.input ?? '', /private-command/); assert.equal(capture.detail(id)?.output, 'private-output'); assert.deepEqual(media, []); assert.equal(capture.media(id)?.data, 'aGVsbG8=');
  assert.equal(capture.find([id], ['private-output'], ['host', 'private-output']).match?.rowId, id); assert.deepEqual(capture.find([id], ['missing'], ['private-output']), { match: null, partial: false }); assert.deepEqual(capture.find(['f'.repeat(64)], ['missing'], ['missing']), { match: null, partial: true });
});

test('compact file previews preserve the filename before discarding the arguments', () => {
  const path = '/work/' + 'projects/'.repeat(25) + 'März 05.mp3';
  const rows: ContentRow[] = [];
  const capture = new LiveCapture(row => rows.push(row), () => {}, true);
  const store = new LiveContentStore(), generation = store.begin('files', 'live');
  for (const [index, name] of ['read', 'write', 'edit'].entries()) {
    const id = String(index).repeat(64);
    capture.toolStart({ id, name, phase: 'started' }, { path });
    const row = rows.at(-1)!;
    assert.ok(row.kind === 'tool' && !row.input && row.preview?.startsWith('…') && row.preview.endsWith('März 05.mp3') && row.preview.length <= 160);
    store.apply('files', generation, index + 1, 0, { ...row, name: 'Read', input: JSON.stringify({ file_path: path }), preview: path.slice(0, 160) });
  }
  const group = store.compactView('files')!.rows[0].row;
  assert.ok(group.kind === 'tool' && group.groupId);
  const members = store.toolGroup('files', group.groupId)!;
  assert.equal(members.length, 3);
  assert.ok(members.every(({ row }) => row.kind === 'tool' && !row.input && row.preview?.endsWith('März 05.mp3')));
  store.disconnect('files');
});

test('backfill preserves conversation across large tool runs and history details resolve both id forms', () => {
  const tracker = new ToolActivityTracker();
  const branch: any[] = [{ id: 'before', type: 'message', message: { role: 'user', timestamp: 1, content: 'before' } }];
  for (let i = 0; i < 200; i++) { const raw = `call-${i}`; branch.push({ id: `call-entry-${i}`, type: 'message', message: { role: 'assistant', timestamp: 2 + i * 2, content: [{ type: 'toolCall', id: raw, name: 'bash', arguments: { command: `task-${i}` } }] } }); branch.push({ id: `result-${i}`, type: 'message', message: { role: 'toolResult', timestamp: 3 + i * 2, toolCallId: raw, toolName: 'bash', content: `output-${i}`, isError: false } }); }
  branch.at(-1).message.content = [{ type: 'text', text: 'output-199' }, { type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' }];
  branch.push({ id: 'after', type: 'message', message: { role: 'assistant', timestamp: 1000, content: [{ type: 'text', text: 'after' }] } });
  const backfill = historyBackfill(branch); assert.ok(backfill.length <= 100); assert.deepEqual(backfill.filter(entry => entry.row.kind === 'message').map(entry => entry.row.kind === 'message' && entry.row.text), ['before', 'after']);
  assert.equal(backfill.reduce((total, entry) => total + (entry.row.kind === 'tool' ? 1 + (entry.row.omitted ?? 0) : 0), 0), 200);
  const store = new LiveContentStore(); const generation = store.begin('backfill', 'live'); backfill.forEach((entry, index) => store.apply('backfill', generation, index + 1, 0, entry.row, { history: true, at: entry.at, lazyTools: true }));
  const group = store.compactView('backfill')!.rows.find(entry => entry.row.kind === 'tool')!.row; assert.equal(group.kind === 'tool' && group.groupCount, 200);
  const reader = new HistoryReader(); const id = tracker.id('call-199')!; const detail = reader.detail(branch, id, raw => tracker.id(raw)); assert.equal(detail?.id, id); assert.match(detail?.input ?? '', /task-199/); assert.equal(detail?.output, 'output-199'); assert.equal(reader.media(branch, id, raw => tracker.id(raw))?.data, 'aGVsbG8=');
  const historic = backfill.find(entry => entry.row.kind === 'tool')!.row.id; assert.ok(reader.detail(branch, historic, raw => tracker.id(raw)));
  const page = reader.page(branch, 'after', undefined, true)!; assert.equal(JSON.stringify(page).includes('output-199'), false);
});


test('compacted tool groups retain a first-line preview without full arguments', () => {
  const saved = new Map<string, string>(); const store = new LiveContentStore({ load: id => saved.get(id), save: (id, rows) => { saved.set(id, rows); } });
  const session = `${randomUUID()}/${randomUUID()}/local`; const generation = store.begin(session, 'live', `${session.split('/')[0]}/local`);
  const row = (id: string, command: string) => ({ id, kind: 'tool' as const, name: 'bash', input: JSON.stringify({ command }), output: '', details: '', state: 'success' as const, truncated: false });
  const page = store.compactHistory(session, { cursor: 'last', hasMore: false, rows: [
    { at: 1, history: true, row: row('a'.repeat(64), 'echo first\necho second') },
    { at: 2, history: true, row: row('b'.repeat(64), 'printf third') },
  ] }, true);
  assert.equal(page.rows.length, 1); const group = page.rows[0].row; assert.equal(group.kind, 'tool'); if (group.kind !== 'tool') throw new Error('expected group');
  const members = store.toolGroup(session, group.groupId!)!; assert.equal(members.length, 2);
  for (const member of members) { assert.equal(member.row.kind, 'tool'); if (member.row.kind !== 'tool') continue; assert.equal(member.row.input, ''); assert.ok(member.row.preview === 'echo first' || member.row.preview === 'printf third'); }
  store.disconnect(session);
  void generation;
});


test('live tool group members keep a preview after full arguments are stripped', () => {
  const saved = new Map<string, string>(); const store = new LiveContentStore({ load: id => saved.get(id), save: (id, rows) => { saved.set(id, rows); } });
  const session = `${randomUUID()}/${randomUUID()}/local`; const generation = store.begin(session, 'live', `${session.split('/')[0]}/local`);
  let seq = 0;
  store.apply(session, generation, ++seq, 0, { id: 'c'.repeat(64), kind: 'tool', name: 'bash', input: JSON.stringify({ command: 'echo first\necho second' }), output: '', details: '', state: 'success', truncated: false });
  store.apply(session, generation, ++seq, 0, { id: 'd'.repeat(64), kind: 'tool', name: 'bash', input: JSON.stringify({ command: 'printf third' }), output: '', details: '', state: 'success', truncated: false });
  const group = store.compactView(session)!.rows[0].row; assert.equal(group.kind, 'tool'); if (group.kind !== 'tool') throw new Error('expected group');
  const members = store.toolGroup(session, group.groupId!)!;
  assert.deepEqual(members.map(member => member.row.kind === 'tool' ? [member.row.input, member.row.preview] : []), [['', 'echo first'], ['', 'printf third']]);
  store.disconnect(session);
});
