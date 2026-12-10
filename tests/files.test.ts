import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, linkSync, rmSync, chmodSync, utimesSync, existsSync, truncateSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir, release } from 'node:os';
import { execFileSync } from 'node:child_process';
import { LOCAL_WHOLE_READ_BYTES, SessionFiles, fileMime, nativeFilePath, referencedUploadPaths } from '../packages/pi-extension/src/files.ts';
import { FILE_CHUNK_BYTES, FILE_READ_CHUNK_BYTES, fileOperation } from '../packages/protocol/src/files.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { FileRelay } from '../apps/coordinator/src/files.ts';
import type WebSocket from 'ws';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'pi-files-')); const cwd = join(dir, 'work'); mkdirSync(cwd);
  const files = new SessionFiles(join(dir, 'private'), cwd, 's');
  const exportConfig = join(dir, 'private', `file-exports-${createHash('sha256').update('s').digest('hex')}.json`);
  return { dir, cwd, files, exportConfig, close: () => { files.dispose(); rmSync(dir, { recursive: true, force: true }); } };
}
test('uploads are private, bounded and offset-checked; downloads round-trip chunks and verify file versions', () => {
  const f = fixture();
  try {
    const id = randomUUID(); const first = Buffer.alloc(FILE_CHUNK_BYTES, 7); const end = Buffer.from('last');
    assert.equal(f.files.execute({ kind: 'upload', id, name: 'demo.bin', total: first.length + end.length, offset: 0, data: first.toString('base64') }).complete, false);
    assert.ok(f.files.execute({ kind: 'upload', id, name: 'demo.bin', total: first.length + end.length, offset: 3, data: end.toString('base64') }).error);
    const saved = f.files.execute({ kind: 'upload', id, name: 'demo.bin', total: first.length + end.length, offset: first.length, data: end.toString('base64') });
    assert.ok(saved.complete); assert.ok(saved.path!.startsWith(f.files.root + '/')); assert.deepEqual(readFileSync(saved.path!), Buffer.concat([first, end]));
    const read = f.files.execute({ kind: 'read', path: saved.path!, offset: 0 }); assert.deepEqual(Buffer.from(read.data!, 'base64'), first);
    assert.ok(f.files.execute({ kind: 'read', path: saved.path!, offset: first.length }).error);
    assert.equal(f.files.execute({ kind: 'read', path: saved.path!, offset: first.length, version: read.version }).data, end.toString('base64'));
    writeFileSync(saved.path!, 'changed'); assert.ok(f.files.execute({ kind: 'read', path: saved.path!, offset: 0, version: read.version }).error);
    assert.equal(fileOperation.safeParse({ kind: 'upload', id, name: '../bad', total: 1, offset: 0, data: 'eA==' }).success, false);
    for (const [name, valid] of [['x'.repeat(255), true], ['x'.repeat(256), false], ['é'.repeat(255), true]] as const) assert.equal(fileOperation.safeParse({ kind: 'upload', id, name, total: 0, offset: 0, data: '' }).success, valid);
  } finally { f.close(); }
});
test('unreferenced uploads expire after 24 hours while linked uploads are retained', () => {
  const f = fixture();
  try {
    const old = f.files.execute({ kind: 'upload', id: randomUUID(), name: 'old.txt', total: 1, offset: 0, data: 'eA==' }).path!;
    const linked = f.files.execute({ kind: 'upload', id: randomUUID(), name: 'linked file.txt', total: 1, offset: 0, data: 'eA==' }).path!;
    const expired = new Date(Date.now() - 25 * 60 * 60 * 1000);
    utimesSync(old, expired, expired); utimesSync(linked, expired, expired);
    f.files.execute({ kind: 'read', path: linked, offset: 0 }, [linked]);
    assert.equal(existsSync(old), true); assert.equal(existsSync(linked), true);
    assert.deepEqual(referencedUploadPaths([{ type: 'message', message: { role: 'user', content: [{ type: 'text', text: `[linked](${encodeURI(linked)}#section)` }] } }]), [linked]);
    const unused = f.files.execute({ kind: 'upload', id: randomUUID(), name: 'unused.txt', total: 1, offset: 0, data: 'eA==' }, [linked]).path!;
    assert.equal(existsSync(old), false); assert.equal(f.files.execute({ kind: 'cleanup', keep: [linked] }).cleaned, 1); assert.equal(existsSync(unused), false); assert.equal(existsSync(linked), true);
  } finally { f.close(); }
});
test('same-host whole-file reads enforce scope, inode and version with a bounded fallback', async () => {
  const f = fixture(); const reader = new SessionFiles(join(f.dir, 'private'), f.cwd, 's', () => [], true);
  try {
    const contents = Buffer.alloc(2 * 1024 * 1024 + 7, 42); writeFileSync(join(f.cwd, 'report.html'), contents); const info = f.files.execute({ kind: 'read', path: 'report.html', offset: 0 });
    const whole = await reader.readWholeLocal('report.html', info.version!); assert.deepEqual(whole?.bytes, contents); assert.equal(whole?.complete, true);
    assert.equal((await reader.readWholeLocal('report.html', 'old'))?.error, 'unavailable');
    symlinkSync(join(f.cwd, 'report.html'), join(f.cwd, 'linked.html')); assert.deepEqual((await reader.readWholeLocal('linked.html', info.version!))?.bytes, contents);
    assert.equal((await reader.readWholeLocal('/etc/passwd', info.version!))?.error, 'denied');
    truncateSync(join(f.cwd, 'report.html'), LOCAL_WHOLE_READ_BYTES + 1); const large = f.files.execute({ kind: 'read', path: 'report.html', offset: 0 }); assert.equal(await reader.readWholeLocal('report.html', large.version!), undefined);
  } finally { reader.dispose(); f.close(); }
});

test('larger reads and capable-agent upload chunks remain bounded', () => {
  const f = fixture(); try {
    writeFileSync(join(f.cwd, 'large.bin'), Buffer.alloc(FILE_READ_CHUNK_BYTES + 10, 3));
    const legacy = f.files.execute({ kind: 'read', path: 'large.bin', offset: 0 }); assert.equal(legacy.offset, FILE_CHUNK_BYTES);
    const large = f.files.execute({ kind: 'read', path: 'large.bin', offset: 0, length: FILE_READ_CHUNK_BYTES }); assert.equal(large.offset, FILE_READ_CHUNK_BYTES); assert.equal(Buffer.from(large.data!, 'base64').length, FILE_READ_CHUNK_BYTES);
    assert.equal(f.files.execute({ kind: 'read', path: 'large.bin', offset: large.offset!, version: large.version, length: FILE_READ_CHUNK_BYTES }).complete, true);
    assert.equal(fileOperation.safeParse({ kind: 'read', path: 'large.bin', offset: 0, length: FILE_READ_CHUNK_BYTES + 1 }).success, false);
    assert.equal(fileOperation.safeParse({ kind: 'upload', id: randomUUID(), name: 'large.bin', total: FILE_READ_CHUNK_BYTES, offset: 0, data: Buffer.alloc(FILE_READ_CHUNK_BYTES).toString('base64') }).success, true);
    assert.equal(fileOperation.safeParse({ kind: 'upload', id: randomUUID(), name: 'large.bin', total: FILE_READ_CHUNK_BYTES + 1, offset: 0, data: Buffer.alloc(FILE_READ_CHUNK_BYTES + 1).toString('base64') }).success, false);
  } finally { f.close(); }
});

test('large files can be read without buffering the whole file', () => {
  const f = fixture(); const path = join(f.cwd, 'large.bin'); writeFileSync(path, ''); const size = 4 * 1024 * 1024 * 1024 + 1;
  try {
    truncateSync(path, size); const first = f.files.execute({ kind: 'read', path, offset: 0 }); assert.equal(first.total, size); assert.equal(Buffer.from(first.data!, 'base64').length, FILE_CHUNK_BYTES);
    const end = f.files.execute({ kind: 'read', path, offset: size - 5, version: first.version }); assert.equal(end.complete, true); assert.equal(Buffer.from(end.data!, 'base64').length, 5);
  } finally { f.close(); }
});
test('read-only same-host access rechecks folder grants on every chunk', async () => {
  const f = fixture(); const folder = join(f.dir, 'exports'); mkdirSync(folder); const path = join(folder, 'large.bin'); writeFileSync(path, Buffer.alloc(1024 * 1024 + 5, 7));
  const local = new SessionFiles(join(f.dir, 'private'), f.cwd, 's', () => [], true);
  try {
    f.files.exportFolder(folder); const first = await local.readLocal({ kind: 'read', path, offset: 0 }, 1024 * 1024); assert.equal(first.bytes?.length, 1024 * 1024);
    assert.equal(local.execute({ kind: 'grant', path }).error, 'denied'); f.files.exportFolder(folder, true);
    assert.equal((await local.readLocal({ kind: 'read', path, offset: first.offset!, version: first.version }, 1024 * 1024)).error, 'denied');
  } finally { local.dispose(); f.close(); }
});
test('ordinary reads do not scan upload references or run cleanup on every chunk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-read-fast-')); const cwd = join(dir, 'work'); mkdirSync(cwd); let scans = 0;
  const files = new SessionFiles(join(dir, 'private'), cwd, 's', () => { scans++; return []; });
  try {
    writeFileSync(join(cwd, 'data.txt'), Buffer.alloc(FILE_CHUNK_BYTES + 1, 65)); const before = scans;
    const first = files.execute({ kind: 'read', path: 'data.txt', offset: 0 }); assert.equal(scans, before); assert.equal(first.offset, FILE_CHUNK_BYTES);
    assert.equal(files.execute({ kind: 'read', path: 'data.txt', offset: first.offset!, version: first.version }).complete, true); assert.equal(scans, before);
    files.execute({ kind: 'cleanup', keep: [] }); assert.equal(scans, before + 1);
  } finally { files.dispose(); rmSync(dir, { recursive: true, force: true }); }
});

test('workspace reads allow dotfiles and hardlinks but reject traversal, links leaving approved folders and other conversation uploads', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.cwd, 'safe.txt'), 'hello'); writeFileSync(join(f.dir, 'secret.txt'), 'secret'); writeFileSync(join(f.cwd, '.env'), 'secret');
    symlinkSync(join(f.dir, 'secret.txt'), join(f.cwd, 'sym')); linkSync(join(f.dir, 'secret.txt'), join(f.cwd, 'hard'));
    const other = new SessionFiles(join(f.dir, 'private'), f.cwd, 'other'); const uploaded = other.execute({ kind: 'upload', id: randomUUID(), name: 'file', total: 1, offset: 0, data: 'eA==' });
    for (const path of ['../secret.txt', 'sym', uploaded.path!, f.cwd]) assert.ok(f.files.execute({ kind: 'read', path, offset: 0 }).error, path);
    for (const path of ['.env', 'hard']) assert.equal(f.files.execute({ kind: 'read', path, offset: 0 }).data, Buffer.from('secret').toString('base64'), path);
    assert.equal(f.files.execute({ kind: 'read', path: 'safe.txt', offset: 0 }).data, Buffer.from('hello').toString('base64'));
    assert.equal(fileMime(Buffer.from('<script>alert(1)</script>'), 'x.html'), 'text/plain');
    assert.equal(fileMime(Buffer.from('<svg onload="alert(1)"/>'), 'x.svg'), 'application/octet-stream');
    const nested = new SessionFiles(join(f.cwd, 'state'), f.cwd, 's'); writeFileSync(join(f.cwd, 'state', 'machine.json'), 'private');
    assert.ok(nested.execute({ kind: 'read', path: 'state/machine.json', offset: 0 }).error);
    const empty = nested.execute({ kind: 'upload', id: randomUUID(), name: '空'.repeat(100), total: 0, offset: 0, data: '' });
    assert.ok(empty.complete); assert.equal(nested.execute({ kind: 'read', path: empty.path!, offset: 0 }).data, '');
  } finally { f.close(); }
});
test('one dashboard grant covers sibling and nested files across reconnects for only that conversation', () => {
  const f = fixture(); const exports = join(f.dir, 'exports'); mkdirSync(exports);
  const report = join(exports, 'report.pdf'); writeFileSync(report, 'report');
  const sibling = join(exports, 'sibling.txt'); writeFileSync(sibling, 'sibling');
  const nested = join(exports, 'nested', 'notes.txt'); mkdirSync(dirname(nested)); writeFileSync(nested, 'nested');
  const resumed = new SessionFiles(join(f.dir, 'private'), f.cwd, 's');
  const other = new SessionFiles(join(f.dir, 'private'), f.cwd, 'other-grant-test');
  const local = new SessionFiles(join(f.dir, 'private'), f.cwd, 's', undefined, true);
  try {
    assert.equal(f.files.execute({ kind: 'read', path: report, offset: 0 }).error, 'denied');
    assert.deepEqual(f.files.execute({ kind: 'grant', path: report }), { complete: true, path: exports });
    assert.equal(f.files.execute({ kind: 'read', path: report, offset: 0 }).data, Buffer.from('report').toString('base64'));
    for (const path of [sibling, nested]) {
      const read = { kind: 'read', path, offset: 0 } as const;
      assert.equal(resumed.execute(read).complete, true);
      assert.equal(other.execute(read).error, 'denied');
    }
    assert.ok(f.files.execute({ kind: 'read', path: join(exports, '.env'), offset: 0 }).error);
    assert.equal(f.files.execute({ kind: 'grant', path: join(f.dir, 'private', 'machine.json') }).error, 'denied');
    assert.equal(f.files.execute({ kind: 'grant', path: join(f.dir, 'missing', 'file.txt') }).error, 'denied');
    assert.deepEqual(f.files.listExports(), [exports]);
    assert.deepEqual(local.listExports(), [exports]);
  } finally { resumed.dispose(); other.dispose(); f.close(); }
});

test('explicit export folders allow dotfiles, credentials and hardlinks while keeping private state and outside links denied', () => {
  const f = fixture(); const exports = join(f.dir, 'exports'); mkdirSync(exports);
  const config = f.exportConfig;
  const read = (path: string) => f.files.execute({ kind: 'read', path, offset: 0 });
  try {
    const report = join(exports, 'report.pdf'); writeFileSync(report, '%PDF-export');
    assert.equal(read(report).error, 'denied');
    writeFileSync(config, JSON.stringify({ directories: [exports, join(f.dir, 'private')] }), { mode: 0o600 });
    assert.equal(read(report).data, Buffer.from('%PDF-export').toString('base64'));
    writeFileSync(join(f.dir, 'private', 'machine.json'), 'private');
    writeFileSync(join(exports, '.env'), 'hidden'); writeFileSync(join(exports, 'credentials.json'), 'sensitive');
    mkdirSync(join(exports, '.hidden')); writeFileSync(join(exports, '.hidden', 'report.pdf'), 'hidden');
    writeFileSync(join(f.dir, 'outside.txt'), 'outside');
    symlinkSync(join(f.dir, 'outside.txt'), join(exports, 'link.pdf')); linkSync(join(f.dir, 'outside.txt'), join(exports, 'hard.pdf'));
    mkdirSync(join(f.dir, 'exports-other')); writeFileSync(join(f.dir, 'exports-other', 'report.pdf'), 'outside');
    const other = new SessionFiles(join(f.dir, 'private'), f.cwd, 'other');
    const upload = other.execute({ kind: 'upload', id: randomUUID(), name: 'report.pdf', total: 1, offset: 0, data: 'eA==' });
    for (const path of [join(exports, '.env'), join(exports, '.hidden', 'report.pdf'), join(exports, 'credentials.json'), join(exports, 'hard.pdf')]) assert.equal(read(path).error, undefined, path);
    for (const path of [exports, join(exports, 'link.pdf'), join(exports, '..', 'outside.txt'), join(f.dir, 'exports-other', 'report.pdf'), config, join(f.dir, 'private', 'machine.json'), upload.path!]) assert.equal(read(path).error, 'denied', path);
    const large = join(exports, 'large.pdf'); writeFileSync(large, Buffer.alloc(FILE_CHUNK_BYTES + 1)); const first = read(large); assert.equal(first.complete, false);
    writeFileSync(config, JSON.stringify({ directories: [] }));
    assert.equal(f.files.execute({ kind: 'read', path: large, offset: first.offset!, version: first.version }).error, 'denied');
    assert.equal(read(report).error, 'denied');
  } finally { f.close(); }
});
test('invalid or public export configuration grants no access; linked folders resolve', () => {
  const f = fixture(); const exports = join(f.dir, 'exports'); mkdirSync(exports);
  const config = f.exportConfig; const report = join(exports, 'report.txt'); writeFileSync(report, 'export');
  const read = () => f.files.execute({ kind: 'read', path: report, offset: 0 });
  try {
    writeFileSync(join(f.cwd, 'safe.txt'), 'workspace');
    for (const text of ['{', JSON.stringify({ directories: ['../exports'] }), JSON.stringify({ directories: [exports], extra: true })]) {
      writeFileSync(config, text, { mode: 0o600 }); assert.equal(read().error, 'denied');
      assert.equal(f.files.execute({ kind: 'read', path: 'safe.txt', offset: 0 }).data, Buffer.from('workspace').toString('base64'));
    }
    const policy = JSON.stringify({ directories: [exports] }); writeFileSync(config, policy); chmodSync(config, 0o644); assert.equal(read().error, 'denied');
    chmodSync(config, 0o600); assert.equal(read().error, undefined);
    rmSync(config); const shared = join(f.dir, 'policy.json'); writeFileSync(shared, policy, { mode: 0o600 }); symlinkSync(shared, config); assert.equal(read().error, 'denied');
    rmSync(config); const alias = join(f.dir, 'alias'); symlinkSync(exports, alias, 'dir'); writeFileSync(config, JSON.stringify({ directories: [alias] }), { mode: 0o600 });
    assert.equal(read().error, undefined); assert.equal(f.files.execute({ kind: 'read', path: join(alias, 'report.txt'), offset: 0 }).path, report);
  } finally { f.close(); }
});
test('export grants belong to a conversation, survive reload and revoke across runtimes', () => {
  const f = fixture(); const exports = join(f.dir, 'exports'); mkdirSync(exports); const report = join(exports, 'report.pdf'); writeFileSync(report, 'report');
  const read = (files: SessionFiles) => files.execute({ kind: 'read', path: report, offset: 0 });
  try {
    assert.deepEqual(f.files.exportFolder('../exports'), [exports]); assert.deepEqual(f.files.exportFolder(exports), [exports]);
    const resumed = new SessionFiles(join(f.dir, 'private'), f.cwd, 's'); const fork = new SessionFiles(join(f.dir, 'private'), f.cwd, 'fork');
    assert.equal(read(f.files).error, undefined); assert.equal(read(resumed).error, undefined); assert.equal(read(fork).error, 'denied');
    writeFileSync(join(f.dir, 'private', 'file-exports.json'), JSON.stringify({ directories: [exports] }), { mode: 0o600 });
    assert.equal(read(fork).error, 'denied'); assert.deepEqual(fork.listExports(), []);
    assert.deepEqual(resumed.exportFolder(exports, true), []); assert.equal(read(f.files).error, 'denied');
    fork.exportFolder(exports); assert.equal(read(fork).error, undefined); assert.equal(read(f.files).error, 'denied');
    assert.throws(() => f.files.exportFolder(join(f.dir, 'private')));
    assert.throws(() => f.files.exportFolder(report)); assert.deepEqual(f.files.listExports(), []);
    const hidden = join(f.dir, '.hidden'); mkdirSync(hidden); assert.deepEqual(f.files.exportFolder(hidden), [hidden]);
    const alias = join(f.dir, 'alias'); symlinkSync(exports, alias, 'dir'); assert.deepEqual(f.files.exportFolder(alias), [hidden, exports]);
    assert.deepEqual(f.files.exportFolder(alias, true), [hidden]); assert.deepEqual(f.files.exportFolder(hidden, true), []);
    for (let i = 0; i < 40; i++) { const folder = join(f.dir, `export-${i}`); mkdirSync(folder); f.files.exportFolder(folder); }
    rmSync(join(f.dir, 'export-0'), { recursive: true }); assert.equal(f.files.exportFolder(join(f.dir, 'export-0'), true).length, 39);
    resumed.dispose(); fork.dispose();
  } finally { f.close(); }
});
test('Windows drive links resolve through the WSL mount configuration', { skip: process.platform !== 'linux' || !/microsoft/i.test(release()) }, () => {
  const drive = execFileSync('wslpath', ['-u', 'C:\\'], { encoding: 'utf8' }).trim();
  for (const path of ['C:/exports/report one.pdf', '/C:/exports/report one.pdf', 'C:\\exports\\report one.pdf']) assert.equal(nativeFilePath(path, '/work'), join(drive, 'exports', 'report one.pdf'));
  assert.equal(nativeFilePath('report.pdf', '/work'), '/work/report.pdf');
});
test('authenticated agent file RPC round-trips beyond metadata frame sizes; opt-out and legacy agents deny transfers', async () => {
  const f = fixture(); const h = await harness(); const config = await h.enroll();
  const client = new AgentClient({ config, runtime: randomUUID(), content: true, summary: () => ({ localId: 's', cwd: f.cwd, state: 'working', pending: true }), execute: () => 'invoked', status: () => {}, uploadResume: true, largeFileReads: true, files: operation => f.files.execute(operation) });
  try {
    client.start(); await until(() => h.app.inventory().sessions.length === 1); const session = h.app.inventory().sessions[0].id;
    assert.equal(h.app.inventory().sessions[0].folderApproval, true); assert.equal(h.app.inventory().sessions[0].uploadResume, true); assert.equal(h.app.inventory().sessions[0].largeFileReads, true);
    const operation = { kind: 'upload', id: randomUUID(), name: 'hello.txt', total: FILE_CHUNK_BYTES, offset: 0, data: Buffer.alloc(FILE_CHUNK_BYTES, 65).toString('base64') };
    const download = (path: string) => `/api/download?${new URLSearchParams({ session, path })}`;
    assert.equal((await h.request(download('large.txt'))).status, 401);
    assert.equal((await h.request(`/api/playback?${new URLSearchParams({ session, path: 'movie.mp4' })}`)).status, 401);
    assert.equal((await h.request(`/api/pdf?${new URLSearchParams({ session, path: 'report.pdf', version: 'v' })}`)).status, 401);
    assert.equal((await h.request('/api/files', { session, operation })).status, 401); await h.login();
    assert.equal((await h.request('/api/files', { session, operation }, { Origin: 'https://evil.example' })).status, 403);
    const response = await h.request('/api/files', { session, operation }); assert.equal(response.status, 200); const saved = await response.json() as { path: string };
    const read = await h.request('/api/files', { session, operation: { kind: 'read', path: saved.path, offset: 0 } }); assert.equal(read.status, 200); assert.equal((await read.json() as { data: string }).data, operation.data);
    assert.equal((await h.request('/api/files', { session, operation: { kind: 'read', path: '/etc/passwd', offset: 0 } })).status, 403);
    const payload = Buffer.alloc(FILE_READ_CHUNK_BYTES * 2 + 31, 65); writeFileSync(join(f.cwd, 'large.txt'), payload); const large = await h.request('/api/files', { session, operation: { kind: 'read', path: 'large.txt', offset: 0, length: FILE_READ_CHUNK_BYTES } }); assert.equal(large.status, 200); assert.equal(Buffer.from((await large.json() as { data: string }).data, 'base64').length, FILE_READ_CHUNK_BYTES);
    const streamed = await h.request(download('large.txt')); assert.equal(streamed.status, 200); assert.equal(streamed.headers.get('content-length'), String(payload.length)); assert.match(streamed.headers.get('content-disposition')!, /^attachment;/); assert.equal(streamed.headers.get('cache-control'), 'no-store'); assert.deepEqual(Buffer.from(await streamed.arrayBuffer()), payload);
    assert.equal((await h.request(download('/etc/passwd'))).status, 403); assert.equal((await h.request(download('large.txt'), undefined, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await h.request(download('large.txt'), undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    const direct = await h.request(download('large.txt'), undefined, { 'Sec-Fetch-Site': 'none' }); assert.equal(direct.status, 200); await direct.arrayBuffer();
    writeFileSync(join(f.cwd, 'empty.txt'), ''); const empty = await h.request(download('empty.txt')); assert.equal(empty.status, 200); assert.equal((await empty.arrayBuffer()).byteLength, 0);
    const movie = Buffer.alloc(FILE_READ_CHUNK_BYTES + 20); for (let index = 0; index < movie.length; index++) movie[index] = index % 251; writeFileSync(join(f.cwd, 'movie.mp4'), movie);
    const play = (path: string) => `/api/playback?${new URLSearchParams({ session, path })}`;
    const range = await h.request(play('movie.mp4'), undefined, { Range: 'bytes=100-400' }); assert.equal(range.status, 206); assert.equal(range.headers.get('content-type'), 'video/mp4'); assert.equal(range.headers.get('content-range'), `bytes 100-400/${movie.length}`); assert.equal(range.headers.get('accept-ranges'), 'bytes'); assert.deepEqual(Buffer.from(await range.arrayBuffer()), movie.subarray(100, 401));
    const cross = await h.request(play('movie.mp4'), undefined, { Range: `bytes=10-${FILE_READ_CHUNK_BYTES + 10}` }); assert.equal(cross.status, 206); assert.deepEqual(Buffer.from(await cross.arrayBuffer()), movie.subarray(10, FILE_READ_CHUNK_BYTES + 11));
    const suffix = await h.request(play('movie.mp4'), undefined, { Range: 'bytes=-17' }); assert.equal(suffix.status, 206); assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), movie.subarray(-17));
    const whole = await h.request(play('movie.mp4')); assert.equal(whole.status, 200); assert.deepEqual(Buffer.from(await whole.arrayBuffer()), movie);
    assert.equal((await h.request(play('movie.mp4'), undefined, { Range: 'bytes=9999999-' })).status, 416); assert.equal((await h.request(play('large.txt'))).status, 415); assert.equal((await h.request(play('/etc/passwd'))).status, 403);
    assert.equal((await h.request(play('movie.mp4'), undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    const pdfBytes = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 42)]); writeFileSync(join(f.cwd, 'report.pdf'), pdfBytes); const pdfInfo = f.files.execute({ kind: 'read', path: 'report.pdf', offset: 0 });
    const pdf = (path: string, version: string) => `/api/pdf?${new URLSearchParams({ session, path, version })}`;
    const pdfRange = await h.request(pdf('report.pdf', pdfInfo.version!), undefined, { Range: 'bytes=10-30' }); assert.equal(pdfRange.status, 206); assert.deepEqual(Buffer.from(await pdfRange.arrayBuffer()), pdfBytes.subarray(10, 31));
    assert.equal((await h.request(pdf('report.pdf', 'stale'))).status, 409); assert.equal((await h.request(pdf('/etc/passwd', 'v'))).status, 403); assert.equal((await h.request(pdf('report.pdf', pdfInfo.version!), undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    client.stop();
    const legacy = new FakeAgent(config, randomUUID(), { content: false }); await until(() => legacy.registered);
    const legacyId = h.app.inventory().sessions.find(row => row.runtime === legacy.runtime)!.id;
    assert.equal((await h.request('/api/files', { session: legacyId, operation: { kind: 'read', path: 'safe', offset: 0 } })).status, 403);
    assert.equal((await h.request('/api/files', { session: legacyId, operation: { kind: 'grant', path: '/tmp' } })).status, 403); legacy.close();
    const oldFiles = new FakeAgent(config, randomUUID(), { content: true, files: true }); await until(() => oldFiles.registered); const oldId = h.app.inventory().sessions.find(row => row.runtime === oldFiles.runtime)!.id; assert.equal(h.app.inventory().sessions.find(row => row.id === oldId)?.largeFileReads, false); assert.equal((await h.request('/api/files', { session: oldId, operation: { kind: 'read', path: 'safe', offset: 0, length: FILE_READ_CHUNK_BYTES } })).status, 403); assert.equal((await h.request('/api/files', { session: oldId, operation: { kind: 'upload', id: randomUUID(), name: 'large.bin', total: FILE_READ_CHUNK_BYTES, offset: 0, data: Buffer.alloc(FILE_READ_CHUNK_BYTES).toString('base64') } })).status, 403); assert.equal(oldFiles.closed, false); oldFiles.close();
  } finally { client.stop(); await h.close(); f.close(); }
});
test('file replies are socket-scoped and disconnect releases bounded pending requests', async () => {
  const relay = new FileRelay(); let sent: { id: string } | undefined;
  const ws = { bufferedAmount: 0, send: (text: string) => { sent = JSON.parse(text); } } as unknown as WebSocket;
  const pending = relay.request('a', randomUUID(), 's', ws, { kind: 'read', path: 'report', offset: 0 });
  assert.throws(() => relay.response('b', sent!.id, { data: '' }));
  relay.disconnect('a'); assert.deepEqual(await pending, { error: 'unavailable' });
  relay.response('a', sent!.id, { data: '' });
});
