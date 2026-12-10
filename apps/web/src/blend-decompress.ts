import { Decompress } from 'fzstd';

const LIMIT = 64 * 1024 * 1024;
function validateZstd(data: Uint8Array) {
  if (data.length < 6) throw new Error('Invalid compressed Blender file.');
  const flags = data[4]; const single = (flags & 32) !== 0;
  if (flags & 8) throw new Error('Invalid Zstandard frame.');
  const dictBytes = [0, 1, 2, 4][flags & 3]; const sizeFlag = flags >> 6;
  const sizeBytes = sizeFlag ? 1 << sizeFlag : single ? 1 : 0;
  let offset = single ? 5 : 6;
  if (!single) { const descriptor = data[5]; const window = 2 ** (10 + (descriptor >> 3)) * (1 + (descriptor & 7) / 8); if (window > LIMIT) throw new Error('Compressed Blender file is too large.'); }
  offset += dictBytes;
  if (offset + sizeBytes > data.length) throw new Error('Invalid Zstandard frame.');
  let size = 0n; for (let i = 0; i < sizeBytes; i++) size |= BigInt(data[offset + i]) << BigInt(i * 8);
  if (sizeFlag === 1) size += 256n;
  if (size > BigInt(LIMIT)) throw new Error('Compressed Blender file is too large.');
  offset += sizeBytes;
  for (;;) {
    if (offset + 3 > data.length) throw new Error('Invalid Zstandard block.');
    const header = data[offset] | data[offset + 1] << 8 | data[offset + 2] << 16; offset += 3;
    const type = (header >> 1) & 3; const length = header >>> 3;
    if (type === 3) throw new Error('Invalid Zstandard block.');
    offset += type === 1 ? 1 : length;
    if (offset > data.length) throw new Error('Invalid Zstandard block.');
    if (header & 1) break;
  }
  if (flags & 4) offset += 4;
  if (offset !== data.length) throw new Error('Multiple or invalid Zstandard frames are not supported.');
}
export async function decompressBlend(data: Uint8Array): Promise<Uint8Array> {
  let chunks: Uint8Array[] = []; let total = 0;
  const add = (chunk: Uint8Array) => { total += chunk.length; if (total > LIMIT) throw new Error('Compressed Blender file is too large.'); chunks.push(chunk); };
  if (data[0] === 0x28 && data[1] === 0xb5 && data[2] === 0x2f && data[3] === 0xfd) {
    validateZstd(data); const decoder = new Decompress(add); decoder.push(data, true);
  } else if (data[0] === 0x1f && data[1] === 0x8b) {
    const reader = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    try { for (;;) { const next = await reader.read(); if (next.done) break; add(next.value); } } finally { await reader.cancel().catch(() => {}); }
  } else return data;
  const result = new Uint8Array(total); let offset = 0; for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  chunks = []; return result;
}
