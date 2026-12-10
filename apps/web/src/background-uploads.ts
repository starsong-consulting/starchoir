import { uploadFile } from './files.ts';
import type { UploadAttachment } from './upload-draft.ts';
import { fileHash } from './file-hash.ts';
type Source = { file: File; digest?: string };

let active = 0;
const waiting: { start: () => void; cancel: () => void }[] = [];
function acquire(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason);
  if (active < 2) { active++; return Promise.resolve(); }
  return new Promise((resolve, reject) => {
    const item = { start: () => { signal.removeEventListener('abort', item.cancel); active++; resolve(); }, cancel: () => { const index = waiting.indexOf(item); if (index >= 0) waiting.splice(index, 1); reject(signal.reason); } };
    waiting.push(item); signal.addEventListener('abort', item.cancel, { once: true });
  });
}
function release() { active--; waiting.shift()?.start(); }

export async function uploadQueued(session: string, entries: UploadAttachment[], files: Map<string, Source>, resumable: boolean, multipart: boolean, signal: AbortSignal, save: (entries: UploadAttachment[]) => boolean) {
  await acquire(signal);
  try { return await transfer(session, entries, files, resumable, multipart, signal, save); } finally { release(); }
}
async function transfer(session: string, entries: UploadAttachment[], files: Map<string, Source>, resumable: boolean, multipart: boolean, signal: AbortSignal, save: (entries: UploadAttachment[]) => boolean) {
  let uploads = entries.map(item => ({ ...item }));
  function update(id: string, changes: Partial<UploadAttachment>) {
    uploads = uploads.map(item => item.id === id ? { ...item, ...changes } : item);
    if (!save(uploads)) throw new Error('Could not save upload progress.');
  }
  for (const entry of uploads) {
    signal.throwIfAborted(); if (entry.path) continue;
    const source = files.get(entry.id); const file = source?.file;
    if (!file || file.name !== entry.name || file.size !== entry.size) throw new Error('Choose the original file to resume this message.');
    const hash = source.digest ?? await fileHash(file, signal);
    signal.throwIfAborted();
    if (entry.digest && entry.digest !== hash) throw new Error('The selected file is different from the original.');
    const id = resumable ? entry.uploadId : crypto.randomUUID(); const offset = resumable ? entry.offset : 0;
    update(entry.id, { uploadId: id, offset, digest: hash });
    const checkpoint = { id, offset }; let savedOffset = offset;
    const result = await uploadFile(session, file, () => { signal.throwIfAborted(); if (checkpoint.offset !== savedOffset) { savedOffset = checkpoint.offset; update(entry.id, { offset: savedOffset }); } }, signal, checkpoint, multipart);
    signal.throwIfAborted(); update(entry.id, { path: result.path!, offset: file.size });
  }
  return uploads;
}
