import { build } from 'esbuild';
import { chmod, copyFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { bundleToolkit as toolkit } from './bundle-toolkit.mjs';
const require = createRequire(import.meta.url);
await build({ entryPoints: ['apps/coordinator/src/cli.ts'], outfile: 'apps/coordinator/dist/cli.js', bundle: true, platform: 'node', target: 'node24', format: 'esm', packages: 'external', alias: { busboy: require.resolve('busboy'), streamsearch: require.resolve('streamsearch') }, plugins: [toolkit], banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" } });
// Protocol is bundled by relative imports; no unpublished workspace dependency in the tarball.
await build({ entryPoints: ['packages/pi-extension/src/index.ts', 'packages/pi-extension/src/enroll.ts', 'packages/pi-extension/src/voice.ts', 'packages/pi-extension/src/launcher.ts', 'packages/pi-extension/src/gateway-client.ts'], outdir: 'packages/pi-extension/dist', bundle: true, platform: 'node', target: 'node24', format: 'esm', packages: 'external', plugins: [toolkit] });
// The native host runs as its own Node process on launch hosts, outside Pi: only the package's own dependencies (ws, zod) may stay external.
await build({ entryPoints: ['packages/harness-host/main.ts'], outfile: 'packages/pi-extension/dist/native-host.js', bundle: true, platform: 'node', target: 'node24', format: 'esm', external: ['ws', 'zod', 'zod/*', 'bufferutil', 'utf-8-validate'], plugins: [toolkit] });
await copyFile('packages/pi-extension/dist/native-host.js', 'apps/coordinator/dist/native-host.js');
await chmod('apps/coordinator/dist/cli.js', 0o755);
// Pi's TypeScript loader bypasses Node's persistent ESM import cache on reload.
await copyFile('packages/pi-extension/dist/index.js', 'packages/pi-extension/dist/index.ts');
await chmod('packages/pi-extension/dist/enroll.js', 0o755);
await chmod('packages/pi-extension/dist/launcher.js', 0o755);
await chmod('packages/pi-extension/dist/voice.js', 0o755);
await build({ entryPoints: ['packages/coordinator-link/src/index.ts'], outfile: 'packages/coordinator-link/dist/index.js', bundle: true, platform: 'node', target: 'node24', format: 'esm', packages: 'external' });
await chmod('packages/coordinator-link/dist/index.js', 0o755);
await build({ entryPoints: ['packages/mail-broker/src/daemon.ts', 'packages/mail-broker/src/enroll-mail.ts'], outdir: 'packages/mail-broker/dist', bundle: true, platform: 'node', target: 'node24', format: 'esm', external: ['bufferutil', 'utf-8-validate'], banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" } });
await build({ entryPoints: ['packages/openclaw-extension/src/index.ts', 'packages/openclaw-extension/src/enroll-claw.ts', 'packages/openclaw-extension/src/doctor-contract-api.ts'], outdir: 'packages/openclaw-extension/dist', bundle: true, platform: 'node', target: 'node24', format: 'esm', packages: 'external', plugins: [toolkit] });
