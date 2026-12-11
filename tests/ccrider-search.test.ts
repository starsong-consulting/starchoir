import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CcriderIndex, ccriderLocalId, ccriderSession, ftsQuery, parseCcriderTime } from '../apps/coordinator/src/ccrider.ts';
import { rankCandidates } from '../apps/coordinator/src/search.ts';
import { harness, temp } from '../packages/test-fixtures/fakes.ts';
import { privateDir, writePrivate } from '../packages/protocol/src/local.ts';
import { sessionKey } from '../packages/protocol/src/index.ts';

// The subset of ccrider's schema that search reads, with its FTS5 table and insert trigger.
const SCHEMA = `
CREATE TABLE sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT UNIQUE NOT NULL, project_path TEXT NOT NULL, summary TEXT, llm_summary TEXT, cwd TEXT, updated_at DATETIME, message_count INTEGER DEFAULT 0, provider TEXT DEFAULT 'claude');
CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT UNIQUE NOT NULL, session_id INTEGER NOT NULL, type TEXT NOT NULL, text_content TEXT, timestamp DATETIME, is_sidechain BOOLEAN);
CREATE VIRTUAL TABLE messages_fts USING fts5(text_content, content=messages, content_rowid=id, tokenize='porter unicode61');
CREATE TRIGGER messages_ai AFTER INSERT ON messages BEGIN INSERT INTO messages_fts(rowid, text_content) VALUES (new.id, new.text_content); END;`;

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-ccrider-')); const file = join(dir, 'sessions.db');
  const db = new DatabaseSync(file); db.exec(SCHEMA);
  const session = db.prepare('INSERT INTO sessions(session_id, provider, project_path, cwd, summary, llm_summary, updated_at) VALUES (?,?,?,?,?,?,?)');
  const message = db.prepare('INSERT INTO messages(uuid, session_id, type, text_content, timestamp) VALUES (?,?,?,?,?)');
  session.run('2026-11-01T10-00-00-000Z_01a20565-426f-7239-97c9-e017c397ff6a', 'pi', '/src/mail', '/src/mail', 'hello', 'Set up Stoneway mail', '2026-11-01 12:00:00.5 +0100 CET');
  session.run('rollout-2026-11-20T10-00-00-01a20e0b-9a70-7e23-bbe3-92810608aae0', 'codex', '/src/web', '/src/web', 'Fix the dashboard', null, '2026-11-20 10:00:00 +0000 UTC');
  session.run('51a98483-7f62-4ea7-b66e-5665c0a7266f', 'claude', '/src/other', null, 'Unrelated', '', '2026-11-25 10:00:00.105 +0000 UTC');
  message.run('a', 1, 'user', 'Configure the Stoneway server', '2026-11-01 11:00:00 +0000 UTC');
  message.run('b', 2, 'assistant', 'The dashboard now reconnects to stoneway after restarts', '2026-11-20 10:00:00 +0000 UTC');
  message.run('c', 3, 'assistant', 'Reconnecting websockets', '2026-11-25 10:00:00 +0000 UTC');
  db.close();
  return { file, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('ccrider session IDs map to Starchoir conversation IDs per harness', () => {
  assert.equal(ccriderLocalId('claude', '51a98483-7f62-4ea7-b66e-5665c0a7266f'), 'claude:51a98483-7f62-4ea7-b66e-5665c0a7266f');
  assert.equal(ccriderLocalId('antigravity', '24dc1308-b3d3-4505-b30f-1554c6e59911'), 'agy:24dc1308-b3d3-4505-b30f-1554c6e59911');
  assert.equal(ccriderLocalId('codex', 'rollout-2026-11-24T19-48-24-01a20ee3-437c-7623-8852-4f5b8f0d69c5'), 'codex:01a20ee3-437c-7623-8852-4f5b8f0d69c5');
  assert.equal(ccriderLocalId('pi', '2026-10-07T13-02-46-224Z_01a11675-91cf-772e-b63c-c78cff4bc594'), '01a11675-91cf-772e-b63c-c78cff4bc594');
  assert.equal(ccriderLocalId('pi', '9f416fa1-535a-4274-b96d-f3c0c2846070_delegate_transcript'), undefined);
  assert.equal(ccriderLocalId('pi', 'session'), undefined);
  assert.equal(ccriderLocalId('claude', 'agent-1234'), undefined);
  assert.equal(ccriderLocalId('amp', '51a98483-7f62-4ea7-b66e-5665c0a7266f'), undefined);
});

test('ccrider Go timestamps parse with their offsets', () => {
  assert.equal(parseCcriderTime('2026-11-27 16:21:10.840539246 +0100 CET'), Date.parse('2026-11-27T15:21:10.840Z'));
  assert.equal(parseCcriderTime('2026-11-27 16:07:57 +0000 UTC'), Date.parse('2026-11-27T16:07:57Z'));
  assert.equal(parseCcriderTime(''), undefined);
  assert.equal(parseCcriderTime(null), undefined);
});

test('FTS queries require every term, quote syntax, and add a prefix only to a longer last term', () => {
  assert.equal(ftsQuery(['ab', 'mail"x']), '"ab" AND ("mail""x" OR "mail""x"*)');
  assert.equal(ftsQuery(['mail', 'ab']), '"mail" AND "ab"');
});

test('ranking puts title matches first, then body matches by relevance plus recency, merging per conversation', () => {
  const now = Date.parse('2026-11-27T12:00:00Z'); const day = 86_400_000;
  const ranked = rankCandidates([
    { key: 'old-title', at: now - 60 * day, source: 'title', excerpt: 'Stoneway', title: true },
    { key: 'recent-body', at: now - day, source: 'message', excerpt: 'recent', relevance: 0.6 },
    { key: 'strong-old-body', at: now - 90 * day, source: 'message', excerpt: 'old', relevance: 0.7 },
    { key: 'new-title', at: now - 2 * day, source: 'title', excerpt: 'Stoneway setup', title: true },
    { key: 'new-title', at: now - day, source: 'message', excerpt: 'body excerpt', relevance: 0.4 },
    { key: 'substring', at: now - 3 * day, source: 'tool', excerpt: 'tool output' },
  ], now);
  assert.deepEqual(ranked.map(row => [row.key, row.source]), [['new-title', 'title'], ['old-title', 'title'], ['recent-body', 'message'], ['substring', 'tool'], ['strong-old-body', 'message']]);
  assert.equal(ranked[0].excerpt, 'body excerpt'); assert.equal(ranked[0].at, now - day); assert.equal(ranked[0].relevance, 0.4);
});

test('ccrider index searches titles and message bodies on a worker without the real database', async () => {
  const { file, cleanup } = fixture(); const index = new CcriderIndex({ db: file });
  try {
    const hits = await index.search('stoneway');
    const titles = hits.filter(hit => hit.source === 'title');
    assert.deepEqual(titles.map(hit => [hit.provider, hit.title, hit.at]), [['pi', 'Set up Stoneway mail', Date.parse('2026-11-01T11:00:00.5Z')]]);
    const bodies = hits.filter(hit => hit.source === 'message');
    const prompt = (await index.search('fix dashboard')).find(hit => hit.provider === 'codex' && hit.excerpt === 'Fix the dashboard');
    assert.deepEqual([prompt?.source, prompt?.relevance], ['message', 0.75]);
    assert.deepEqual([...new Set(bodies.map(hit => hit.provider))].sort(), ['codex', 'pi']);
    assert.ok(bodies.every(hit => hit.relevance! > 0 && hit.relevance! < 1 && /stoneway/i.test(hit.excerpt)));
    // Porter stemming and prefix matching both apply.
    assert.deepEqual([...new Set((await index.search('reconnect')).map(hit => hit.provider))].sort(), ['claude', 'codex']);
    assert.deepEqual([...new Set((await index.search('reconn')).map(hit => hit.sessionId))].length, 2);
    assert.deepEqual(await index.search('stoneway missingterm'), []);
    assert.deepEqual(await index.search('.*'), []);
    const aborted = new AbortController(); aborted.abort();
    await assert.rejects(index.search('dashboard', aborted.signal));
    assert.equal((await index.search('dashboard')).length > 0, true);
  } finally { index.close(); cleanup(); }
});

test('dashboard search maps ccrider sessions to local conversations and lists unknown ones separately', async () => {
  const { file, cleanup } = fixture(); const dir = temp(); const agentDir = join(dir, 'agent'); privateDir(agentDir);
  const h = await harness(500, { localAgentDir: agentDir, ccrider: { db: file } });
  try {
    const { machine, privateKey, url } = await h.enroll(); writePrivate(join(agentDir, 'machine.json'), JSON.stringify({ machine, privateKey, url }));
    const row = h.app.store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)');
    const add = (localId: string, name: string) => { const runtime = randomUUID(); const id = sessionKey(machine, runtime, localId); row.run(id, machine, runtime, localId, JSON.stringify({ localId, name, cwd: '/src', state: 'idle', pending: false }), Date.now(), 'offline'); return id; };
    const pi = add('01a20565-426f-7239-97c9-e017c397ff6a', 'Mail host');
    const codex = add('codex:01a20e0b-9a70-7e23-bbe3-92810608aae0', 'Dashboard work');
    await h.login();
    const search = async (body: object) => (await h.request('/api/search', body)).json();
    const stoneway = await search({ query: 'stoneway' });
    assert.deepEqual(stoneway.matches.map((match: { session: string; source: string }) => [match.session, match.source]), [[pi, 'title'], [codex, 'message']]);
    assert.equal(stoneway.external, undefined);
    const reconnect = await search({ query: 'reconnect' });
    assert.deepEqual(reconnect.matches.map((match: { session: string }) => match.session), [codex]);
    assert.deepEqual(reconnect.external.map((match: { provider: string; id: string; source: string; cwd: string }) => [match.provider, match.id, match.source, match.cwd]), [['claude', '51a98483-7f62-4ea7-b66e-5665c0a7266f', 'message', '/src/other']]);
    // A Starchoir title outranks ccrider body matches; unknown sessions have no workspace or other machine.
    assert.deepEqual((await search({ query: 'dashboard' })).matches.map((match: { source: string }) => match.source), ['title']);
    assert.equal((await search({ query: 'reconnect', workspaceId: 'default' })).external, undefined);
    assert.deepEqual(await search({ query: 'reconnect', machine: randomUUID() }), { matches: [], hasMore: false });
  } finally { await h.close(); cleanup(); rmSync(dir, { recursive: true, force: true }); }
});

test('searches start one background ccrider sync under its lock and skip it while fresh', async () => {
  const { file, cleanup } = fixture(); const dir = mkdtempSync(join(tmpdir(), 'starchoir-ccrider-bin-'));
  const bin = join(dir, 'ccrider'); const log = join(dir, 'calls');
  writeFileSync(bin, `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\n`, { mode: 0o700 });
  const index = new CcriderIndex({ db: file, bin, lock: join(dir, 'sync.lock') });
  try {
    await index.search('stoneway'); await index.search('dashboard');
    const deadline = Date.now() + 5000; while (!existsSync(log) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(readFileSync(log, 'utf8'), 'sync\n');
  } finally { index.close(); cleanup(); rmSync(dir, { recursive: true, force: true }); }
});

test('ccrider transcripts page a conversation by its Starchoir id, oldest first', async () => {
  assert.deepEqual(ccriderSession('claude:51a98483-7f62-4ea7-b66e-5665c0a7266f'), { provider: 'claude', exact: '51a98483-7f62-4ea7-b66e-5665c0a7266f' });
  assert.deepEqual(ccriderSession('agy:51a98483-7f62-4ea7-b66e-5665c0a7266f'), { provider: 'antigravity', exact: '51a98483-7f62-4ea7-b66e-5665c0a7266f' });
  assert.deepEqual(ccriderSession('codex:01a20e0b-9a70-7e23-bbe3-92810608aae0'), { provider: 'codex', suffix: '-01a20e0b-9a70-7e23-bbe3-92810608aae0' });
  assert.deepEqual(ccriderSession('01a20565-426f-7239-97c9-e017c397ff6a'), { provider: 'pi', suffix: 'Z_01a20565-426f-7239-97c9-e017c397ff6a' });
  assert.equal(ccriderSession('gemini:51a98483-7f62-4ea7-b66e-5665c0a7266f'), undefined); assert.equal(ccriderSession('broker'), undefined);
  const { file, cleanup } = fixture(); const index = new CcriderIndex({ db: file });
  try {
    const page = await index.transcript('01a20565-426f-7239-97c9-e017c397ff6a');
    assert.deepEqual(page?.rows.map(row => [row.role, row.text]), [['user', 'Configure the Stoneway server']]); assert.equal(page?.hasMore, false);
    assert.deepEqual((await index.transcript('codex:01a20e0b-9a70-7e23-bbe3-92810608aae0'))?.rows.map(row => row.text), ['The dashboard now reconnects to stoneway after restarts']);
    assert.deepEqual((await index.transcript('01a20565-426f-7239-97c9-e017c397ff6a', 1))?.rows, []);
  } finally { index.close(); cleanup(); }
});
