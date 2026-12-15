// Build a standalone, offline catalog from the actual application components.
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
const output = process.argv[2];
if (!output) throw new Error('Usage: node scripts/design-system.mjs <output.html>');
const { outputFiles } = await build({ entryPoints: ['scripts/design-system.tsx'], bundle: true, minify: true,
  define: { 'process.env.NODE_ENV': '"production"' }, write: false, format: 'iife', legalComments: 'inline' });
const root = 'apps/web/src/';
const font = (await readFile(root + 'fonts/funnel-display.woff2')).toString('base64');
const license = await readFile(root + 'fonts/OFL.txt', 'utf8');
const css = await Promise.all(['tokens', 'style', 'command-controls', 'design-system', 'agent-mail'].map(name => readFile(`${root}${name}.css`, 'utf8')));
await writeFile(output, `<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:"><title>Starchoir design system</title><style>${css.join('\n').replace('./fonts/funnel-display.woff2', 'data:font/woff2;base64,' + font)}</style></head><body><div id="catalog"></div><script>${outputFiles[0].text.replaceAll('</script', '<\\/script')}</script><!-- ${license} --></body></html>`);
