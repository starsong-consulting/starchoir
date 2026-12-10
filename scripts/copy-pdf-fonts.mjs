import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const destination = 'apps/web/dist/assets';
await mkdir(destination, { recursive: true });
for (const name of await readdir(join(root, 'standard_fonts'))) {
  if (/\.(?:pfb|ttf)$/.test(name) || /^LICENSE_(?:FOXIT|LIBERATION)$/.test(name)) await copyFile(join(root, 'standard_fonts', name), join(destination, name));
}
