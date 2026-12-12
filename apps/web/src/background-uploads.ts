import { uploadFile } from './files.ts';
import type { UploadAttachment } from './upload-draft.ts';
import { fileHash } from './file-hash.ts';
type Progress = (changes: Partial<UploadAttachment>, fraction?: number) => void;
export type UploadSource = { file: File; digest?: string; running?: ReturnType<typeof startUpload> };

/** A submission changes who saves progress, not the transfer or its server-side ID. */
export function startUpload(session: string, entry: UploadAttachment, file: File, digest: string | undefined, multipart: boolean, progress: Progress) {
  const controller = new AbortController();
  const { signal } = controller;
  const owner = { progress };
  const done = (async () => {
    const hash = digest ?? await fileHash(file, signal);
    signal.throwIfAborted();
    if (entry.digest && entry.digest !== hash) throw new Error('This is a different file. Choose the original file or remove its marker.');
    owner.progress({ digest: hash });
    const checkpoint = { id: entry.uploadId, offset: entry.offset }; let saved = entry.offset;
    const result = await uploadFile(session, file, fraction => {
      signal.throwIfAborted();
      const changes = saved === checkpoint.offset ? {} : { offset: checkpoint.offset };
      saved = checkpoint.offset; owner.progress(changes, fraction);
    }, signal, checkpoint, multipart);
    signal.throwIfAborted();
    return { path: result.path!, offset: file.size, digest: hash };
  })();
  return { id: entry.id, controller, done, owner };
}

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

export async function uploadQueued(session: string, entries: UploadAttachment[], files: Map<string, UploadSource>, resumable: boolean, multipart: boolean, signal: AbortSignal, save: (entries: UploadAttachment[]) => boolean) {
  let uploads = entries.map(item => ({ ...item }));
  function update(id: string, changes: Partial<UploadAttachment>) {
    uploads = uploads.map(item => item.id === id ? { ...item, ...changes } : item);
    if (!save(uploads)) throw new Error('Could not save upload progress.');
  }
  const progress = (id: string): Progress => changes => { if (changes.digest || changes.offset !== undefined) update(id, changes); };
  async function finish(job: ReturnType<typeof startUpload>) {
    const cancel = () => job.controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const result = await job.done;
      signal.throwIfAborted(); update(job.id, result);
    } finally { signal.removeEventListener('abort', cancel); }
  }
  // Adopt the composer's one active file synchronously, even if the background queue is full.
  for (const { running } of files.values()) if (running) {
    running.owner.progress = progress(running.id);
    await finish(running);
  }
  if (uploads.every(item => item.path)) return uploads;
  await acquire(signal);
  try {
    for (const entry of uploads) {
      signal.throwIfAborted(); if (entry.path) continue;
      const source = files.get(entry.id); const file = source?.file;
      if (!file || file.name !== entry.name || file.size !== entry.size) throw new Error('Choose the original file to resume this message.');
      const next = resumable ? entry : { ...entry, uploadId: crypto.randomUUID(), offset: 0 };
      if (!resumable) update(entry.id, { uploadId: next.uploadId, offset: 0 });
      await finish(startUpload(session, next, file, source.digest, multipart, progress(entry.id)));
    }
    return uploads;
  } finally { release(); }
}
