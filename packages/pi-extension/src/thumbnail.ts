import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { fstatSync, read } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
const cache = new Map<string, Buffer>();
let bytes = 0;
export function imageIdentity(fd: number) { const s = fstatSync(fd,{bigint:true}); return `${s.dev}:${s.ino}:${s.size}:${s.ctimeNs}:${s.mtimeNs}`; }
const resize = `import sys, warnings
from PIL import Image, ImageOps, JpegImagePlugin, WebPImagePlugin
warnings.simplefilter('error', Image.DecompressionBombWarning)
Image.MAX_IMAGE_PIXELS=24000000
with Image.open(sys.stdin.buffer, formats=['PNG','JPEG','GIF','WEBP']) as im:
 im.draft('RGB',(240,240))
 im.thumbnail((240,240))
 im=ImageOps.exif_transpose(im).convert('RGBA')
 im.save(sys.stdout.buffer,'WEBP',quality=75,method=2)`;
let active = 0; const waiting: (() => void)[] = [];
const workers = Math.max(2, Math.floor(availableParallelism() / 2));
const DISK_ENTRIES = 20000; let diskWrites = 0;
export function cachedThumbnail(key: string) { return cache.get(key); }
// Positional reads leave the descriptor offset at zero for the resizer's stdin.
async function contentHash(fd: number) {
  const hash = createHash('sha256'), chunk = Buffer.allocUnsafe(1024 * 1024);
  for (let offset = 0;;) {
    const n = await new Promise<number>((resolve, reject) => read(fd, chunk, 0, chunk.length, offset, (error, count) => error ? reject(error) : resolve(count)));
    if (!n) return hash.digest('hex'); hash.update(chunk.subarray(0, n)); offset += n;
  }
}
async function prune(dir: string) {
  const names = (await readdir(dir)).filter(name => name.endsWith('.webp'));
  if (names.length <= DISK_ENTRIES) return;
  const aged = await Promise.all(names.map(async name => ({ name, at: (await stat(join(dir, name)).catch(() => undefined))?.mtimeMs ?? 0 })));
  aged.sort((a, b) => a.at - b.at);
  await Promise.all(aged.slice(0, names.length - DISK_ENTRIES).map(entry => rm(join(dir, entry.name), { force: true })));
}
function remember(tag: string, data: Buffer) {
  if (!cache.has(tag)) { cache.set(tag,data); bytes += data.length; }
  while (bytes > 16*1024*1024 || cache.size > 1024) { const key = cache.keys().next().value!; bytes -= cache.get(key)!.length; cache.delete(key); }
}
// With `cacheDir`, thumbnails are stored by the source's SHA-256, so a restart or a
// renamed copy never runs the resizer again for the same pixels.
export async function thumbnail(fd: number, tag: string, expectedIdentity?: string, cacheDir?: string): Promise<Buffer> {
  if (cache.has(tag)) return cache.get(tag)!;
  const stored = cacheDir ? join(cacheDir, `${await contentHash(fd)}-240-v1.webp`) : undefined;
  if (stored) {
    const data = await readFile(stored).catch(() => undefined);
    if (data?.length && (!expectedIdentity || imageIdentity(fd) === expectedIdentity)) { remember(tag, data); return data; }
  }
  if (waiting.length >= 64) throw new Error('Thumbnail queue full');
  if (active >= workers) await new Promise<void>(r => waiting.push(r)); else active++;
  try {
    if (cache.has(tag)) return cache.get(tag)!;
    const data = await new Promise<Buffer>((resolve,reject) => {
      const child = spawn('python3',['-I','-c',resize],{stdio:[fd,'pipe','ignore'],timeout:10000,killSignal:'SIGKILL'}); const parts: Buffer[] = [];
      child.stdout!.on('data', chunk => parts.push(chunk)); child.once('error',reject); child.once('close',code => code === 0 ? resolve(Buffer.concat(parts)) : reject(new Error('Thumbnail unavailable')));
    });
    if (expectedIdentity && imageIdentity(fd) !== expectedIdentity) throw new Error('File changed');
    remember(tag, data);
    if (stored && cacheDir) {
      try {
        await mkdir(cacheDir, { recursive: true, mode: 0o700 });
        const partial = join(cacheDir, `.${randomUUID()}`); await writeFile(partial, data, { mode: 0o600 }); await rename(partial, stored);
        if (++diskWrites % 256 === 0) await prune(cacheDir);
      } catch { /* The in-memory copy still serves this request. */ }
    }
    return data;
  } finally { const next = waiting.shift(); if (next) next(); else active--; }
}
