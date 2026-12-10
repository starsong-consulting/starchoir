import { existsSync, lstatSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync, fsyncSync, renameSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(32).toString('hex');
export function scopedPeerId(owner: string, id: string) { const value = hash(owner + '/' + id); return `${value.slice(0, 8)}-${value.slice(8, 12)}-4${value.slice(13, 16)}-8${value.slice(17, 20)}-${value.slice(20, 32)}`; }
/** An existing directory from before a rename stays in use until it is moved. Legacy paths are listed newest first. */
export function stateDirectory(current: string, ...legacy: string[]) { return existsSync(current) ? current : legacy.find(path => existsSync(path)) ?? current; }
/** Moves a pre-rename state directory to its new path and leaves a symlink for older tools. Only for a directory one stopped process owns. */
export function migrateStateDirectory(current: string, legacy: string) {
  if (existsSync(current) || !existsSync(legacy) || lstatSync(legacy).isSymbolicLink()) return current;
  renameSync(legacy, current); symlinkSync(current, legacy);
  return current;
}
export const agentStateDir = () => process.env.STARCHOIR_AGENT_DIR ?? stateDirectory(join(homedir(), '.local', 'state', 'starchoir-agent'), join(homedir(), '.local', 'state', 'conning-agent'), join(homedir(), '.pi', 'remote-coordinator'));
export function privateDir(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || (stat.mode & 0o077) || (process.getuid && stat.uid !== process.getuid())) throw new Error('State directory must be owned by current user with mode 0700');
}
export function privateFile(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || (stat.mode & 0o077) || (process.getuid && stat.uid !== process.getuid())) throw new Error('State file must be owned by current user with mode 0600');
}
export function readPrivate(path: string) { privateFile(path); return readFileSync(path, 'utf8'); }
export function writePrivate(path: string, content: string, exclusive = false) {
  privateDir(dirname(path));
  if (exclusive) {
    const fd = openSync(path, 'wx', 0o600);
    try { writeFileSync(fd, content); fsyncSync(fd); } finally { closeSync(fd); }
  } else {
    const tmp = `${path}.${secret()}.tmp`;
    writePrivate(tmp, content, true);
    renameSync(tmp, path);
  }
  const dir = openSync(dirname(path), 'r');
  try { fsyncSync(dir); } finally { closeSync(dir); }
}
export function secureUrl(value: string) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Use a bare coordinator origin');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))) throw new Error('HTTPS required except on loopback');
  return url;
}
