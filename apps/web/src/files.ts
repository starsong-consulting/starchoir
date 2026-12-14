import { FILE_CHUNK_BYTES, FILE_READ_CHUNK_BYTES, validUploadName, fileResult, type FileOperation, type FileResult } from '../../../packages/protocol/src/files.ts';
let active = 0;
const waiting: { signal?: AbortSignal; grant: () => void; cancel: () => void }[] = [];
function acquire(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (active < 2) { active++; return Promise.resolve(); }
  if (waiting.length >= 64) return Promise.reject(new Error('Too many file requests are waiting.'));
  return new Promise((resolve, reject) => {
    const entry = { signal, grant: () => { signal?.removeEventListener('abort', entry.cancel); active++; resolve(); }, cancel: () => { const index = waiting.indexOf(entry); if (index >= 0) waiting.splice(index, 1); reject(signal?.reason); } };
    waiting.push(entry); signal?.addEventListener('abort', entry.cancel, { once: true });
  });
}
function release() { active--; const next = waiting.shift(); if (next) next.grant(); }
export class FileRetryableError extends Error {}
export function isRetryableFileError(error: unknown) {
  return error instanceof FileRetryableError || error instanceof FileAccessError && error.code === 'unavailable' || error instanceof TypeError || error instanceof Error && error.name === 'TimeoutError';
}
export class FileAccessError extends Error {
  constructor(readonly code: 'denied' | 'unavailable', message: string) { super(message); }
}
export async function fileApi(session: string, operation: FileOperation, signal?: AbortSignal): Promise<FileResult> {
  await acquire(signal);
  try {
    const response = await fetch('/api/files', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session, operation }), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000) });
    const raw = await response.json().catch(() => { if ([408, 409, 429].includes(response.status) || response.status >= 500) throw new FileRetryableError(`File request failed (${response.status}).`); throw new Error('Invalid file response.'); }); const parsed = fileResult.safeParse(raw);
    if (parsed.success && parsed.data.error === 'denied') throw new FileAccessError('denied', operation.kind === 'secret' || operation.kind === 'secrets' ? 'Secret storage denied. Reload the Pi extension and check private storage capacity.' : operation.kind === 'read' ? 'File blocked or missing.' : operation.kind === 'list_folder' ? 'Folder blocked, missing, or not exported for this conversation.' : operation.kind === 'grant' ? 'Folder approval failed. Check that the folder exists and is accessible.' : 'Upload denied. Check the filename, transfer integrity or private upload capacity.');
    if (parsed.success && parsed.data.error === 'unavailable') throw new FileAccessError('unavailable', 'The original Pi session could not provide this file. Check its connection and retry.');
    if (!response.ok) {
      if ([408, 409, 429].includes(response.status) || response.status >= 500) throw new FileRetryableError(response.status === 409 ? 'This Pi session is not connected or did not respond.' : `File request failed (${response.status}).`);
      throw new Error(response.status === 401 ? 'File access requires signing in again.' : response.status === 403 ? 'File access denied. This session needs file sharing and your device needs control permission.' : `File request failed (${response.status}).`);
    }
    if (!parsed.success) throw parsed.error;
    return parsed.data;
  } finally { release(); }
}
export async function approveFileFolder(session: string, path: string, signal?: AbortSignal, folder?: string) {
  const result = await fileApi(session, { kind: 'grant', path, folder }, signal);
  if (!result.complete) throw new Error('Folder approval was not confirmed.');
  return result.path;
}
export function encodeBytes(bytes: Uint8Array) { let value = ''; for (const byte of bytes) value += String.fromCharCode(byte); return btoa(value); }
export function decodeBytes(value: string) {
  const binary = atob(value), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
export interface UploadCheckpoint { id: string; offset: number; }
const MULTIPART_BYTES = 4 * 1024 * 1024;
async function uploadMultipart(session: string, file: File, id: string, offset: number, length: number, progress: (bytes: number) => void, signal?: AbortSignal): Promise<FileResult> {
  await acquire(signal);
  try {
    return await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest(); let last = 0;
      const abort = () => xhr.abort(); const finish = () => signal?.removeEventListener('abort', abort);
      xhr.open('POST', '/api/upload'); xhr.withCredentials = true; xhr.timeout = 180_000;
      xhr.upload.onprogress = event => { const now = Date.now(); if (now - last >= 100) { last = now; progress(Math.min(length, event.loaded)); } };
      xhr.onload = () => { finish(); try { if (xhr.status !== 200) throw new Error(xhr.status === 403 ? 'Upload denied. Check file scope or capacity.' : 'Upload could not be confirmed. Retry or resume.'); const result = fileResult.parse(JSON.parse(xhr.responseText)); if (result.error) throw new Error('Upload could not be confirmed. Retry or resume.'); resolve(result); } catch (error) { reject(error); } };
      xhr.onerror = () => { finish(); reject(new Error('Upload connection failed. Retry or resume.')); };
      xhr.ontimeout = () => { finish(); reject(new Error('Upload timed out. Retry or resume.')); };
      xhr.onabort = () => { finish(); reject(signal?.reason ?? new DOMException('Aborted', 'AbortError')); };
      const form = new FormData(); form.append('meta', JSON.stringify({ session, id, name: file.name, total: file.size, offset, length })); form.append('file', file.slice(offset, offset + length), file.name);
      signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) { finish(); reject(signal.reason); return; } try { xhr.send(form); } catch (error) { finish(); reject(error); }
    });
  } finally { release(); }
}
export async function uploadFile(session: string, file: File, progress: (n: number) => void, signal?: AbortSignal, checkpoint: UploadCheckpoint = { id: crypto.randomUUID(), offset: 0 }, multipart = false) {
  if (!validUploadName(file.name)) throw new Error('Unsupported filename.');
  if (!Number.isSafeInteger(checkpoint.offset) || checkpoint.offset < 0 || checkpoint.offset > file.size) throw new Error('Invalid upload checkpoint.');
  const chunkSize = multipart ? MULTIPART_BYTES : FILE_CHUNK_BYTES;
  const id = checkpoint.id; let offset = checkpoint.offset === file.size && file.size ? Math.floor((file.size - 1) / chunkSize) * chunkSize : checkpoint.offset;
  progress(file.size ? offset / file.size : 0);
  do {
    signal?.throwIfAborted();
    const length = Math.min(chunkSize, file.size - offset);
    const result = multipart ? await uploadMultipart(session, file, id, offset, length, sent => progress(file.size ? Math.min(.999, (offset + sent) / file.size) : 0), signal) : await fileApi(session, { kind: 'upload', id, name: file.name, total: file.size, offset, data: encodeBytes(new Uint8Array(await file.slice(offset, offset + length).arrayBuffer())) }, signal);
    if (result.offset !== offset + length || result.total !== file.size || result.complete !== (result.offset === file.size)) throw new Error('Upload acknowledgement invalid.');
    offset = result.offset; checkpoint.offset = offset; progress(file.size ? offset / file.size : 1);
    if (result.complete) { if (!result.path || !result.name) throw new Error('Missing upload path.'); return result; }
  } while (offset < file.size);
  throw new Error('Incomplete upload.');
}
interface FileSeed { session: string; path: string; info: FileResult; firstBytes: Uint8Array<ArrayBuffer>; largeReads: boolean; }
export async function readFile(session: string, path: string, limit = 20 * 1024 * 1024, signal?: AbortSignal, seed?: FileSeed, largeReads = false) {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('Invalid file limit.');
  if (seed && (seed.session !== session || seed.path !== path || seed.largeReads !== largeReads)) throw new Error('Invalid file preview.');
  const first = seed?.info ?? await fileApi(session, { kind: 'read', path, offset: 0, ...(largeReads ? { length: Math.max(1, Math.min(limit, FILE_READ_CHUNK_BYTES)) } : {}) }, signal);
  if (first.total === undefined || first.data === undefined || !first.version) throw new Error('File changed or invalid response.');
  const initial = seed?.firstBytes ?? decodeBytes(first.data); const total = first.total; const version = first.version;
  if (first.offset !== initial.length || first.offset > total || first.complete !== (first.offset === total) || (!initial.length && !first.complete)) throw new Error('Invalid file chunk.');
  const chunks: Uint8Array<ArrayBuffer>[] = [initial.slice(0, limit)]; const chunkSize = largeReads ? FILE_READ_CHUNK_BYTES : initial.length; let offset = first.offset;
  const wanted = Math.min(total, limit);
  while (offset < wanted) {
    signal?.throwIfAborted(); const offsets = [offset]; if (offset + chunkSize < wanted) offsets.push(offset + chunkSize);
    const batch = new AbortController(); const batchSignal = signal ? AbortSignal.any([signal, batch.signal]) : batch.signal;
    const results = await Promise.all(offsets.map(async start => {
      const length = largeReads ? Math.min(chunkSize, wanted - start) : chunkSize;
      const result = await fileApi(session, { kind: 'read', path, offset: start, version, ...(largeReads ? { length } : {}) }, batchSignal);
      if (result.total !== total || result.data === undefined || result.version !== version) throw new Error('File changed or invalid response.');
      const bytes = decodeBytes(result.data); const end = Math.min(start + length, total);
      if (result.offset !== end || bytes.length !== end - start || result.complete !== (end === total)) throw new Error('Invalid file chunk.');
      return bytes;
    })).catch(error => { batch.abort(); throw error; });
    for (let i = 0; i < offsets.length; i++) chunks.push(results[i].slice(0, Math.max(0, wanted - offsets[i])));
    offset = Math.min(total, offsets[offsets.length - 1] + chunkSize);
  }
  return { info: first, bytes: new Blob(chunks, { type: first.mime ?? 'application/octet-stream' }), truncated: wanted < total, seed: { session, path, info: first, firstBytes: initial, largeReads } };
}
/** The chunk of a file that starts at offset, from the version already read. */
export async function readChunk(session: string, path: string, offset: number, version: string, signal?: AbortSignal, largeReads = false) {
  const result = await fileApi(session, { kind: 'read', path, offset, version, ...(largeReads ? { length: FILE_READ_CHUNK_BYTES } : {}) }, signal);
  if (result.data === undefined || result.total === undefined || result.version !== version) throw new Error('File changed. Reopen it.');
  const bytes = decodeBytes(result.data);
  if (result.offset !== offset + bytes.length || result.complete !== (result.offset === result.total) || !bytes.length && !result.complete) throw new Error('Invalid file chunk.');
  return { bytes, complete: result.complete };
}
export async function readImage(session: string, path: string, limit: number, signal?: AbortSignal, largeReads = false) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid image limit.');
  const first = await fileApi(session, { kind: 'read', path, offset: 0, ...(largeReads ? { length: Math.max(1, Math.min(limit, FILE_READ_CHUNK_BYTES)) } : {}) }, signal);
  if (first.error) throw new FileAccessError(first.error, 'Image preview unavailable.');
  if (first.total === undefined || first.data === undefined || !first.version || !first.mime?.startsWith('image/') || first.total > limit) throw new Error('Not a previewable image.');
  const initial = decodeBytes(first.data);
  return readFile(session, path, limit, signal, { session, path, info: first, firstBytes: initial, largeReads }, largeReads);
}
export { localFileReference } from '../../../packages/protocol/src/file-links.ts';
import { localFileReference } from '../../../packages/protocol/src/file-links.ts';
export function localFile(value: string) { return localFileReference(value)?.path; }
