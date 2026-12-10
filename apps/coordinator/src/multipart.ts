import type { IncomingMessage } from 'node:http';
import Busboy from 'busboy';
import { constants, closeSync, fstatSync, lstatSync, openSync, readdirSync, rmSync, write } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { privateDir } from '../../../packages/protocol/src/local.ts';
import { z } from 'zod';
import { FILE_CHUNK_BYTES, FILE_UPLOAD_CHUNK_BYTES, FILE_MULTIPART_BYTES, uploadName, fileOperation, type FileResult } from '../../../packages/protocol/src/files.ts';

export const MULTIPART_BYTES = FILE_MULTIPART_BYTES;
const metaSchema = z.object({ session: z.string().min(1).max(400), id: z.string().uuid(), name: uploadName, total: z.number().int().min(0).safe(), offset: z.number().int().min(0).safe(), length: z.number().int().min(0).max(MULTIPART_BYTES) }).strict().refine(value => value.offset + value.length <= value.total && (value.length > 0 || value.total === 0));
export type UploadMeta = z.infer<typeof metaSchema>;
export class MultipartError extends Error { constructor(readonly status: number) { super('Upload unavailable'); } }

export function multipartUpload(req: IncomingMessage, handle: (meta: UploadMeta, file: NodeJS.ReadableStream) => Promise<FileResult>): Promise<FileResult> {
  return new Promise((resolve, reject) => {
    let parser: ReturnType<typeof Busboy>;
    try { parser = Busboy({ headers: req.headers, limits: { files: 1, fields: 1, parts: 3, fileSize: MULTIPART_BYTES + 1, fieldSize: 4096 } }); }
    catch { reject(new MultipartError(400)); return; }
    let meta: UploadMeta | undefined; let task: Promise<FileResult> | undefined; let bad = false; let settled = false;
    const fail = (error: unknown) => { if (settled) return; settled = true; req.unpipe(parser); parser.destroy(); req.resume(); reject(error); };
    req.once('aborted', () => fail(new MultipartError(409))); parser.on('error', () => fail(new MultipartError(400)));
    parser.on('fieldsLimit', () => { bad = true; }); parser.on('filesLimit', () => { bad = true; }); parser.on('partsLimit', () => { bad = true; });
    parser.on('field', (name, value, info) => { try { if (name !== 'meta' || meta || info.valueTruncated) throw new Error(); meta = metaSchema.parse(JSON.parse(value)); } catch { bad = true; } });
    parser.on('file', (name, file) => {
      if (name !== 'file' || !meta || task || bad) { bad = true; file.resume(); return; }
      file.on('error', () => {}); file.on('limit', () => { bad = true; });
      task = handle(meta, file).catch(error => { fail(error); throw error; });
      void task.catch(() => {});
    });
    parser.once('finish', () => { if (bad || !meta || !task) { fail(new MultipartError(400)); return; } void task.then(value => { if (!settled) { settled = true; resolve(value); } }, fail); });
    req.pipe(parser);
  });
}

export async function localMultipart(meta: UploadMeta, file: NodeJS.ReadableStream, stateDir: string, send: (operation: z.infer<typeof fileOperation>) => Promise<FileResult>): Promise<FileResult> {
  const directory = join(stateDir, 'incoming'); privateDir(directory);
  const names = readdirSync(directory);
  for (const name of names.slice(0, 256)) {
    if (!/^(?:probe-)?[a-f0-9-]{36}$/.test(name)) continue;
    const path = join(directory, name); try { const stat = lstatSync(path); if (stat.isFile() && stat.nlink === 1 && Date.now() - stat.mtimeMs > 30 * 60_000) rmSync(path); } catch { /* Another request may already have removed it. */ }
  }
  if (readdirSync(directory).length >= 256) throw new MultipartError(429);
  const stage = randomUUID(); const path = join(directory, stage); const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  const identity = fstatSync(fd); let received = 0;
  const cleanup = () => { try { const stat = lstatSync(path); if (stat.ino === identity.ino && stat.dev === identity.dev && stat.nlink === 1) rmSync(path); } catch {} };
  try {
    for await (const chunk of file as AsyncIterable<Buffer>) {
      received += chunk.length; if (received > meta.length) throw new MultipartError(400);
      let written = 0; while (written < chunk.length) { const count = await new Promise<number>((resolve, reject) => write(fd, chunk, written, chunk.length - written, null, (error, size) => error ? reject(error) : resolve(size))); if (!count) throw new MultipartError(409); written += count; }
    }
    if (received !== meta.length) throw new MultipartError(400);
  } catch (error) { closeSync(fd); cleanup(); throw error; }
  closeSync(fd);
  try {
    const result = await send({ kind: 'local_upload', id: meta.id, stage, name: meta.name, total: meta.total, offset: meta.offset, length: meta.length });
    if (result.error) throw new MultipartError(result.error === 'denied' ? 403 : 409);
    if (result.total !== meta.total || result.offset !== meta.offset + meta.length || result.complete !== (result.offset === meta.total) || result.complete && !result.path) throw new MultipartError(409);
    return result;
  } finally { cleanup(); }
}

export async function relayMultipart(meta: UploadMeta, file: NodeJS.ReadableStream, send: (operation: z.infer<typeof fileOperation>) => Promise<FileResult>, largeChunks = false): Promise<FileResult> {
  const chunkSize = largeChunks ? FILE_UPLOAD_CHUNK_BYTES : FILE_CHUNK_BYTES;
  let buffered = Buffer.alloc(0); let received = 0; let offset = meta.offset; let last: FileResult | undefined;
  const deliver = async (bytes: Buffer) => {
    const result = await send({ kind: 'upload', id: meta.id, name: meta.name, total: meta.total, offset, data: bytes.toString('base64') });
    if (result.error) throw new MultipartError(result.error === 'denied' ? 403 : 409);
    offset += bytes.length;
    if (result.total !== meta.total || result.offset !== offset || result.complete !== (offset === meta.total) || result.complete && !result.path) throw new MultipartError(409);
    last = result;
  };
  for await (const chunk of file as AsyncIterable<Buffer>) {
    received += chunk.length; if (received > meta.length) throw new MultipartError(400);
    buffered = Buffer.concat([buffered, chunk]);
    while (buffered.length > chunkSize) { await deliver(buffered.subarray(0, chunkSize)); buffered = buffered.subarray(chunkSize); }
  }
  if (received !== meta.length) throw new MultipartError(400);
  if (buffered.length || meta.length === 0) await deliver(buffered);
  if (!last) throw new MultipartError(400);
  return last;
}
