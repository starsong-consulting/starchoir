import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { localMultipart } from '../apps/coordinator/src/multipart.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { SessionFiles } from '../packages/pi-extension/src/files.ts';
import { FILE_CHUNK_BYTES, LEGACY_MAX_FILE_BYTES } from '../packages/protocol/src/files.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';

test('local multipart sends one scoped staging operation and cleans its temporary file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-local-stage-')); const cwd = join(dir, 'work'); mkdirSync(cwd); const state = join(dir, 'state'); const files = new SessionFiles(state, cwd, 's');
  try {
    const bytes = Buffer.alloc(FILE_CHUNK_BYTES * 4 + 3, 9); const meta = { session: 's', id: randomUUID(), name: 'data.bin', total: bytes.length, offset: 0, length: bytes.length }; const operations: string[] = [];
    const result = await localMultipart(meta, Readable.from([bytes]), state, async operation => { operations.push(operation.kind); return files.execute(operation); });
    assert.deepEqual(operations, ['local_upload']); assert.deepEqual(readFileSync(result.path!), bytes); assert.deepEqual(readdirSync(join(state, 'incoming')), []);
    const resumed = { ...meta, id: randomUUID(), total: bytes.length + 3 }; const first = await localMultipart(resumed, Readable.from([bytes]), state, async operation => files.execute(operation)); assert.equal(first.offset, bytes.length);
    const replay = await localMultipart(resumed, Readable.from([bytes]), state, async operation => files.execute(operation)); assert.equal(replay.offset, bytes.length);
    const done = await localMultipart({ ...resumed, offset: bytes.length, length: 3 }, Readable.from([Buffer.from('end')]), state, async operation => files.execute(operation)); assert.deepEqual(readFileSync(done.path!), Buffer.concat([bytes, Buffer.from('end')]));
    const external = join(dir, 'external'); writeFileSync(external, 'secret'); const stage = randomUUID(); symlinkSync(external, join(state, 'incoming', stage));
    assert.equal(files.execute({ kind: 'local_upload', id: randomUUID(), stage, name: 'bad', total: 6, offset: 0, length: 6 }).error, 'denied');
  } finally { files.dispose(); rmSync(dir, { recursive: true, force: true }); }
});

const form = (meta: object, data: Uint8Array) => { const body = new FormData(); body.append('meta', JSON.stringify(meta)); body.append('file', new Blob([data as Uint8Array<ArrayBuffer>]), 'file.bin'); return body; };
test('same-host proof enables local upload and download without binary relay frames', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-local-fast-')); const cwd = join(dir, 'work'); mkdirSync(cwd); const state = join(dir, 'state'); const files = new SessionFiles(state, cwd, 'conversation');
  const h = await harness(500, { localAgentLoopback: true, localAgentDir: state }); const config = await h.enroll();
  writeFileSync(join(state, 'machine.json'), JSON.stringify({ url: config.url, machine: config.machine, privateKey: config.privateKey }), { mode: 0o600 });
  const runtime = randomUUID(); const kinds: string[] = []; const sha = (value: string) => createHash('sha256').update(value).digest('hex');
  const client = new AgentClient({ config, runtime, content: true, uploadResume: true, largeFiles: true, localFileImport: true, localFileState: sha(`${resolve(state)}\0${realpathSync(state)}`), localFileProof: id => sha(readFileSync(join(state, 'incoming', `probe-${id}`), 'utf8')), summary: () => ({ localId: 'conversation', cwd, state: 'idle', pending: false }), execute: () => 'invoked', status: () => {}, files: operation => { kinds.push(operation.kind); return files.execute(operation); } });
  try {
    client.start(); await until(() => h.app.inventory().sessions.some(row => row.runtime === runtime)); await h.login();
    await until(() => { try { return readdirSync(join(state, 'incoming')).length === 0; } catch { return false; } }); await new Promise(resolve => setTimeout(resolve, 30));
    const session = h.app.inventory().sessions.find(row => row.runtime === runtime)!.id; const bytes = Buffer.alloc(1024 * 1024 + 37, 5); const meta = { session, id: randomUUID(), name: 'data.bin', total: bytes.length, offset: 0, length: bytes.length };
    const response = await fetch(`${h.origin}/api/upload`, { method: 'POST', headers: { Origin: h.origin, Cookie: h.cookie, Connection: 'close' }, body: form(meta, bytes) }); assert.equal(response.status, 200); const result = await response.json() as { path: string }; assert.deepEqual(readFileSync(result.path), bytes); assert.deepEqual(kinds, ['local_upload']);
    kinds.length = 0; const download = await h.request(`/api/download?${new URLSearchParams({ session, path: result.path })}`); assert.equal(download.status, 200); assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes); assert.deepEqual(kinds, []);
    assert.equal((await h.request('/api/files', { session, operation: { kind: 'local_upload', id: randomUUID(), stage: randomUUID(), name: 'x', total: 0, offset: 0, length: 0 } })).status, 403);
  } finally { client.stop(); await h.close(); files.dispose(); rmSync(dir, { recursive: true, force: true }); }
});

test('unproven same-host claims fall back to the agent relay', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-local-unproven-')); const cwd = join(dir, 'work'); mkdirSync(cwd); const state = join(dir, 'state'); const files = new SessionFiles(state, cwd, 'conversation');
  const h = await harness(500, { localAgentLoopback: true, localAgentDir: state }); const config = await h.enroll(); writeFileSync(join(state, 'machine.json'), JSON.stringify({ url: config.url, machine: config.machine, privateKey: config.privateKey }), { mode: 0o600 });
  const runtime = randomUUID(); const kinds: string[] = []; const stateHash = createHash('sha256').update(`${resolve(state)}\0${realpathSync(state)}`).digest('hex');
  const client = new AgentClient({ config, runtime, content: true, uploadResume: true, largeFiles: true, localFileImport: true, localFileState: stateHash, localFileProof: () => undefined, summary: () => ({ localId: 'conversation', cwd, state: 'idle', pending: false }), execute: () => 'invoked', status: () => {}, files: operation => { kinds.push(operation.kind); return files.execute(operation); } });
  try {
    client.start(); await until(() => h.app.inventory().sessions.some(row => row.runtime === runtime)); await h.login();
    const session = h.app.inventory().sessions.find(row => row.runtime === runtime)!.id; const bytes = Buffer.from('data'); const meta = { session, id: randomUUID(), name: 'data.bin', total: bytes.length, offset: 0, length: bytes.length };
    const response = await fetch(`${h.origin}/api/upload`, { method: 'POST', headers: { Origin: h.origin, Cookie: h.cookie, Connection: 'close' }, body: form(meta, bytes) }); assert.equal(response.status, 200); assert.deepEqual(kinds, ['upload']);
  } finally { client.stop(); await h.close(); files.dispose(); rmSync(dir, { recursive: true, force: true }); }
});

test('multipart relay streams and resumes byte-identical file batches with scoped capabilities', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-multipart-')); const cwd = join(dir, 'work'); mkdirSync(cwd); const f = new SessionFiles(join(dir, 'state'), cwd, 'conversation');
  const h = await harness(); const config = await h.enroll();
  const client = new AgentClient({ config, runtime: randomUUID(), content: true, uploadResume: true, largeFiles: true, summary: () => ({ localId: 'conversation', cwd, state: 'idle', pending: false }), execute: () => 'invoked', status: () => {}, files: op => f.execute(op) });
  try {
    client.start(); await until(() => h.app.inventory().sessions.length === 1); const session = h.app.inventory().sessions[0].id; const send = (body: FormData, cookie = h.cookie) => fetch(`${h.origin}/api/upload`, { method: 'POST', headers: { Origin: h.origin, Connection: 'close', ...(cookie ? { Cookie: cookie } : {}) }, body });
    const data = Buffer.alloc(FILE_CHUNK_BYTES * 3 + 17, 7); const meta = { session, id: randomUUID(), name: 'data.bin', total: data.length, offset: 0, length: data.length };
    // Scope rejection can close the socket before a large request body finishes sending.
    assert.equal((await send(form({ ...meta, total: 0, length: 0 }, Buffer.alloc(0)), '')).status, 401); await h.login(); assert.equal(h.app.inventory().sessions[0].largeFiles, true);
    const response = await send(form(meta, data)); assert.equal(response.status, 200); const saved = await response.json() as { path: string; complete: boolean }; assert.equal(saved.complete, true); assert.deepEqual(readFileSync(saved.path), data);
    const replay = await send(form(meta, data)); assert.equal(replay.status, 200); assert.equal((await replay.json() as { path: string }).path, saved.path);
    const empty = await send(form({ ...meta, id: randomUUID(), total: 0, length: 0 }, Buffer.alloc(0))); assert.equal(empty.status, 200); assert.equal((await empty.json() as { complete: boolean }).complete, true);
    const bad = await send(form({ ...meta, id: randomUUID(), length: data.length - 1 }, data)); assert.equal(bad.status, 400);
    const forbidden = await send(form({ ...meta, session: 'not-a-session', id: randomUUID(), total: 0, length: 0 }, Buffer.alloc(0))); assert.equal(forbidden.status, 404);
    const large = { ...meta, id: randomUUID(), total: 4 * 1024 ** 3, length: 1 }; assert.equal((await send(form(large, Buffer.from('x')))).status, 200);
    const oldRuntime = randomUUID(); const old = new AgentClient({ config, runtime: oldRuntime, content: true, uploadResume: true, summary: () => ({ localId: 'old', cwd, state: 'idle', pending: false }), execute: () => 'invoked', status: () => {}, files: op => f.execute(op) });
    old.start(); await until(() => h.app.inventory().sessions.some(row => row.runtime === oldRuntime));
    const legacy = h.app.inventory().sessions.find(row => row.localId === 'old'); assert.ok(legacy); assert.equal(legacy.largeFiles, false);
    assert.equal((await send(form({ ...large, session: legacy.id, id: randomUUID(), total: LEGACY_MAX_FILE_BYTES + 1 }, Buffer.from('x')))).status, 403); old.stop();
  } finally { client.stop(); await h.close(); f.dispose(); rmSync(dir, { recursive: true, force: true }); }
});
