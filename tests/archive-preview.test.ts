import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync, strToU8, zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { archiveKind, listArchiveFolder, parseArchive } from '../apps/web/src/archive.ts';

function tarBytes(files: { name: string; body: string }[]) {
  const chunks: Uint8Array[] = [];
  for (const file of files) {
    const data = strToU8(file.body);
    const header = new Uint8Array(512);
    header.set(strToU8(file.name), 0);
    header.set(strToU8('0000644\0'), 100);
    header.set(strToU8(`${data.length.toString(8).padStart(11, '0')}\0`), 124);
    header[156] = 48; // '0'
    chunks.push(header);
    const padded = new Uint8Array(Math.ceil(data.length / 512) * 512);
    padded.set(data);
    chunks.push(padded);
  }
  chunks.push(new Uint8Array(1024));
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}

test('parseArchive lists folders and extracts files safely from zip, tar, tar.gz and gz archives', async () => {
  assert.equal(archiveKind('bundle.zip'), 'zip');
  assert.equal(archiveKind('release.tar.gz'), 'tgz');
  assert.equal(archiveKind('backup.tgz'), 'tgz');
  assert.equal(archiveKind('layer.tar'), 'tar');
  assert.equal(archiveKind('notes.txt.gz'), 'gz');
  assert.equal(archiveKind('model.stl'), undefined);

  const zipped = zipSync({ 'docs/readme.md': strToU8('# Hello'), 'nested/data.json': strToU8('{"ok":true}'), '../evil.txt': strToU8('nope') });
  const zip = parseArchive('bundle.zip', zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength));
  assert.deepEqual(zip.entries.map(entry => entry.path), ['docs/readme.md', 'nested/data.json']);
  assert.deepEqual(listArchiveFolder(zip.entries, []).folders, ['docs', 'nested']);
  const md = zip.extract(zip.entries[0]);
  assert.equal(md.name, 'readme.md');
  assert.equal(md.type, 'text/markdown');
  assert.equal(await md.text(), '# Hello');

  const rawTar = tarBytes([{ name: 'src/index.ts', body: 'export const x = 1;' }]);
  const tgz = gzipSync(rawTar);
  const parsedTgz = parseArchive('pkg.tar.gz', tgz.buffer.slice(tgz.byteOffset, tgz.byteOffset + tgz.byteLength));
  assert.equal(parsedTgz.entries.length, 1);
  assert.equal(await parsedTgz.extract(parsedTgz.entries[0]).text(), 'export const x = 1;');

  const gz = gzipSync(strToU8('compressed log line'));
  const parsedGz = parseArchive('app.log.gz', gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.byteLength));
  const inner = parsedGz.extract(parsedGz.entries[0]);
  assert.equal(inner.name, 'app.log');
  assert.equal(await inner.text(), 'compressed log line');
});
