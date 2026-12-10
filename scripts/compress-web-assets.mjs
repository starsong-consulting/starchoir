import { readdir, readFile, writeFile } from 'node:fs/promises';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { join } from 'node:path';
const compress = promisify(gzip); const brotli = promisify(brotliCompress);
const dir = 'apps/web/dist/assets';
for (const name of await readdir(dir)) {
  if (!/-[A-Za-z0-9_-]{8,}\.(?:js|mjs|css|svg|wasm)$/.test(name)) continue;
  const source = await readFile(join(dir, name)); if (source.length < 1024) continue;
  const output = await compress(source, { level: 9 });
  if (output.length < source.length * 0.9) await writeFile(join(dir, `${name}.gz`), output);
  const br = await brotli(source, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } });
  if (br.length < source.length * 0.9) await writeFile(join(dir, `${name}.br`), br);
}
