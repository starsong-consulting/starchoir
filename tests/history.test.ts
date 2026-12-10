import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { HistoryReader } from '../packages/pi-extension/src/history.ts';
import { historyRows } from '../packages/pi-extension/src/live-content.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { historyPage } from '../packages/protocol/src/index.ts';
import { textBody, textPage } from '../packages/harness-host/message-body.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';

const entry = (n: number, text = `Message ${n}`) => ({ id: `entry-${n}`, type: 'message', message: { role: 'assistant', timestamp: n, content: [{ type: 'thinking', thinking: 'SECRET_THINKING' }, { type: 'text', text }] } });
test('history pages walk only the branch before the seeded tail, remain bounded and preserve cursors across append', () => {
  const branch = Array.from({ length: 95 }, (_, index) => entry(index)); const reader = new HistoryReader(); reader.seed(branch);
  const seen: string[] = []; let cursor: string | null = null; let more = true;
  while (more) { const page = historyPage.parse(reader.page([...branch, entry(96)], cursor)); assert.ok(Buffer.byteLength(JSON.stringify(page)) < 24 * 1024); for (const item of page.rows) { assert.equal(item.history, true); if (item.row.kind === 'message') seen.push(item.row.text); } cursor = page.cursor; more = page.hasMore; }
  assert.equal(seen.length, 65); assert.equal(new Set(seen).size, 65); assert.ok(seen.includes('Message 0')); assert.ok(!seen.includes('Message 65')); assert.ok(!JSON.stringify(seen).includes('SECRET_THINKING'));
  assert.equal(reader.page(branch, 'foreign-entry'), null);
  const longer = Array.from({ length: 150 }, (_, index) => entry(index));
  const recovered = reader.page(longer, null, { at: 120, row: { id: randomUUID(), kind: 'message', role: 'assistant', text: 'Message 120', state: 'complete', truncated: false } })!;
  assert.equal(recovered.rows.at(-1)?.row.kind === 'message' ? (recovered.rows.at(-1)!.row as { text: string }).text : '', 'Message 119');
  assert.equal(recovered.cursor, 'entry-90');
  const huge = Array.from({ length: 60 }, (_, index) => entry(index, '\u0000'.repeat(40_000))); reader.seed(huge); const page = reader.page(huge, null)!; assert.ok(page.rows.length); assert.ok(Buffer.byteLength(JSON.stringify(page)) < 24 * 1024); assert.ok(page.rows.every(item => item.row.truncated)); assert.ok(page.hasMore);
});
test('archive search scans the whole Pi branch, returns the newest match and excludes thinking', () => {
  const branch = Array.from({ length: 95 }, (_, index) => entry(index));
  branch[4] = entry(4, 'Tilemaker was deterministic in the first run');
  branch[80] = entry(80, 'Later Tilemaker confirmation');
  branch[94] = { id: 'entry-94', type: 'message', message: { role: 'assistant', timestamp: 94, content: [{ type: 'thinking', thinking: 'tilemaker secret' }, { type: 'text', text: 'ordinary latest response' }] } };
  const reader = new HistoryReader(); reader.seed(branch);
  assert.deepEqual(reader.search(branch, ['tilemaker'], ['tilemaker']), { at: 80, source: 'message', excerpt: 'Later Tilemaker confirmation' });
  assert.equal(reader.search(branch, ['missing'], ['missing']), null);
  const oversized = [entry(100, `${'x'.repeat(30_000)} Tilemaker beyond the preview limit`)];
  const oversizedMatch = reader.search(oversized, ['tilemaker'], ['tilemaker']); assert.match(oversizedMatch?.excerpt ?? '', /Tilemaker beyond the preview limit/);
});

test('archive search request returns a match from the full connected session history', async () => {
  const h = await harness(); const config = await h.enroll(); const runtime = randomUUID(); const reader = new HistoryReader();
  const branch = Array.from({ length: 95 }, (_, index) => entry(index)); branch[4] = entry(4, 'Tilemaker deterministic history'); reader.seed(branch);
  const client = new AgentClient({ config, runtime, content: true, history: before => reader.page(branch, before), archiveSearch: (required, any) => reader.search(branch, required, any), summary: () => ({ localId: 's', cwd: '/work', state: 'idle', pending: false }), execute: () => 'invoked', status: () => {} });
  try {
    client.start(); await until(() => h.app.inventory().sessions.length === 1); await h.login();
    const result = await (await h.request('/api/search', { query: 'Tilemaker deterministic' })).json() as { matches: { source: string; excerpt: string }[] };
    assert.equal(result.matches[0].source, 'message'); assert.match(result.matches[0].excerpt, /Tilemaker deterministic history/);
  } finally { client.stop(); await h.close(); }
});

test('coordinator backfills an archive index and searches it after the session goes offline', async () => {
  const h = await harness(); const config = await h.enroll(); const runtime = randomUUID(); const reader = new HistoryReader();
  const branch = Array.from({ length: 95 }, (_, index) => entry(index)); branch[4] = entry(4, 'Tilemaker survives offline archive search'); reader.seed(branch);
  let client!: AgentClient;
  client = new AgentClient({ config, runtime, content: true, history: before => reader.page(branch, before), archiveSearch: (required, any) => reader.search(branch, required, any), capture: enabled => { if (enabled) { for (const item of historyRows(branch)) client.content(item.row, { history: true, at: item.at }); client.archiveReady(); } }, summary: () => ({ localId: 's', cwd: '/work', state: 'idle', pending: false }), execute: () => 'invoked', status: () => {} });
  try {
    client.start(); await until(() => h.app.inventory().sessions.length === 1); await h.login();
    const session = h.app.inventory().sessions[0];
    await until(() => (h.app.store.db.prepare('SELECT complete FROM archive_search_state WHERE machine=? AND localId=?').get(session.machine, session.localId) as { complete: number } | undefined)?.complete === 1, 5000);
    client.stop(); await until(() => h.app.inventory().sessions[0].status === 'offline');
    const result = await (await h.request('/api/search', { query: 'Tilemaker offline' })).json() as { matches: { session: string; source: string; excerpt: string }[]; coverage?: { historyUnavailable: number } };
    assert.equal(result.matches[0].session, session.id); assert.equal(result.matches[0].source, 'message'); assert.match(result.matches[0].excerpt, /Tilemaker survives offline archive search/); assert.equal(result.coverage?.historyUnavailable, undefined);
  } finally { client.stop(); await h.close(); }
});

test('an outstanding archive page does not block interactive history for the same session', async () => {
  const h = await harness(); const agent = new FakeAgent(await h.enroll(), randomUUID(), { content: true, history: true });
  try {
    await h.login(); await until(() => agent.registered);
    const session = h.app.inventory().sessions[0].id;
    agent.send({ v: 1, type: 'archive_ready' });
    await until(() => agent.historyRequests.length === 1);
    const response = h.request('/api/history', { session, before: null });
    await until(() => agent.historyRequests.length === 2);
    const page = { rows: [], cursor: null, hasMore: false };
    agent.send({ v: 1, type: 'history_response', id: agent.historyRequests[1].id, page });
    assert.equal((await response).status, 200);
    agent.send({ v: 1, type: 'history_response', id: agent.historyRequests[0].id, page });
  } finally { agent.close(); await h.close(); }
});

test('non-heartbeat traffic cannot exhaust the heartbeat allowance', async () => {
  const h = await harness(); const agent = new FakeAgent(await h.enroll(), randomUUID(), { content: true, history: true, autoHeartbeat: false });
  try {
    await until(() => agent.registered);
    const response = { v: 1, type: 'history_response', id: randomUUID(), page: null };
    for (let i = 0; i < 600; i++) agent.send(response);
    agent.summary.state = 'working'; agent.beat();
    await until(() => h.app.inventory().sessions[0].summary.state === 'working');
    assert.equal(h.app.inventory().sessions[0].controllable, true);
  } finally { agent.close(); await h.close(); }
});

test('history relay is authenticated, origin checked and content-capability gated, including during native work', async () => {
  const h = await harness(); const config = await h.enroll(); const reader = new HistoryReader(); const branch = Array.from({ length: 60 }, (_, index) => entry(index)); reader.seed(branch);
  const client = new AgentClient({ config, runtime: randomUUID(), content: true, history: before => reader.page(branch, before), summary: () => ({ localId: 's', cwd: '/work', state: 'working', pending: false }), execute: () => 'invoked', status: () => {} });
  try {
    client.start(); await until(() => h.app.inventory().sessions.length === 1); const session = h.app.inventory().sessions[0].id;
    assert.equal((await h.request('/api/history', { session, before: null })).status, 401); await h.login();
    const available = await (await h.request(`/api/content?session=${encodeURIComponent(session)}`)).json() as { content: { historyAvailable: boolean } }; assert.equal(available.content.historyAvailable, true);
    const response = await h.request('/api/history', { session, before: null }); assert.equal(response.status, 200); const page = historyPage.parse((await response.json() as { page: unknown }).page); assert.equal(page.rows.length, 30);
    assert.equal((await h.request('/api/history', { session, before: 'foreign-entry' })).status, 409);
    assert.equal((await h.request('/api/history', { session, before: null }, { Origin: 'https://evil.example' })).status, 403);
  } finally { client.stop(); await h.close(); }
});

test('a long message in an older history page arrives in parts and reads complete', async () => {
  const h = await harness(); const config = await h.enroll();
  const text = Array.from({ length: 4000 }, (_, i) => `line ${i} "quoted" ü\n`).join(''), rowId = randomUUID(), version = randomUUID();
  const row = { id: rowId, kind: 'message' as const, role: 'assistant' as const, ...textBody(text, version), state: 'complete' as const };
  const client = new AgentClient({ config, runtime: randomUUID(), content: true, history: () => ({ cursor: null, hasMore: false, rows: [{ at: 1, history: true, row }] }),
    messagePage: cursor => cursor.rowId === rowId && cursor.version === version ? textPage(text, cursor.offset) : null,
    summary: () => ({ localId: 's', cwd: '/work', state: 'idle', pending: false }), execute: () => 'invoked', status: () => {} });
  try {
    client.start(); await h.login(); await until(() => h.app.inventory().sessions.length === 1); const session = h.app.inventory().sessions[0].id;
    const read = (offset: number) => h.request(`/api/message-body?${new URLSearchParams({ session, rowId, version, offset: String(offset) })}`);
    assert.equal((await read(row.text.length)).status, 404);
    const page = historyPage.parse((await (await h.request('/api/history', { session, before: null })).json() as { page: unknown }).page);
    const shown = page.rows[0].row;
    assert.ok(shown.kind === 'message' && shown.body?.length === text.length && text.startsWith(shown.text));
    let full = row.text;
    while (full.length < text.length) { const response = await read(full.length); assert.equal(response.status, 200); full += (await response.json() as { text: string }).text; }
    assert.equal(full, text);
  } finally { client.stop(); await h.close(); }
});
