import { cpSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const pi = resolve(process.argv[2] ?? join(root, 'node_modules/@earendil-works/pi-coding-agent'));
const source = join(root, 'node_modules/brace-expansion');
const target = join(pi, 'node_modules/brace-expansion');
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
if (readJson(join(pi, 'package.json')).name !== '@earendil-works/pi-coding-agent') throw new Error('Unexpected Pi package');
const fixed = readJson(join(source, 'package.json'));
if (fixed.name !== 'brace-expansion' || fixed.version !== '5.0.12') throw new Error('Expected pinned brace-expansion 5.0.12');
const lockPath = join(root, 'package-lock.json');
const lock = readJson(lockPath);
const pinned = lock.packages['node_modules/brace-expansion'];
if (pinned?.version !== fixed.version) throw new Error('Missing patched lock entry');
if (!process.argv[2]) {
  const key = 'node_modules/@earendil-works/pi-coding-agent/node_modules/brace-expansion';
  if (lock.packages[key] && lock.packages[key].version !== fixed.version) {
    for (const field of ['version', 'resolved', 'integrity', 'dependencies', 'engines', 'license']) lock.packages[key][field] = pinned[field];
    writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
  }
}
if (!existsSync(target)) { console.log('Pi has no nested brace-expansion to patch.'); process.exit(0); }
const current = readJson(join(target, 'package.json'));
if (current.name !== fixed.name) throw new Error('Unexpected nested dependency');
const [major, minor, patch] = current.version.split('.').map(Number);
if (major > 5 || major === 5 && (minor > 0 || patch >= 12)) { console.log(`Pi brace-expansion ${current.version} is patched.`); process.exit(0); }
if (major !== 5) throw new Error('Unexpected brace-expansion major version');
// Pi's published shrinkwrap determines its nested install even when the root lock pins a patched release.
const pending = `${target}.patched-${process.pid}`;
const backup = `${target}.backup-${process.pid}`;
try {
  cpSync(source, pending, { recursive: true, errorOnExist: true, force: false });
  renameSync(target, backup);
  try { renameSync(pending, target); } catch (error) { renameSync(backup, target); throw error; }
  rmSync(backup, { recursive: true });
} finally { rmSync(pending, { recursive: true, force: true }); }
const shrinkwrapPath = join(pi, 'npm-shrinkwrap.json');
if (existsSync(shrinkwrapPath)) {
  const shrinkwrap = readJson(shrinkwrapPath);
  if (shrinkwrap.packages?.['node_modules/brace-expansion']) {
    const { dev, devOptional, optional, ...runtimeEntry } = pinned;
    shrinkwrap.packages['node_modules/brace-expansion'] = runtimeEntry;
    writeFileSync(shrinkwrapPath, JSON.stringify(shrinkwrap, null, 2) + '\n');
  }
}
console.log(`Patched Pi brace-expansion to ${fixed.version}.`);
