import { constants, closeSync, fstatSync, lstatSync, openSync, read, readFile, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { release } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { imageIdentity, thumbnail } from './thumbnail.ts';
import { z } from 'zod';
import { privateDir, readPrivate, writePrivate } from '../../protocol/src/local.ts';
import { FILE_CHUNK_BYTES, FILE_UPLOAD_CHUNK_BYTES, FILE_MULTIPART_BYTES, SECRET_TTL_MS, MAX_SCRATCHPAD_CHARS, fileOperation, type FileOperation, type FileResult } from '../../protocol/src/files.ts';
/** The URL-safe form of a read `version`; see `fileToken` in the protocol. */
export function versionToken(version: string) { return createHash('sha256').update(version).digest('hex').slice(0, 32); }
const statVersion = (stat: { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number }) => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
const LISTED_IMAGE = /\.(?:png|jpe?g|gif|webp)$/i;
// Stored uploads are named `${uuid}-${name}` and must fit a 255-byte filesystem name.
const STORED_NAME_BYTES = 255 - 37;
interface Upload { path: string; final: string; name: string; total: number; offset: number; at: number; }
const partialUpload = z.object({ version: z.literal(1), name: z.string().min(1).max(STORED_NAME_BYTES), total: z.number().int().min(0).safe(), at: z.number().int().nonnegative().safe() }).strict();
export const LOCAL_WHOLE_READ_BYTES = 32 * 1024 * 1024;
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000 - CLEANUP_INTERVAL_MS;
const SECRET_INDEX = 'secrets.json';
const SECRET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const MAX_NAMED_SECRETS = 20;
interface NamedSecret { path: string; expiresAt: number; at: number }
const exportPath = z.string().min(1).max(4096).regex(/^[^\x00-\x1f\x7f]*$/);
const exportConfig = z.object({ directories: z.array(exportPath.refine(isAbsolute)) }).strict();
type FolderEntries = NonNullable<FileResult['entries']>;
// Local readers are short-lived. Retain only sorted candidates, never grants or stat approvals.
// A cache miss (including an oversized listing) always supports arbitrary offsets.
const listings = new Map<string, { entries: FolderEntries; offset: number; index: number }>();
let listedCandidates = 0;
// One syscall per child. Windows keeps the JS resolver so drive and case spelling match the roots.
const childRealpath = process.platform === 'win32' ? realpathSync : realpathSync.native;
function folderCandidates(path: string): FolderEntries {
  return readdirSync(path, { withFileTypes: true }).flatMap(entry => {
    if (/[\\\x00-\x1f\x7f]/.test(entry.name) || entry.name.length > 255) return [];
    let target: { isDirectory(): boolean; isFile(): boolean } = entry;
    if (entry.isSymbolicLink()) try { target = statSync(join(path, entry.name)); } catch { return []; }
    return target.isDirectory() || target.isFile() ? [{ name: entry.name, kind: target.isDirectory() ? 'folder' as const : 'file' as const }] : [];
  }).sort((a, b) => a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1);
}
export function referencedUploadPaths(branch: unknown): string[] {
  const references = new Set<string>();
  const entries = Array.isArray(branch) ? branch : [];
  for (const entry of entries) {
    const message = (entry as { type?: string; message?: { role?: string; content?: unknown } })?.message;
    if ((entry as { type?: string })?.type !== 'message' || message?.role !== 'user') continue;
    const blocks = Array.isArray(message.content) ? message.content : [message.content];
    const text = blocks.flatMap(block => typeof block === 'string' ? [block] : block && typeof block === 'object' && 'text' in block && typeof block.text === 'string' ? [block.text] : []).join('\n');
    for (const match of text.matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/g)) {
      try {
        let value = match[1];
        if (/^file:/i.test(value)) { const url = new URL(value); if (url.hostname && url.hostname !== 'localhost') continue; value = url.pathname; }
        else value = value.split('#', 1)[0];
        references.add(decodeURIComponent(value).replace(/^\/([A-Za-z]:[\\/])/, '$1'));
      } catch { /* Invalid links do not retain uploads. */ }
    }
  }
  return [...references];
}
export function nativeFilePath(value: string, cwd: string) {
  value = value.replace(/^\/([A-Za-z]:[\\/])/, '$1');
  if (/^[A-Za-z]:[\\/]/.test(value) && process.platform !== 'win32') {
    if (process.platform !== 'linux' || !/microsoft/i.test(release())) throw new Error('Windows path requires Windows or WSL');
    value = execFileSync('wslpath', ['-u', value], { encoding: 'utf8', timeout: 1000, maxBuffer: 16 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\r?\n$/, '');
    if (!isAbsolute(value)) throw new Error('Invalid Windows path');
  }
  return resolve(cwd, value);
}
export function fileMime(bytes: Buffer, name: string): FileResult['mime'] {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (/^GIF8[79]a/.test(bytes.subarray(0, 6).toString())) return 'image/gif';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (/\.(txt|md|csv|json|log|ya?ml|xml|html?|css|[cm]?js|tsx?|py|sh|rs|go|tex|srt|vtt)$/i.test(name) && !bytes.subarray(0, 4096).includes(0)) return 'text/plain';
  return 'application/octet-stream';
}
export class SessionFiles {
  private uploads = new Map<string, Upload>();
  readonly root: string;
  readonly scratchpadPath: string;
  /** Directory for content-addressed thumbnails; hosts keep theirs in private state. */
  thumbnailCache?: string;
  private readonly privateState: string;
  private readonly grantState: string;
  private readonly exportsFile: string;
  private readonly secretsRoot: string;
  private readonly secretPaths = new Set<string>();
  private cleanupTimer?: ReturnType<typeof setInterval>;
  constructor(stateDir: string, readonly cwd: string, readonly localId: string, private readonly references: () => string[] = () => [], private readonly access: boolean | 'preview' | 'attachments' = false) {
    stateDir = resolve(stateDir); this.privateState = stateDir; this.cwd = realpathSync(cwd);
    if (!this.access) this.thumbnailCache = join(stateDir, 'thumbnails');
    const conversation = createHash('sha256').update(localId).digest('hex');
    this.scratchpadPath = join(stateDir, 'scratchpads', `${conversation}.md`);
    this.grantState = localId.startsWith('agy:') ? join(stateDir, 'session-grants', conversation) : stateDir;
    this.exportsFile = join(stateDir, `file-exports-${conversation}.json`);
    const uploads = join(stateDir, 'uploads'); this.root = join(uploads, conversation);
    const secrets = join(stateDir, 'secrets'); this.secretsRoot = join(secrets, conversation);
    if (this.access === true || this.access === 'preview') return;
    privateDir(stateDir); privateDir(uploads); privateDir(this.root);
    privateDir(dirname(this.scratchpadPath));
    try { writePrivate(this.scratchpadPath, '', true); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    if (this.secrets) { privateDir(secrets); privateDir(this.secretsRoot); this.expireSecrets(); }
    this.expireUploads(new Set(this.references()));
    this.cleanupTimer = setInterval(() => { try { if (this.secrets) this.expireSecrets(); this.expireUploads(new Set(this.references())); } catch { /* Cleanup can retry on the next interval. */ } }, CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref();
  }
  /** Pi and native harness hosts keep private secret files; previews and local reads do not. */
  private get secrets() { return !this.access || this.access === 'attachments'; }
  dispose() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer); this.cleanupTimer = undefined; this.uploads.clear();
    if (!this.secrets) return;
    let named = new Set<string>();
    try { named = new Set([...this.readSecretIndex().values()].map(entry => entry.path)); } catch { /* Remove unnamed secrets even if the index is unreadable. */ }
    for (const path of this.secretPaths) if (!named.has(path)) rmSync(path, { force: true });
    this.secretPaths.clear();
  }
  private secretIndexPath() { return join(this.secretsRoot, SECRET_INDEX); }
  private validSecretPath(path: string) {
    return dirname(path) === this.secretsRoot && /^[a-f0-9-]{36}$/i.test(basename(path));
  }
  private secretFile(path: string) {
    try { const stat = lstatSync(path); return stat.isFile() && stat.nlink === 1; } catch { return false; }
  }
  private readSecretIndex() {
    const entries = new Map<string, NamedSecret>();
    try {
      const raw = readPrivate(this.secretIndexPath()); if (!raw || raw.length > 32_768) return entries;
      const value = JSON.parse(raw) as { version?: unknown; entries?: unknown };
      if (value.version !== 1 || !value.entries || typeof value.entries !== 'object' || Array.isArray(value.entries)) return entries;
      for (const [name, entry] of Object.entries(value.entries as Record<string, unknown>)) {
        const value = entry as { path?: unknown; expiresAt?: unknown; at?: unknown };
        if (!SECRET_NAME.test(name) || typeof value?.path !== 'string' || !Number.isFinite(value.expiresAt) || typeof value.at !== 'number') continue;
        entries.set(name, { path: value.path, expiresAt: value.expiresAt as number, at: value.at });
      }
    } catch { /* A missing or corrupt index behaves like an empty one. */ }
    return entries;
  }
  private writeSecretIndex(entries: Map<string, NamedSecret>) { writePrivate(this.secretIndexPath(), JSON.stringify({ version: 1, entries: Object.fromEntries(entries) })); }
  findSecret(name: string) {
    if (!SECRET_NAME.test(name)) return undefined;
    const entries = this.readSecretIndex(); const entry = entries.get(name); if (!entry) return undefined;
    if (!this.validSecretPath(entry.path) || entry.expiresAt <= Date.now() || !this.secretFile(entry.path)) {
      if (this.validSecretPath(entry.path)) rmSync(entry.path, { force: true });
      entries.delete(name); try { this.writeSecretIndex(entries); } catch { /* The file access already failed. */ }
      return undefined;
    }
    return { path: entry.path, expiresAt: entry.expiresAt };
  }
  rememberSecret(name: string, path: string, expiresAt: number) {
    if (!SECRET_NAME.test(name) || !this.validSecretPath(path) || !Number.isFinite(expiresAt) || expiresAt <= Date.now() || !this.secretFile(path)) throw new Error('Invalid named secret');
    const entries = this.readSecretIndex(); const previous = entries.get(name);
    if (previous && previous.path !== path && this.validSecretPath(previous.path)) rmSync(previous.path, { force: true });
    entries.delete(name); entries.set(name, { path, expiresAt, at: Date.now() });
    while (entries.size > MAX_NAMED_SECRETS) {
      const oldest = [...entries].sort((a, b) => a[1].at - b[1].at)[0];
      entries.delete(oldest[0]); if (this.validSecretPath(oldest[1].path)) rmSync(oldest[1].path, { force: true });
    }
    this.writeSecretIndex(entries);
  }
  private expireSecrets() {
    const now = Date.now(); const entries = this.readSecretIndex(); let changed = false; const named = new Set<string>();
    for (const [name, entry] of [...entries]) {
      if (this.validSecretPath(entry.path) && entry.expiresAt > now && this.secretFile(entry.path)) { named.add(entry.path); continue; }
      if (this.validSecretPath(entry.path)) rmSync(entry.path, { force: true });
      entries.delete(name); changed = true;
    }
    for (const name of readdirSync(this.secretsRoot)) {
      if (name === SECRET_INDEX || !/^[a-f0-9-]{36}$/.test(name)) continue;
      const path = join(this.secretsRoot, name); if (named.has(path)) continue;
      try { if (now - lstatSync(path).mtimeMs >= SECRET_TTL_MS - CLEANUP_INTERVAL_MS) { rmSync(path, { force: true }); this.secretPaths.delete(path); } } catch { /* Cleanup can retry. */ }
    }
    if (changed) try { this.writeSecretIndex(entries); } catch { /* Expiry files are already removed. */ }
  }
  execute(raw: FileOperation, references: string[] = []): FileResult {
    if (this.access === true) return { error: 'denied' };
    if (this.access && !['read', 'versions', 'list_folder', 'grant'].includes(raw.kind) &&
        !(this.access === 'attachments' && (raw.kind === 'upload' || raw.kind === 'upload_cancel' || raw.kind === 'secret'))) return { error: 'denied' };
    try {
      const operation = fileOperation.parse(raw);
      if (operation.kind === 'scratchpad_read') { const text = readPrivate(this.scratchpadPath); return text.length <= MAX_SCRATCHPAD_CHARS ? { text } : { error: 'denied' }; }
      if (operation.kind === 'scratchpad_write') { writePrivate(this.scratchpadPath, operation.text); return { complete: true }; }
      if (operation.kind === 'secret') {
        this.expireSecrets();
        if (readdirSync(this.secretsRoot).filter(name => name !== SECRET_INDEX).length >= 1000) return { error: 'denied' };
        const path = join(this.secretsRoot, randomUUID());
        writePrivate(path, operation.value, true);
        this.secretPaths.add(path);
        return { path, complete: true };
      }
      if (operation.kind === 'secrets') return { error: 'denied' }; // Only a pending multi-secret request accepts these.
      if (operation.kind === 'thumbnail') return { error:'denied' }; // Only the negotiated async file transport handles this.
      if (operation.kind === 'read') return this.read(operation);
      if (operation.kind === 'list_folder') return this.listFolder(operation.path, operation.offset, operation.versions);
      if (operation.kind === 'versions') return this.fileVersions(operation.paths);
      if (operation.kind === 'grant') {
        const target = nativeFilePath(operation.path, this.cwd);
        const path = operation.folder ? nativeFilePath(operation.folder, this.cwd) : dirname(target);
        if (operation.folder) {
          if (target !== path && !target.startsWith(path + sep)) throw new Error('Choose an ancestor of the target.');
          const folder = this.validateExport(path);
          writePrivate(join(this.grantState, 'dashboard-folders', createHash('sha256').update(folder).digest('hex')), folder);
          return { complete: true, path: folder };
        }
        this.exportFolder(path);
        return { complete: true, path: realpathSync(path) };
      }
      const keep = new Set([...this.references(), ...references]);
      if (operation.kind === 'cleanup') for (const path of operation.keep) keep.add(path);
      const cleaned = this.expireUploads(keep, operation.kind === 'cleanup');
      if (operation.kind === 'cleanup') return { complete: true, cleaned };
      if (operation.kind === 'upload_cancel') { this.uploads.delete(operation.id); rmSync(join(this.root, `.${operation.id}.pending`), { force: true }); rmSync(join(this.root, `.${operation.id}.upload.json`), { force: true }); return { complete: true }; }
      if (operation.kind === 'upload') return this.upload(operation);
      return this.localUpload(operation);
    }
    catch { return { error: 'denied' }; }
  }
  private expireUploads(references: Set<string>, force = false) {
    const now = Date.now(); let cleaned = 0;
    for (const name of readdirSync(this.root)) {
      const path = join(this.root, name); const age = now - lstatSync(path).mtimeMs;
      if (name.startsWith('.') && (name.endsWith('.pending') || name.endsWith('.upload.json')) && age > 600_000) rmSync(path, { force: true });
      else if (/^[a-f0-9-]{36}-.+$/i.test(name) && !references.has(path) && (force || age > UPLOAD_TTL_MS)) { rmSync(path, { force: true }); cleaned++; }
    }
    return cleaned;
  }
  private sameChunk(path: string, offset: number, bytes: Buffer, size: number) {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd); if (!stat.isFile() || stat.nlink !== 1 || stat.size !== size) return false;
      const actual = Buffer.alloc(bytes.length); let count = 0;
      while (count < actual.length) { const n = readSync(fd, actual, count, actual.length - count, offset + count); if (!n) return false; count += n; }
      const after = fstatSync(fd); return actual.equals(bytes) && after.size === stat.size && after.mtimeMs === stat.mtimeMs && after.ctimeMs === stat.ctimeMs;
    } finally { closeSync(fd); }
  }
  private upload(operation: Extract<FileOperation, { kind: 'upload' }>): FileResult {
    for (const [id, item] of this.uploads) if (Date.now() - item.at > 600_000) { rmSync(item.path, { force: true }); rmSync(join(this.root, `.${id}.upload.json`), { force: true }); this.uploads.delete(id); }
    const bytes = Buffer.from(operation.data, 'base64');
    if (bytes.length > FILE_UPLOAD_CHUNK_BYTES || bytes.toString('base64') !== operation.data) throw new Error('Invalid chunk');
    return this.uploadBytes(operation, bytes);
  }
  private localUpload(operation: Extract<FileOperation, { kind: 'local_upload' }>): FileResult {
    if (operation.offset + operation.length > operation.total || operation.length > FILE_MULTIPART_BYTES) throw new Error('Invalid local chunk');
    const directory = join(this.privateState, 'incoming'); privateDir(directory); const path = join(directory, operation.stage);
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd); const leaf = lstatSync(path);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size !== operation.length || stat.ino !== leaf.ino || stat.dev !== leaf.dev || stat.mode & 0o077 || typeof process.getuid === 'function' && stat.uid !== process.getuid()) throw new Error('Invalid local staging file');
      const bytes = Buffer.alloc(stat.size); let offset = 0; while (offset < bytes.length) { const n = readSync(fd, bytes, offset, bytes.length - offset, offset); if (!n) throw new Error('Short local chunk'); offset += n; }
      const after = fstatSync(fd); if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs) throw new Error('Local chunk changed');
      return this.uploadBytes(operation, bytes);
    } finally { closeSync(fd); }
  }
  private uploadBytes(operation: Extract<FileOperation, { kind: 'upload' | 'local_upload' }>, bytes: Buffer): FileResult {
    if (operation.offset + bytes.length > operation.total || (!bytes.length && operation.total !== 0)) throw new Error('Invalid chunk');
    const cleaned = operation.name.replace(/[^\p{L}\p{N}_. -]/gu, '_').replace(/^\.+/, '') || 'file';
    let name = ''; for (const char of cleaned) { if (Buffer.byteLength(name + char) > STORED_NAME_BYTES) break; name += char; }
    const final = join(this.root, `${operation.id}-${name}`); const path = join(this.root, `.${operation.id}.pending`); const manifest = join(this.root, `.${operation.id}.upload.json`);
    const end = operation.offset + bytes.length;
    if (lstatSafe(final)) {
      if (!this.sameChunk(final, operation.offset, bytes, operation.total)) throw new Error('Completed upload differs');
      return { ...(end === operation.total ? { path: final } : {}), name, total: operation.total, offset: end, complete: end === operation.total };
    }
    let upload = this.uploads.get(operation.id);
    if (!upload && lstatSafe(manifest)) {
      const raw = readPrivate(manifest); if (raw.length > 1024) throw new Error('Upload metadata too large');
      const saved = partialUpload.parse(JSON.parse(raw)); const stat = lstatSync(path);
      if (saved.name !== name || saved.total !== operation.total || Date.now() - saved.at > 600_000 || !stat.isFile() || stat.nlink !== 1 || stat.size > saved.total) throw new Error('Invalid partial upload');
      upload = { path, final, name, total: saved.total, offset: stat.size, at: saved.at }; this.uploads.set(operation.id, upload);
    }
    if (!upload) {
      if (operation.offset !== 0) throw new Error('Invalid transfer');
      closeSync(openSync(path, 'wx', 0o600));
      upload = { path, final, name, total: operation.total, offset: 0, at: Date.now() }; this.uploads.set(operation.id, upload);
      writePrivate(manifest, JSON.stringify({ version: 1, name, total: upload.total, at: upload.at }));
    }
    if (upload.total !== operation.total || upload.name !== name || operation.offset > upload.offset) throw new Error('Offset or identity');
    // Retry only byte-identical overlap, including a write whose acknowledgement was lost.
    const overlap = Math.min(bytes.length, upload.offset - operation.offset);
    if (overlap && !this.sameChunk(upload.path, operation.offset, bytes.subarray(0, overlap), upload.offset)) throw new Error('Upload retry differs');
    const remaining = bytes.subarray(overlap); const fd = openSync(upload.path, constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd); if (!stat.isFile() || stat.nlink !== 1 || stat.size !== upload.offset) throw new Error('Invalid upload file');
      let written = 0; while (written < remaining.length) written += writeSync(fd, remaining, written, remaining.length - written, upload.offset + written);
      const leaf = lstatSync(upload.path); if (leaf.ino !== stat.ino || leaf.dev !== stat.dev || leaf.nlink !== 1 || leaf.size !== upload.offset + remaining.length) throw new Error('Upload file changed');
    } finally { closeSync(fd); }
    upload.offset += remaining.length; upload.at = Date.now();
    if (upload.offset === upload.total) { renameSync(upload.path, upload.final); rmSync(manifest, { force: true }); this.uploads.delete(operation.id); }
    else writePrivate(manifest, JSON.stringify({ version: 1, name, total: upload.total, at: upload.at }));
    return { ...(end === upload.total ? { path: upload.final } : {}), name: upload.name, total: upload.total, offset: end, complete: end === upload.total };
  }
  listExports(): string[] {
    try {
      const text = readPrivate(this.exportsFile);
      return exportConfig.parse(JSON.parse(text)).directories;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error('Export configuration is invalid.');
    }
  }
  // Folders are stored resolved, so links in the chosen path are followed once at grant time.
  private validateExport(value: string) {
    const path = realpathSync(value);
    if (!statSync(path).isDirectory()) throw new Error('Export folders must be directories.');
    if (this.privateFile(path)) throw new Error('Starchoir state cannot be exported.');
    return path;
  }
  private privateFile(path: string, state = realOrSame(this.privateState), uploads = realOrSame(this.root) + sep) {
    // Partial uploads and their manifests stay private until completion.
    return (path === state || path.startsWith(state + sep)) && !(path.startsWith(uploads) && !basename(path).startsWith('.'));
  }
  exportFolder(value: string, revoke = false): string[] {
    const requested = nativeFilePath(exportPath.parse(value), this.cwd);
    const directories = this.listExports();
    const path = revoke ? realOrSame(requested) : this.validateExport(requested);
    if (!revoke && !directories.includes(path)) directories.push(path);
    const next = revoke ? directories.filter(directory => directory !== path && directory !== requested) : directories;
    writePrivate(this.exportsFile, JSON.stringify(exportConfig.parse({ directories: next })));
    return next;
  }
  private exportRoots(target: string) {
    try {
      const dir = join(this.grantState, 'dashboard-folders');
      const shared: string[] = [];
      if (lstatSafe(dir)?.isDirectory()) for (let path = target; path !== dirname(path); path = dirname(path)) {
        const marker = join(dir, createHash('sha256').update(path).digest('hex'));
        if (lstatSafe(marker)?.isFile() && readPrivate(marker) === path) { shared.push(path); break; }
      }
      return [...this.listExports(), ...shared].flatMap(value => {
        try { const path = realpathSync(resolve(value)); return statSync(path).isDirectory() ? [path] : []; }
        catch { return []; }
      });
    } catch { return []; }
  }
  // With `versions`, image entries carry the token of the stat that admitted them.
  listFolder(value: string, offset: number, versions = false): FileResult {
    try {
      const path = realpathSync(nativeFilePath(value, this.cwd));
      const root = this.exportRoots(path).find(root => path === root || path.startsWith(root + sep));
      if (!root || this.privateFile(path)) throw new Error('Scope');
      const dir = statSync(path, { bigint: true });
      if (!dir.isDirectory()) throw new Error('Invalid folder');
      const key = JSON.stringify([this.privateState, this.localId, root, path, `${dir.dev}:${dir.ino}:${dir.mtimeNs}:${dir.ctimeNs}`]);
      let listing = listings.get(key);
      if (!listing) {
        listing = { entries: folderCandidates(path), offset: 0, index: 0 };
        if (listing.entries.length <= 32768) {
          listings.set(key, listing); listedCandidates += listing.entries.length;
          while (listings.size > 32 || listedCandidates > 32768) {
            const oldest = listings.keys().next().value!; listedCandidates -= listings.get(oldest)!.entries.length; listings.delete(oldest);
          }
        }
      }
      const resume = offset > 0 && listing.offset === offset;
      let seen = resume ? offset : 0;
      const page: FolderEntries = []; const limit = offset === 0 ? 48 : 200; const state = realOrSame(this.privateState), uploads = realOrSame(this.root) + sep;
      for (let index = resume ? listing.index : 0; index < listing.entries.length; index++) {
        const entry = listing.entries[index]; const child = join(path, entry.name); if (child === this.privateState) continue;
        let stat: ReturnType<typeof statSync>;
        try { const real = childRealpath(child); stat = statSync(real); if (!(entry.kind === 'folder' ? stat.isDirectory() : stat.isFile()) || (real.startsWith(root + sep) ? this.privateFile(real, state, uploads) : !this.contained(real))) continue; } catch { continue; }
        if (seen++ < offset) continue;
        if (page.length === limit) { listing.index = index; listing.offset = offset + limit; return { entries: page, more: true }; }
        page.push({ ...entry, modified: Math.round(stat.mtimeMs), ...(versions && entry.kind === 'file' && LISTED_IMAGE.test(entry.name) ? { version: versionToken(statVersion(stat)) } : {}) });
      }
      return { entries: page, more: false };
    } catch { return { error: 'denied' }; }
  }
  // Links are followed; the resolved target must stay inside an approved folder.
  // Tokens for files this session may read; null for anything else.
  fileVersions(values: string[]): FileResult {
    return { versions: values.map(value => {
      try { const stat = statSync(this.allowed(value)); return stat.isFile() ? versionToken(statVersion(stat)) : null; }
      catch { return null; }
    }) };
  }
  private contained(path: string) {
    if (this.privateFile(path)) return undefined;
    const contains = (root: string) => path.startsWith(root + sep);
    return [realOrSame(this.root), this.cwd].find(contains) ?? this.exportRoots(path).find(contains);
  }
  private allowed(value: string) {
    const path = realpathSync(nativeFilePath(value, this.cwd));
    if (!this.contained(path)) throw new Error('Scope');
    return path;
  }
  private read(operation: Extract<FileOperation, { kind: 'read' }>): FileResult {
    const { bytes, ...result } = this.readBytes(operation, operation.length ?? FILE_CHUNK_BYTES);
    return { ...result, data: bytes.toString('base64') };
  }
  openLocalImage(value: string) {
    if (this.access !== true) throw new Error('Invalid local read');
    return this.openImage(value);
  }
  private openImage(value: string) {
    const file = this.openFile(value);
    if (!file.mime.startsWith('image/')) { closeSync(file.fd); throw new Error('Not an image'); }
    return file;
  }
  // The caller owns the descriptor. `current()` repeats the authorization and
  // identity checks so a long stream can stop once the grant or file changes.
  openLocalFile(value: string) {
    if (this.access !== true) throw new Error('Invalid local read');
    return this.openFile(value);
  }
  private openFile(value: string) {
    const path = this.allowed(value); const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd); const leaf = lstatSync(path);
      if (!stat.isFile() || stat.ino !== leaf.ino || stat.dev !== leaf.dev || this.allowed(path) !== path) throw new Error('Invalid file');
      const head = Buffer.alloc(Math.min(stat.size, 4096)); readSync(fd, head, 0, head.length, 0);
      const version = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
      const current = () => {
        try { const after = fstatSync(fd), leaf = lstatSync(path); return after.size === stat.size && after.mtimeMs === stat.mtimeMs && after.ctimeMs === stat.ctimeMs && leaf.ino === stat.ino && leaf.dev === stat.dev && this.allowed(path) === path; }
        catch { return false; }
      };
      return { fd, path, size: stat.size, mime: fileMime(head, path) ?? 'application/octet-stream', head, version, current, name: path.startsWith(this.root + sep) ? basename(path).replace(/^[a-f0-9-]{36}-/, '') : basename(path) };
    } catch (error) { closeSync(fd); throw error; }
  }
  // `source` asks for the source token too, so the caller can tell whether a
  // version-bound URL still names this file.
  async imageThumbnail(value: string, digest?: string, source?: string): Promise<FileResult> {
    let file: ReturnType<SessionFiles['openImage']>;
    try { file = this.openImage(value); } catch { return {error:'denied'}; }
    try {
      const identity = imageIdentity(file.fd);
      const key = JSON.stringify([this.privateState,this.localId,this.cwd,value,identity]);
      const bytes = await thumbnail(file.fd,key,identity,this.thumbnailCache);
      // Rendering is asynchronous. Recheck both the grant and the path identity before replying.
      const current = this.openImage(value);
      try { if (imageIdentity(current.fd) !== identity) return {error:'denied'}; } finally { closeSync(current.fd); }
      const version = createHash('sha256').update(bytes).digest('hex');
      return {version, mime:'image/webp', ...(digest===version ? {} : {data:bytes.toString('base64')}), ...(source === undefined ? {} : {source:versionToken(file.version)})};
    } catch { return {error:'unavailable'}; } finally { closeSync(file.fd); }
  }
  async readWholeLocal(value: string, expectedVersion?: string): Promise<(FileResult & { bytes?: Buffer }) | undefined> {
    try {
      if (this.access !== true) throw new Error('Invalid local read');
      const path = this.allowed(value); const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = fstatSync(fd); const leaf = lstatSync(path);
        if (!stat.isFile() || stat.ino !== leaf.ino || stat.dev !== leaf.dev || this.allowed(path) !== path) throw new Error('Invalid file');
        const version = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
        if (expectedVersion && version !== expectedVersion) return { error: 'unavailable' };
        if (stat.size > LOCAL_WHOLE_READ_BYTES) return undefined;
        const bytes = await new Promise<Buffer>((resolve, reject) => readFile(fd, (error, data) => error ? reject(error) : resolve(data)));
        const after = fstatSync(fd); const current = lstatSync(path);
        if (bytes.length !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs || after.size !== stat.size || current.dev !== stat.dev || current.ino !== stat.ino || this.allowed(path) !== path) throw new Error('File changed');
        return { path, name: path.startsWith(this.root + sep) ? basename(path).replace(/^[a-f0-9-]{36}-/, '') : basename(path), total: stat.size, modified: Math.round(stat.mtimeMs), offset: stat.size, complete: true, bytes, version, mime: fileMime(bytes.subarray(0, 4096), path) };
      } finally { closeSync(fd); }
    } catch { return { error: 'denied' }; }
  }
  async readLocal(operation: Extract<FileOperation, { kind: 'read' }>, length: number): Promise<FileResult & { bytes?: Buffer }> {
    try {
      if (this.access !== true || !Number.isSafeInteger(operation.offset) || operation.offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > 1024 * 1024) throw new Error('Invalid local read');
      const path = this.allowed(operation.path); const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = fstatSync(fd); const leaf = lstatSync(path);
        if (!stat.isFile() || operation.offset > stat.size || stat.ino !== leaf.ino || stat.dev !== leaf.dev || this.allowed(path) !== path) throw new Error('Invalid file');
        const version = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
        if (operation.offset > 0 && !operation.version || operation.version && operation.version !== version) throw new Error('File changed');
        const bytes = Buffer.alloc(Math.min(length, stat.size - operation.offset)); let count = 0;
        while (count < bytes.length) { const n = await new Promise<number>((resolve, reject) => read(fd, bytes, count, bytes.length - count, operation.offset + count, (error, size) => error ? reject(error) : resolve(size))); if (!n) throw new Error('Short read'); count += n; }
        const headSize = Math.min(stat.size, 4096); const reuseHead = operation.offset === 0 && bytes.length >= headSize; const head = reuseHead ? bytes.subarray(0, headSize) : Buffer.alloc(headSize);
        if (head.length && !reuseHead) await new Promise<number>((resolve, reject) => read(fd, head, 0, head.length, 0, (error, size) => error ? reject(error) : resolve(size)));
        const after = fstatSync(fd); if (after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs || after.size !== stat.size || this.allowed(path) !== path) throw new Error('File changed');
        return { path, name: path.startsWith(this.root + sep) ? basename(path).replace(/^[a-f0-9-]{36}-/, '') : basename(path), total: stat.size, modified: Math.round(stat.mtimeMs), offset: operation.offset + count, complete: operation.offset + count === stat.size, bytes, version, mime: fileMime(head, path) };
      } finally { closeSync(fd); }
    } catch { return { error: 'denied' }; }
  }
  private readBytes(operation: Extract<FileOperation, { kind: 'read' }>, length: number): FileResult & { bytes: Buffer } {
    const path = this.allowed(operation.path); const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd); const leaf = lstatSync(path);
      if (!stat.isFile() || operation.offset > stat.size || stat.ino !== leaf.ino || stat.dev !== leaf.dev || this.allowed(path) !== path) throw new Error('Invalid file');
      const version = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
      if ((operation.offset > 0 && !operation.version) || (operation.version && operation.version !== version)) throw new Error('File changed');
      const bytes = Buffer.alloc(Math.min(length, stat.size - operation.offset)); let count = 0;
      while (count < bytes.length) { const n = readSync(fd, bytes, count, bytes.length - count, operation.offset + count); if (!n) throw new Error('Short read'); count += n; }
      const headSize = Math.min(stat.size, 4096);
      const reuseHead = operation.offset === 0 && count >= headSize;
      const head = reuseHead ? bytes.subarray(0, headSize) : Buffer.alloc(headSize);
      if (!reuseHead) readSync(fd, head, 0, head.length, 0);
      const after = fstatSync(fd); if (after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs || after.size !== stat.size) throw new Error('File changed');
      return { path, name: path.startsWith(this.root + sep) ? basename(path).replace(/^[a-f0-9-]{36}-/, '') : basename(path), total: stat.size, modified: Math.round(stat.mtimeMs), offset: operation.offset + count, complete: operation.offset + count === stat.size, bytes, version, mime: fileMime(head, path) };
    } finally { closeSync(fd); }
  }
}
function realOrSame(path: string) { try { return realpathSync(path); } catch { return path; } }
function lstatSafe(path: string) { try { return lstatSync(path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; return undefined; } }
