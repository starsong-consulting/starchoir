import { type AssetScope, MAX_STYLESHEET, passiveMime } from './html-files.ts';
import { cachedThumbnail, thumbnail } from '../../../packages/pi-extension/src/thumbnail.ts';
import { closeSync, createReadStream } from 'node:fs';
import { mkdtemp, open, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { FILE_CHUNK_BYTES, FILE_READ_CHUNK_BYTES, type FileOperation, type FileResult } from '../../../packages/protocol/src/files.ts';
import { playbackFormat } from '../../../packages/protocol/src/playback.ts';
import { LOCAL_WHOLE_READ_BYTES, versionToken } from '../../../packages/pi-extension/src/files.ts';

type ReadOperation = Extract<FileOperation, { kind: 'read' }>;
const imageDigests = new Map<string,string>();
export const RELAY_READS_AHEAD = 3;
// Requests are authorized by cookie, so shared caches must not keep responses.
export const IMMUTABLE = 'private, max-age=31536000, immutable';
export const REVALIDATE = 'private, no-cache, must-revalidate';
export class DownloadError extends Error { constructor(readonly status: number) { super('Download unavailable'); } }

export async function streamDownload(res: ServerResponse, path: string, largeReads: boolean, read: (operation: ReadOperation) => Promise<FileResult & { bytes?: Buffer }>, options: { playback?: boolean; pdf?: boolean; preview?: { scope: AssetScope; tail: string; asset: boolean }; image?: boolean; version?: string; range?: string; local?: boolean; localWhole?: boolean; thumbnail?: boolean; ifNoneMatch?: string; imageScope?: string; imageReadComplete?: () => void; token?: string } = {}) {
  const chunkSize = options.localWhole ? LOCAL_WHOLE_READ_BYTES : options.local ? 1024 * 1024 : largeReads ? FILE_READ_CHUNK_BYTES : FILE_CHUNK_BYTES;
  // A conditional GET still crosses the host's read authorization boundary, but
  // on a modern host it needn't relay an entire chunk just to learn the version.
  const probeSize = options.imageScope && options.ifNoneMatch && largeReads ? 1 : chunkSize;
  const request = (offset: number, version?: string, length = chunkSize) => read({ kind: 'read', path, offset, ...(version ? { version } : {}), ...(largeReads || options.local ? { length } : {}) });
  const first = await request(0, undefined, probeSize);
  if (first.error) throw new DownloadError(first.error === 'denied' ? 403 : 409);
  if (first.total === undefined || first.data === undefined && !first.bytes || !first.version || first.name === undefined) throw new DownloadError(409);
  const total = first.total; const version = first.version;
  if (options.version && options.version !== version) throw new DownloadError(409);
  function validate(value: FileResult & { bytes?: Buffer }, offset: number) {
    if (value.error || value.total !== total || value.version !== version || value.data === undefined && !value.bytes) throw new Error('File changed or unavailable');
    const bytes = value.bytes ?? Buffer.from(value.data!, 'base64'); const end = Math.min(offset + (offset === 0 ? probeSize : chunkSize), total);
    if (value.data !== undefined && bytes.toString('base64') !== value.data || bytes.length !== end - offset || value.offset !== end || value.complete !== (end === total)) throw new Error('Invalid file chunk');
    return bytes;
  }
  let initial: Buffer; try { initial = validate(first, 0); } catch { throw new DownloadError(409); }
  // Chunk boundaries are fixed by the first read, so later reads are requested ahead
  // of the socket instead of one host round trip per chunk.
  const ahead = options.local ? 2 : RELAY_READS_AHEAD;
  async function* chunks(start: number, end: number) {
    const offsets: number[] = [];
    for (let offset = start; offset <= end; offset += offset === 0 ? initial.length : Math.min(chunkSize, total - offset)) offsets.push(offset);
    const pending: Promise<Buffer>[] = []; let next = 0;
    const fill = () => {
      while (pending.length < ahead && next < offsets.length && !res.destroyed) {
        const offset = offsets[next++];
        const read = offset === 0 ? Promise.resolve(initial) : request(offset, version).then(value => validate(value, offset));
        read.catch(() => {}); pending.push(read);
      }
    };
    for (const offset of offsets) {
      fill(); if (res.destroyed) return;
      const bytes = await pending.shift()!;
      if (res.destroyed) return;
      const part = bytes.subarray(0, Math.min(bytes.length, end - offset + 1));
      if (!part.length) throw new Error('Empty file chunk');
      yield part;
    }
  }
  if (res.destroyed) return;
  const name = first.name.replace(/[\x00-\x1f\x7f/\\]/g, '_') || 'download';
  const format = options.playback ? playbackFormat(name) : undefined;
  if (options.playback && !format) throw new DownloadError(415);
  if (options.pdf && (!/\.pdf$/i.test(name) || initial.subarray(0, 1024).indexOf('%PDF-') < 0)) throw new DownloadError(415);
  const preview = options.preview;
  const html = preview && !preview.asset;
  const assetMime = preview?.asset ? passiveMime(path, initial, first) : undefined;
  if (preview?.asset && !assetMime) throw new DownloadError(415);
  if (html && !/\.html?$/i.test(name)) throw new DownloadError(415);
  if (options.image && !first.mime?.startsWith('image/')) throw new DownloadError(415);
  if (options.image && options.imageScope) {
    const key = JSON.stringify([options.imageScope,path,version]);
    let digest = imageDigests.get(key);
    const tag = (small: boolean) => `"${small ? 'webp240-v1' : 'original'}-${digest}"`;
    const thumbKey = () => JSON.stringify([key, tag(true)]);
    const headers = { 'Cache-Control':options.token && versionToken(version) === options.token ? IMMUTABLE : REVALIDATE, Vary:'Cookie', 'X-Content-Type-Options':'nosniff' };
    const sendThumb = (bytes: Buffer) => {
      res.writeHead(200, { ...headers, ETag: tag(true), 'Content-Type':'image/webp', 'Content-Length':bytes.length }); res.end(bytes);
    };
    if (digest && options.ifNoneMatch === tag(!!options.thumbnail)) { res.writeHead(304,{...headers,ETag:tag(!!options.thumbnail)}); res.end(); return; }
    if (digest && options.thumbnail) { const cached = cachedThumbnail(thumbKey()); if (cached) { sendThumb(cached); return; } }
    if (!digest || options.thumbnail) {
      const dir = await mkdtemp(join(tmpdir(),'.starchoir-image-'));
      try {
        const file = await open(join(dir,'bytes'),'wx+',0o600);
        try {
          if (process.platform !== 'win32') await unlink(join(dir,'bytes'));
          const hash = createHash('sha256');
          for await (const bytes of chunks(0, total - 1)) { await file.writeFile(bytes); hash.update(bytes); }
          if (res.destroyed) return;
          // Resizing and writing to the dashboard no longer occupy the host's image lane.
          options.imageReadComplete?.();
          digest = hash.digest('hex'); imageDigests.set(key,digest); if (imageDigests.size > 4096) imageDigests.delete(imageDigests.keys().next().value!);
          if (options.thumbnail) {
            // Preserve the remote original fallback where the optional decoder isn't installed.
            let small; try { small = await thumbnail(file.fd, thumbKey()); } catch { /* Serve the validated original below. */ }
            if (small) { sendThumb(small); return; }
          }
          if (options.ifNoneMatch === tag(false)) { res.writeHead(304,{...headers,ETag:tag(false)}); res.end(); return; }
          res.writeHead(200,{...headers,ETag:tag(false),'Content-Type':first.mime!, 'Content-Length':total}); await pipeline(file.createReadStream({start:0,autoClose:true}),res); return;
        } finally { await file.close(); }
      } finally { await rm(dir,{recursive:true,force:true}); }
    }
    for (const [name,value] of Object.entries(headers)) res.setHeader(name,value);
    res.setHeader('ETag',tag(false));
  }
  const range = (options.playback || options.pdf) && options.range ? byteRange(options.range, total) : { start: 0, end: total - 1, partial: false };
  if (!range) { res.writeHead(416, { 'Content-Range': `bytes */${total}`, 'Accept-Ranges': 'bytes' }); res.end(); return; }
  const { start, end, partial } = range;
  const headers = { 'Content-Type': html ? 'text/html; charset=utf-8' : assetMime ?? (options.pdf ? 'application/pdf' : options.image ? first.mime! : format?.mime ?? 'application/octet-stream'), ...(html ? {} : { 'Content-Length': Math.max(0, end - start + 1) }), 'Content-Disposition': disposition(format || preview || options.image ? 'inline' : 'attachment', name), ...(format || options.pdf ? { 'Accept-Ranges': 'bytes' } : {}), ...(partial ? { 'Content-Range': `bytes ${start}-${end}/${total}` } : {}) };
  if (preview && assetMime?.startsWith('text/css')) {
    if (total > MAX_STYLESHEET) throw new DownloadError(413);
    const parts: Buffer[] = [];
    for await (const part of chunks(start, end)) parts.push(part);
    if (res.destroyed) return;
    const css = Buffer.concat(parts); preview.scope.stylesheet(preview.tail, css);
    res.writeHead(200, headers); res.end(css); return;
  }
  res.writeHead(partial ? 206 : 200, headers);
  try {
    const source = Readable.from(chunks(start, end), { objectMode: false });
    if (html) await pipeline(source.setEncoding('utf8'), preview.scope.document(preview.tail), res);
    else await pipeline(source, res);
  } catch { res.destroy(); }
}

function disposition(kind: 'inline' | 'attachment', name: string) {
  const encoded = encodeURIComponent(name).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="download"; filename*=UTF-8''${encoded}`;
}
// One satisfiable `bytes=` range, or undefined for 416.
export function byteRange(value: string, total: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || !total || !(match[1] || match[2])) return undefined;
  const left = match[1] ? Number(match[1]) : undefined; const right = match[2] ? Number(match[2]) : undefined;
  if (left === undefined) return Number.isSafeInteger(right) && right! > 0 ? { start: Math.max(0, total - right!), end: total - 1, partial: true } : undefined;
  if (Number.isSafeInteger(left) && left < total && (right === undefined || Number.isSafeInteger(right) && right >= left)) return { start: left, end: right === undefined ? total - 1 : Math.min(right, total - 1), partial: true };
  return undefined;
}

type LocalFile = { fd: number; size: number; mime: string; head: Buffer; version: string; name: string; current: () => boolean };
// Same-host files go straight from the descriptor to the socket. Authorization and
// file identity are rechecked at least once a second and before the final bytes.
export async function sendLocalFile(res: ServerResponse, file: LocalFile, options: { playback?: boolean; pdf?: boolean; asset?: string; version?: string; range?: string; ifNoneMatch?: string; check: () => void }) {
  let streamOwnsFd = false;
  try {
    if (options.version && options.version !== file.version) throw new DownloadError(409);
    const name = file.name.replace(/[\x00-\x1f\x7f/\\]/g, '_') || 'download';
    const format = options.playback ? playbackFormat(name) : undefined;
    if (options.playback && !format) throw new DownloadError(415);
    if (options.pdf && (!/\.pdf$/i.test(name) || file.head.subarray(0, 1024).indexOf('%PDF-') < 0)) throw new DownloadError(415);
    const total = file.size; const tag = `"${versionToken(file.version)}"`;
    // A PDF URL carries its version, so it can stay cached; other paths revalidate.
    const cache = { ETag: tag, 'Cache-Control': options.pdf ? IMMUTABLE : 'private, no-cache', Vary: 'Cookie', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
    if (options.ifNoneMatch === tag) { res.writeHead(304, cache); res.end(); return; }
    const range = options.range ? byteRange(options.range, total) : { start: 0, end: total - 1, partial: false };
    if (!range) { res.writeHead(416, { 'Content-Range': `bytes */${total}`, 'Accept-Ranges': 'bytes' }); res.end(); return; }
    const { start, end, partial } = range;
    res.writeHead(partial ? 206 : 200, { ...cache, 'Content-Type': options.asset ?? (options.pdf ? 'application/pdf' : format?.mime ?? 'application/octet-stream'), 'Content-Length': Math.max(0, end - start + 1), 'Content-Disposition': disposition(format || options.asset ? 'inline' : 'attachment', name), ...(partial ? { 'Content-Range': `bytes ${start}-${end}/${total}` } : {}) });
    if (end < start) { res.end(); return; }
    const stream = createReadStream('', { fd: file.fd, start, end, autoClose: true, highWaterMark: 1024 * 1024 }); streamOwnsFd = true;
    let checked = Date.now(), sent = start;
    try {
      await pipeline(stream, async function* (source: AsyncIterable<Buffer>) {
        for await (const chunk of source) {
          sent += chunk.length;
          if (sent > end || Date.now() - checked >= 1000) { options.check(); if (!file.current()) throw new Error('File changed or access revoked'); checked = Date.now(); }
          yield chunk;
        }
      }, res);
    } catch { res.destroy(); }
  } finally { if (!streamOwnsFd) closeSync(file.fd); }
}
