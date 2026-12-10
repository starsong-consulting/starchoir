import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { DownloadError, RELAY_READS_AHEAD, streamDownload } from '../apps/coordinator/src/download.ts';
import { FILE_READ_CHUNK_BYTES, type FileOperation, type FileResult } from '../packages/protocol/src/files.ts';

test('PDF preview ranges preserve scope, version and MIME checks', async () => {
  const content = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(FILE_READ_CHUNK_BYTES + 400, 65)]);
  const read = async (operation: Extract<FileOperation, { kind: 'read' }>): Promise<FileResult> => { const end = Math.min(content.length, operation.offset + FILE_READ_CHUNK_BYTES); return { name: 'report.pdf', total: content.length, offset: end, complete: end === content.length, data: content.subarray(operation.offset, end).toString('base64'), version: 'v1' }; };
  const server = createServer((req, res) => { void streamDownload(res, 'report.pdf', true, read, { pdf: true, version: req.url === '/changed' ? 'old' : 'v1', range: req.headers.range }).catch(error => { res.writeHead(error instanceof DownloadError ? error.status : 500); res.end(); }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try { const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`; const response = await fetch(base, { headers: { Range: 'bytes=12-111' } }); assert.equal(response.status, 206); assert.equal(response.headers.get('content-type'), 'application/pdf'); assert.equal(response.headers.get('content-disposition')?.startsWith('attachment'), true); assert.deepEqual(Buffer.from(await response.arrayBuffer()), content.subarray(12, 112)); assert.equal((await fetch(`${base}/changed`)).status, 409); }
  finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('streamed downloads stop on changed files without completing a partial response', async () => {
  let reads = 0; const size = FILE_READ_CHUNK_BYTES * 2;
  const read = async (operation: Extract<FileOperation, { kind: 'read' }>): Promise<FileResult> => {
    reads++;
    if (operation.offset) return { error: 'denied' };
    return { name: 'report.bin', total: size, offset: FILE_READ_CHUNK_BYTES, complete: false, data: Buffer.alloc(FILE_READ_CHUNK_BYTES, 7).toString('base64'), version: 'one' };
  };
  const server = createServer((_req, res) => { void streamDownload(res, 'report.bin', true, read); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
    assert.equal(response.status, 200);
    await assert.rejects(response.arrayBuffer());
    assert.equal(reads, 2);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('streamed downloads stop requesting chunks when the client disconnects', async () => {
  let reads = 0; let release!: () => void; const waiting = new Promise<void>(resolve => { release = resolve; });
  const size = FILE_READ_CHUNK_BYTES * 12;
  const read = async (operation: Extract<FileOperation, { kind: 'read' }>): Promise<FileResult> => {
    reads++; if (operation.offset) await waiting;
    const offset = operation.offset + FILE_READ_CHUNK_BYTES;
    return { name: 'report.bin', total: size, offset, complete: offset === size, data: Buffer.alloc(FILE_READ_CHUNK_BYTES, 7).toString('base64'), version: 'one' };
  };
  let disconnected!: () => void; const closed = new Promise<void>(resolve => { disconnected = resolve; });
  const server = createServer((_req, res) => { res.once('close', disconnected); void streamDownload(res, 'report.bin', true, read); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const controller = new AbortController(); const response = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/`, { signal: controller.signal });
    const reader = response.body!.getReader(); await reader.read(); controller.abort(); await closed; release(); await new Promise(resolve => setImmediate(resolve));
    assert.ok(reads <= 1 + RELAY_READS_AHEAD);
  } finally { release(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('same-host files stream with ranges, revalidation and mid-stream revocation', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
  const { SessionFiles } = await import('../packages/pi-extension/src/files.ts');
  const { sendLocalFile } = await import('../apps/coordinator/src/download.ts');
  const dir = mkdtempSync(join(tmpdir(), 'local-send-')), cwd = join(dir, 'work'); mkdirSync(cwd); mkdirSync(join(dir, 'state'), { mode: 0o700 });
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(3 * 1024 * 1024, 66)]); writeFileSync(join(cwd, 'report.pdf'), pdf);
  const reader = new SessionFiles(join(dir, 'state'), cwd, 'local', undefined, true);
  let revoke = false;
  const server = createServer((req, res) => {
    const file = reader.openLocalFile('report.pdf'); const version = new URL(req.url!, 'http://x').searchParams.get('version') ?? undefined;
    const current = file.current; file.current = () => !revoke && current();
    void sendLocalFile(res, file, { pdf: !!version, version, range: req.headers.range, ifNoneMatch: req.headers['if-none-match'] as string | undefined, check: () => {} }).catch(error => { res.writeHead(error instanceof DownloadError ? error.status : 500); res.end(); });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const whole = await fetch(base); assert.equal(whole.status, 200); assert.equal(whole.headers.get('accept-ranges'), 'bytes'); assert.match(whole.headers.get('content-disposition')!, /^attachment/);
    assert.deepEqual(Buffer.from(await whole.arrayBuffer()), pdf); const tag = whole.headers.get('etag')!;
    assert.equal((await fetch(base, { headers: { 'If-None-Match': tag } })).status, 304);
    const version = reader.openLocalFile('report.pdf'); const v = version.version; (await import('node:fs')).closeSync(version.fd);
    const part = await fetch(`${base}/?version=${encodeURIComponent(v)}`, { headers: { Range: 'bytes=-100' } });
    assert.equal(part.status, 206); assert.equal(part.headers.get('content-range'), `bytes ${pdf.length - 100}-${pdf.length - 1}/${pdf.length}`); assert.match(part.headers.get('cache-control')!, /immutable/);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), pdf.subarray(-100));
    assert.equal((await fetch(`${base}/?version=old`)).status, 409);
    assert.equal((await fetch(base, { headers: { Range: `bytes=${pdf.length}-` } })).status, 416);
    revoke = true; const stopped = await fetch(base); assert.equal(stopped.status, 200); await assert.rejects(stopped.arrayBuffer());
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); reader.dispose(); rmSync(dir, { recursive: true, force: true }); }
});
