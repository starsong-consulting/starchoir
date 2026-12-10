import { sha256 } from '@noble/hashes/sha256';

export async function fileHash(file: File, signal?: AbortSignal) {
  const hash = sha256.create();
  for (let offset = 0; offset < file.size; offset += 2 * 1024 * 1024) {
    signal?.throwIfAborted(); hash.update(new Uint8Array(await file.slice(offset, offset + 2 * 1024 * 1024).arrayBuffer()));
  }
  signal?.throwIfAborted();
  return [...hash.digest()].map(value => value.toString(16).padStart(2, '0')).join('');
}
