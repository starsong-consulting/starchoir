import { imageIdentity } from '../../../packages/pi-extension/src/thumbnail.ts';
import { read } from 'node:fs';
import { createHash } from 'node:crypto';
const hashes = new Map<string,string>();
export async function localImageDigest(fd: number, size: number, scope: string) {
  const version = imageIdentity(fd); const key = JSON.stringify([scope, version]);
  const known = hashes.get(key); if (known) return { digest: known };
  // A cold modest original can be sent from the same bytes used for its content hash.
  const original = size <= 4 * 1024 * 1024 ? Buffer.allocUnsafe(size) : undefined;
  const hash = createHash('sha256'), chunk = original ?? Buffer.allocUnsafe(128 * 1024);
  for (let offset = 0; offset < size;) {
    const n = await new Promise<number>((resolve,reject) => read(fd,chunk,original ? offset : 0,Math.min(chunk.length,size-offset),offset,(err,count) => err ? reject(err) : resolve(count)));
    if (!n) throw new Error('File changed'); hash.update(original ? chunk.subarray(offset,offset+n) : chunk.subarray(0,n)); offset += n;
  }
  if (imageIdentity(fd) !== version) throw new Error('File changed');
  const digest = hash.digest('hex'); hashes.set(key,digest); if (hashes.size > 4096) hashes.delete(hashes.keys().next().value!); return { digest, original };
}
