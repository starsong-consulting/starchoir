import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { appendFileSync, chmodSync, mkdirSync, existsSync, truncateSync, linkSync, readFileSync, statSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { nativeMessaging } from '../packages/harness-host/messaging.ts';
import { resolveHostArchive } from '../packages/harness-host/pi-source-archive.ts';
import { temp } from '../packages/test-fixtures/fakes.ts';
import { indexSources, writePiSource } from './fixtures/source-archive.ts';
import { archivePointer, sourceArchive } from '../packages/pi-extension/src/source-archive.ts';

test('resolve exact native provider keys in the installed ccrider index; refuse partial, wrong-provider and ambiguous IDs', { skip: !process.env.STARCHOIR_TEST_CCRIDER_BIN }, () => {
  const home = temp(), old = process.env.HOME; process.env.HOME = home;
  try {
    const { pi, codex, codexKey, agy } = indexSources(home);
    for (const [source, key, text] of [[`agy:${agy}`, agy, 'Antigravity archive fixture'], [`codex:${codex}`, codexKey, 'Codex archive fixture']]) {
      assert.equal(sourceArchive(source)?.key, key);
      assert.ok(execFileSync(process.env.STARCHOIR_TEST_CCRIDER_BIN!, ['view', key], { encoding: 'utf8' }).includes(text));
    }
    assert.equal(sourceArchive(`codex:${codex.slice(-8)}`), undefined); assert.equal(sourceArchive(`agy:${pi}`), undefined);
    const db = new DatabaseSync(join(home, '.config/ccrider/sessions.db'));
    try { db.prepare('INSERT INTO sessions(session_id,provider,message_count,project_path) VALUES (?,?,?,?)').run(codexKey.replace('03-04-05','03-04-06'), 'codex', 1, '/work'); } finally { db.close(); }
    assert.equal(sourceArchive(`codex:${codex}`), undefined);
  } finally { if (old === undefined) delete process.env.HOME; else process.env.HOME = old; rmSync(home, { recursive: true, force: true }); }
});

test('Pi handoff pages only the selected JSONL inode and initial bytes, without an archive index', t => {
  const home = temp(), cwd = '/work', id = randomUUID();
  const { sessionFile } = writePiSource(home, cwd, id);
  const readOwner = statSync(sessionFile).uid;
  const agent = process.env.PI_CODING_AGENT_DIR; process.env.PI_CODING_AGENT_DIR = join(home, '.pi/agent');
  try {
    const prefix = readFileSync(sessionFile, 'utf8');
    appendFileSync(sessionFile, '"' + 'a'.repeat(8190 - Buffer.byteLength(prefix)) + '🌱"\n');
    const original = readFileSync(sessionFile, 'utf8');
    const run = () => resolveHostArchive(id, cwd, { cwd, sessionFile });
    assert.deepEqual(resolveHostArchive(id, cwd), { error: 'rejected_archive_source' });
    assert.deepEqual(resolveHostArchive(id, '/else', { cwd, sessionFile }), { error: 'rejected_archive_source' });
    const result = run(); assert.ok('archive' in result && 'sessionFile' in result.archive);
    const { archive } = result;
    try {
      assert.ok(archivePointer(id, archive, '').includes(`'${sessionFile}' (first ${Buffer.byteLength(original)} bytes, the complete conversation)`));
      const takeover = archivePointer(id, archive, '', false, undefined, 'User: Fix the parser\n\nAssistant: Done');
      assert.ok(takeover.includes('User: Fix the parser') && takeover.includes('Take over from here') && takeover.includes('reply only with "Ready."'));
      assert.ok(!archivePointer(id, archive, '').includes('Take over from here'));
      const acpPointer = archivePointer(id, archive, '', true);
      assert.ok(acpPointer.includes(sessionFile) && acpPointer.includes(`first ${archive.size} bytes`) && acpPointer.indexOf(sessionFile) < acpPointer.indexOf('search_source_archive'));
      appendFileSync(sessionFile, '"after the snapshot"\n');
      writeFileSync(sessionFile, 'rewritten in place');
      renameSync(sessionFile, sessionFile + '.moved'); writePiSource(home, cwd, id);
      const first = archive.page(0); assert.ok('nextOffset' in first && first.nextOffset);
      assert.equal(first.nextOffset, Buffer.byteLength(first.text));
      const last = archive.page(first.nextOffset); assert.ok('text' in last && !last.nextOffset);
      assert.equal(first.text + last.text, original);
      assert.ok('error' in archive.page(-1) && 'error' in archive.page(archive.size + 1));
    } finally { archive.dispose(); }
    assert.ok('error' in archive.page(0));
    assert.ok(!existsSync(join(home, '.config/ccrider/sessions.db')));
    truncateSync(sessionFile, 154346141);
    const large = run(); assert.ok('archive' in large && 'sessionFile' in large.archive);
    try { assert.deepEqual(large.archive.page(154346140), { text: '\0' }); } finally { large.archive.dispose(); }
    const invalid = { error: 'rejected_archive_source' };
    unlinkSync(sessionFile); symlinkSync(sessionFile + '.moved', sessionFile); assert.deepEqual(run(), invalid);
    unlinkSync(sessionFile); linkSync(sessionFile + '.moved', sessionFile); assert.deepEqual(run(), invalid);
    unlinkSync(sessionFile); writePiSource(home, cwd, id);
    chmodSync(sessionFile, 0o666); assert.deepEqual(run(), invalid); chmodSync(sessionFile, 0o600);
    t.mock.method(process as { getuid(): number }, 'getuid', () => readOwner + 1); assert.deepEqual(run(), invalid); t.mock.restoreAll();
    for (const meta of [{ id: randomUUID(), cwd }, { id, cwd: '/else' }]) {
      writeFileSync(sessionFile, JSON.stringify({ type: 'session', ...meta }) + '\n'); assert.deepEqual(run(), invalid);
    }
    writeFileSync(sessionFile, JSON.stringify({ type: 'session', id, cwd }) + '\n'); assert.deepEqual(run(), { error: 'rejected_archive_empty' });
  } finally {
    if (agent === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = agent;
    rmSync(home, { recursive: true, force: true });
  }
});

test('indexed MCP queries stay in one provider session and snapshot, including legacy cursor pages', async () => {
  const home = temp(), prev = process.env.HOME, path = process.env.PATH;
  process.env.HOME = home; process.env.PATH = home;
  try {
    writeFileSync(join(home, 'ccrider'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    mkdirSync(join(home, '.config/ccrider'), { recursive: true });
    const writer = new DatabaseSync(join(home, '.config/ccrider/sessions.db'));
    try {
      writer.exec(`PRAGMA journal_mode=WAL;
        CREATE TABLE sessions(id INTEGER PRIMARY KEY,session_id TEXT,provider TEXT,message_count INTEGER);
        INSERT INTO sessions VALUES(0,'source','antigravity',1),(1,'source','codex',3),(2,'other','antigravity',1);
        CREATE TABLE messages(id INTEGER PRIMARY KEY,uuid TEXT,type TEXT,session_id INTEGER,text_content TEXT,timestamp TEXT,sequence INTEGER)`);
      const add = writer.prepare('INSERT INTO messages(uuid,type,session_id,text_content,timestamp,sequence) VALUES(?,?,?,?,?,?)');
      const at = '2026-02-03 04:05:06.123456 +0200 EET', long = 'a'.repeat(8191) + '🌱needle';
      add.run('a','user',1,long,at,1); add.run('b','tool',1,'needle',null,2); add.run('c','assistant',1,'response',at,3);
      add.run('z','user',2,'neighbor',at,1);
      const result = resolveHostArchive('codex:source', '/work'); assert.ok('archive' in result);
      const tools = nativeMessaging({ active: () => true, archive: q => result.archive.query(q) });
      const call = async (tool: string, args: object = {}) => await tools.call(tool, args) as any;
      try {
        writer.exec("UPDATE messages SET text_content='changed'");
        const recent = await call('recent_source_messages'); assert.deepEqual(recent.entries.map((e: any) => e.id), ['c','a']);
        const found = await call('search_source_archive', { query: 'needle', role: 'user', type: 'user', since: '2026-02-03T02:05:06.123Z', until: '2026-02-03T02:05:06.123Z' });
        assert.deepEqual(found.entries.map((e: any) => e.id), ['a']); assert.ok(found.entries[0].text.endsWith('needle') && found.entries[0].text.length < 768);
        assert.deepEqual((await call('search_source_archive', { query: 'needle', type: 'tool', since: '1970-01-01T00:00:00Z' })).entries, []);
        assert.deepEqual((await call('read_source_entry', { id: 'b', context: 1 })).entries.map((e: any) => e.id), ['a','b','c']);
        assert.equal((await call('read_source_entry', { id: 'z' })).kind, 'error');
        assert.equal((await call('read_source_entry', { offset: 0 })).kind, 'error');
        const first = await call('read_source_archive'), last = await call('read_source_archive', { offset: first.nextOffset });
        assert.equal(first.nextOffset, 8191); assert.equal(last.nextOffset, undefined); assert.equal(first.text + last.text, `${long}\nneedle\nresponse\n`);
      } finally { result.archive.dispose(); }
      assert.equal((await call('read_source_archive')).kind, 'error');
    } finally { writer.close(); }
  } finally {
    if (prev === undefined) delete process.env.HOME; else process.env.HOME = prev;
    if (path === undefined) delete process.env.PATH; else process.env.PATH = path;
    rmSync(home, { recursive: true, force: true });
  }
});
