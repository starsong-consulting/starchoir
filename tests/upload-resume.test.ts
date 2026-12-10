import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, chmodSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionFiles } from '../packages/pi-extension/src/files.ts';
const chunk = (id: string, offset: number, text: string) => ({ kind: 'upload' as const, id, name: 'image.png', total: 8, offset, data: Buffer.from(text).toString('base64') });
function fixture() { const dir = mkdtempSync(join(tmpdir(), 'pi-upload-resume-')); const cwd = join(dir, 'work'); mkdirSync(cwd); const state = join(dir, 'state'); const files = new SessionFiles(state, cwd, 'conversation'); return { dir, cwd, state, files }; }

test('upload retries validate identical bytes, resume overlap, survive reload and recover a lost final acknowledgement', () => {
  const f = fixture(); let resumed: SessionFiles | undefined;
  try {
    const id = randomUUID(); const first = f.files.execute(chunk(id, 0, 'abcd')); assert.equal(first.offset, 4); assert.equal(first.complete, false);
    assert.deepEqual(f.files.execute(chunk(id, 0, 'abcd')), first); assert.equal(f.files.execute(chunk(id, 0, 'Xbcd')).error, 'denied'); assert.equal(f.files.execute(chunk(id, 7, 'h')).error, 'denied');
    assert.equal(f.files.execute(chunk(id, 2, 'cdef')).offset, 6); f.files.dispose(); resumed = new SessionFiles(f.state, f.cwd, 'conversation');
    const done = resumed.execute(chunk(id, 6, 'gh')); assert.equal(done.complete, true); assert.equal(readFileSync(done.path!, 'utf8'), 'abcdefgh'); assert.deepEqual(resumed.execute(chunk(id, 6, 'gh')), done);
    assert.equal(resumed.execute(chunk(id, 0, 'abcd')).complete, false); assert.equal(resumed.execute(chunk(id, 6, 'XX')).error, 'denied'); assert.equal(readdirSync(resumed.root).filter(name => !name.startsWith('.')).length, 1);
    resumed.execute({ kind: 'upload_cancel', id }); assert.equal(existsSync(done.path!), true);
  } finally { resumed?.dispose(); f.files.dispose(); rmSync(f.dir, { recursive: true, force: true }); }
});
test('cancel releases partial capacity without deleting completed files or accepting another conversation checkpoint', () => {
  const f = fixture(); const other = new SessionFiles(f.state, f.cwd, 'other');
  try {
    const id = randomUUID(); f.files.execute(chunk(id, 0, 'abcd')); assert.equal(other.execute(chunk(id, 4, 'efgh')).error, 'denied');
    assert.equal(f.files.execute({ kind: 'upload_cancel', id }).complete, true); assert.equal(existsSync(join(f.files.root, `.${id}.pending`)), false); assert.equal(existsSync(join(f.files.root, `.${id}.upload.json`)), false);
    assert.equal(f.files.execute(chunk(id, 4, 'efgh')).error, 'denied'); assert.equal(f.files.execute(chunk(id, 0, 'abcdefgh')).complete, true);
  } finally { other.dispose(); f.files.dispose(); rmSync(f.dir, { recursive: true, force: true }); }
});
test('resumed uploads reject public manifests, swapped links and mismatched metadata', () => {
  const f = fixture(); let resumed: SessionFiles | undefined;
  try {
    const id = randomUUID(); f.files.execute(chunk(id, 0, 'abcd')); f.files.dispose(); const manifest = join(f.files.root, `.${id}.upload.json`); const pending = join(f.files.root, `.${id}.pending`);
    chmodSync(manifest, 0o644); resumed = new SessionFiles(f.state, f.cwd, 'conversation'); assert.equal(resumed.execute(chunk(id, 4, 'efgh')).error, 'denied'); chmodSync(manifest, 0o600);
    const metadata = readFileSync(manifest, 'utf8'); writeFileSync(manifest, metadata.replace('image.png', 'other.png')); assert.equal(resumed.execute(chunk(id, 4, 'efgh')).error, 'denied'); writeFileSync(manifest, metadata);
    const outside = join(f.dir, 'outside'); writeFileSync(outside, 'abcd'); rmSync(pending); symlinkSync(outside, pending); assert.equal(resumed.execute(chunk(id, 4, 'efgh')).error, 'denied'); assert.equal(readFileSync(outside, 'utf8'), 'abcd');
  } finally { resumed?.dispose(); f.files.dispose(); rmSync(f.dir, { recursive: true, force: true }); }
});
