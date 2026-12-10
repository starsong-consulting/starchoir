import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { uploadFile } from '../apps/web/src/files.ts';
import { fileHash } from '../apps/web/src/file-hash.ts';

const BATCH = 4 * 1024 * 1024;
test('file hashing is incremental and matches SHA-256', async () => {
  const bytes = Buffer.alloc(5 * 1024 * 1024 + 17, 71); const file = new File([bytes], 'large.bin');
  assert.equal(await fileHash(file), createHash('sha256').update(bytes).digest('hex'));
  const controller = new AbortController(); controller.abort(); await assert.rejects(fileHash(file, controller.signal));
});
test('multipart cancellation leaves the last acknowledged checkpoint unchanged', async () => {
  const original = globalThis.XMLHttpRequest; let active: any;
  class HangingXHR { upload = {}; withCredentials = false; timeout = 0; onabort?: () => void; open() {} send() { active = this; } abort() { this.onabort?.(); } }
  Object.assign(globalThis, { XMLHttpRequest: HangingXHR });
  try {
    const controller = new AbortController(); const checkpoint = { id: randomUUID(), offset: 0 }; const file = new File(['data'], 'x.txt');
    const pending = uploadFile('session', file, () => {}, controller.signal, checkpoint, true); await new Promise(resolve => setTimeout(resolve, 0)); assert.ok(active); controller.abort();
    await assert.rejects(pending); assert.equal(checkpoint.offset, 0);
  } finally { Object.assign(globalThis, { XMLHttpRequest: original }); }
});
test('multipart browser uploads use bounded binary batches and advance checkpoints only after acknowledgment', async () => {
  const original = globalThis.XMLHttpRequest; const requests: any[] = []; const progress: number[] = [];
  class FakeXHR {
    upload: { onprogress?: (event: { loaded: number }) => void } = {}; status = 200; responseText = ''; withCredentials = false; timeout = 0;
    onload?: () => void; onerror?: () => void; onabort?: () => void; ontimeout?: () => void;
    open(method: string, path: string) { assert.equal(method, 'POST'); assert.equal(path, '/api/upload'); }
    send(form: FormData) { const meta = JSON.parse(String(form.get('meta'))); const blob = form.get('file') as File; requests.push({ meta, blob, xhr: this }); this.upload.onprogress?.({ loaded: blob.size }); this.responseText = JSON.stringify({ total: meta.total, offset: meta.offset + blob.size, complete: meta.offset + blob.size === meta.total, ...(meta.offset + blob.size === meta.total ? { path: '/uploads/file', name: 'large.bin' } : {}) }); queueMicrotask(() => this.onload?.()); }
    abort() { this.onabort?.(); }
  }
  Object.assign(globalThis, { XMLHttpRequest: FakeXHR });
  try {
    const file = new File([Buffer.alloc(BATCH + 17, 5)], 'large.bin'); const checkpoint = { id: randomUUID(), offset: 0 };
    const result = await uploadFile('session', file, value => progress.push(value), undefined, checkpoint, true);
    assert.equal(requests.length, 2); assert.deepEqual(requests.map(row => row.blob.size), [BATCH, 17]); assert.deepEqual(requests.map(row => row.meta.offset), [0, BATCH]); assert.ok(requests.every(row => row.xhr.withCredentials)); assert.equal(checkpoint.offset, file.size); assert.equal(result.path, '/uploads/file'); assert.equal(progress.at(-1), 1);
  } finally { Object.assign(globalThis, { XMLHttpRequest: original }); }
});
