// npm runs this in apps/coordinator around `npm pack` and `npm publish`: the package ships the web build in dist/web,
// where cli.js finds it. The checkout itself serves apps/web/dist, so the copy is removed again after packing.
import { cpSync, existsSync, rmSync } from 'node:fs';
const web = '../web/dist', target = 'dist/web';
if (process.argv[2] === 'prepack') {
  for (const file of ['dist/cli.js', 'dist/native-host.js', `${web}/index.html`]) if (!existsSync(file)) throw new Error(`Build first: ${file} is missing`);
  rmSync(target, { recursive: true, force: true });
  cpSync(web, target, { recursive: true });
} else rmSync(target, { recursive: true, force: true });
