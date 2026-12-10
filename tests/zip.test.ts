import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { buildZip, zipNames } from '../apps/web/src/zip.ts';

test('a ZIP of stored entries has a valid directory, checksums and unique UTF-8 names', async () => {
  assert.deepEqual(zipNames(['/a/photo.png', '/b/photo.png', '/b/Photo.png', '/c/readme']), ['photo.png', 'photo (2).png', 'Photo (3).png', 'readme']);
  const first = Buffer.from('hello zip'), second = Buffer.from(Array.from({ length: 70_000 }, (_, i) => i % 251));
  const archive = Buffer.from(await (await buildZip([{ name: 'gr\u00fc\u00dfe.txt', blob: new Blob([first]), modified: Date.UTC(2026, 11, 8, 12) }, { name: 'data.bin', blob: new Blob([second]) }])).arrayBuffer());
  const end = archive.length - 22;
  assert.equal(archive.readUInt32LE(end), 0x06054b50); assert.equal(archive.readUInt16LE(end + 10), 2);
  let at = archive.readUInt32LE(end + 16);
  const found: { name: string; data: Buffer; crc: number }[] = [];
  for (let entry = 0; entry < 2; entry++) {
    assert.equal(archive.readUInt32LE(at), 0x02014b50);
    const crc = archive.readUInt32LE(at + 16), size = archive.readUInt32LE(at + 20), nameLength = archive.readUInt16LE(at + 28), local = archive.readUInt32LE(at + 42);
    const name = archive.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    assert.equal(archive.readUInt32LE(local), 0x04034b50); assert.equal(archive.readUInt16LE(local + 6) & 0x0800, 0x0800);
    const data = archive.subarray(local + 30 + archive.readUInt16LE(local + 26), local + 30 + archive.readUInt16LE(local + 26) + size);
    found.push({ name, data, crc }); at += 46 + nameLength;
  }
  assert.deepEqual(found.map(file => file.name), ['gr\u00fc\u00dfe.txt', 'data.bin']);
  assert.deepEqual([found[0].data, found[1].data], [first, second]);
  assert.deepEqual(found.map(file => file.crc), [crc32(first), crc32(second)]);
});
