import { constants } from 'node:fs';
import { open, type FileHandle, mkdir, readdir, lstat, realpath, readFile, writeFile, rm } from 'node:fs/promises';
import { join, dirname, resolve, relative, parse } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { z } from 'zod';
import { SessionManager, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { migrationPath, MIGRATION_CHUNK, type MigrationOperation, type MigrationResult } from '../../protocol/src/migration.ts';
import { expandDirectory, launchPi } from '../../protocol/src/launch.ts';
import { canResumeSessions } from './resume.ts';

const EXCLUDED = new Set(['node_modules', '.venv', '__pycache__', '.cache']);
const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
// Streams size bytes from input at offset, optionally appending them to out, and returns their digest.
async function copyRange(input: FileHandle, offset: number, size: number, out?: FileHandle) {
  const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(Math.min(size, 1024 * 1024) || 1);
  for (let done = 0; done < size;) {
    const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, size - done), offset + done);
    if (!bytesRead) throw new Error('Incomplete read');
    const chunk = buffer.subarray(0, bytesRead); hash.update(chunk); done += bytesRead;
    if (out) for (let written = 0; written < chunk.length;) written += (await out.write(chunk, written, chunk.length - written)).bytesWritten;
  }
  return hash.digest('hex');
}
async function snapshotFile(path: string, expected: { size: number; mtimeMs: number }, out?: FileHandle) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size !== expected.size || before.mtimeMs !== expected.mtimeMs) throw new Error('Workspace changed');
    const sha256 = await copyRange(file, 0, before.size, out);
    const after = await file.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('Workspace changed');
    return sha256;
  } finally { await file.close(); }
}
const fileEntry = z.object({ path: migrationPath, size: z.number().int().min(0).safe(), executable: z.boolean(), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const manifestSchema = z.object({ version: z.literal(1), localId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/), files: z.array(fileEntry), session: fileEntry.omit({ path: true }) }).strict();
type Manifest = z.infer<typeof manifestSchema>;
interface Export { file: string; size: number; sessionHash: string; context: ExtensionContext; files: { path: string; size: number; mtimeMs: number; sha256: string }[]; paths: string[]; created: number; preview: MigrationResult; }
interface Import { file: string; cwd: string; size: number; offset: number; }
export class SessionMigration {
  private exports = new Map<string, Export>();
  private imports = new Map<string, Import>();
  private active = false;
  private disposed = false;
  constructor(private dir: string, private context: () => ExtensionContext | undefined, private options: { tmuxExecutable?: string; piExecutable?: string; sessionDir?: string; stateDir?: string } = {}) {}
  private snapshot(ctx: ExtensionContext) {
    if (!ctx.sessionManager.getSessionFile()) throw new Error('No persisted session');
    const header = ctx.sessionManager.getHeader();
    if (!header) throw new Error('No session header');
    const entries = ctx.sessionManager.getEntries();
    return { header, entries, leaf: ctx.sessionManager.getLeafId() };
  }
  async execute(operation: MigrationOperation): Promise<MigrationResult> {
    if (this.disposed || !canResumeSessions()) return { error: 'denied' };
    if (this.active) return { error: 'busy' };
    this.active = true;
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      if (operation.kind === 'prepare' || operation.kind === 'begin') {
        for (const [id, source] of this.exports) if (Date.now() - source.created > 10 * 60_000) { await rm(source.file, { force: true }); this.exports.delete(id); }
        for (const name of await readdir(this.dir)) if (/^[a-f0-9-]{36}\.(?:export|payload|import|receipt\.json)$/.test(name)) {
          const file = join(this.dir, name); const ttl = name.endsWith('.receipt.json') ? 90 * 86400_000 : 3600_000;
          if (Date.now() - (await lstat(file)).mtimeMs > ttl) await rm(file, { force: true });
        }
        if ((await readdir(this.dir)).length >= 10_000) return { error: 'limited' };
      }
      const receipt = join(this.dir, `${operation.transfer}.receipt.json`);
      if (operation.kind === 'commit') {
        try { return JSON.parse(await readFile(receipt, 'utf8')) as MigrationResult; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return { error: 'uncertain' }; }
      }
      if (operation.kind === 'prepare') return await this.prepare(operation.transfer, operation.paths);
      if (operation.kind === 'check') {
        const source = this.exports.get(operation.transfer); const ctx = this.context();
        if (!source || !ctx || ctx.sessionManager !== source.context.sessionManager || ctx.cwd !== source.context.cwd) return { error: 'denied' };
        if (!ctx.isIdle() || ctx.hasPendingMessages()) return { error: 'busy' };
        if (digest(JSON.stringify(this.snapshot(ctx))) !== source.sessionHash) return { error: 'changed' };
        for (const file of source.files) {
          const info = await lstat(file.path);
          if (!info.isFile() || info.size !== file.size || info.mtimeMs !== file.mtimeMs) return { error: 'changed' };
          if (await snapshotFile(file.path, file) !== file.sha256) return { error: 'changed' };
        }
        return {};
      }
      if (operation.kind === 'read') {
        const source = this.exports.get(operation.transfer);
        if (!source || operation.offset > source.size) return { error: 'denied' };
        const file = await open(source.file, 'r');
        try {
          const data = Buffer.alloc(Math.min(MIGRATION_CHUNK, source.size - operation.offset));
          const { bytesRead } = await file.read(data, 0, data.length, operation.offset);
          return { offset: operation.offset, data: data.subarray(0, bytesRead).toString('base64') };
        } finally { await file.close(); }
      }
      if (operation.kind === 'begin') {
        const previous = this.imports.get(operation.transfer);
        const cwd = expandDirectory(operation.cwd);
        if (previous) return previous.cwd === cwd && previous.size === operation.size ? { offset: previous.offset } : { error: 'denied' };
        if (this.imports.size >= 2 || this.exports.has(operation.transfer)) return { error: 'limited' };
        const parent = await realpath(dirname(cwd)); const target = join(parent, parse(cwd).base);
        if (target === parent || target === homedir() || target === parse(target).root) return { error: 'denied' };
        // The target reservation is exclusive; an interrupted transfer never overwrites a workspace.
        await mkdir(target, { mode: 0o700 });
        const file = join(this.dir, `${operation.transfer}.import`);
        await writeFile(file, '', { mode: 0o600, flag: 'wx' });
        this.imports.set(operation.transfer, { file, cwd: target, size: operation.size, offset: 0 });
        return { offset: 0 };
      }
      if (operation.kind === 'write') {
        const target = this.imports.get(operation.transfer);
        const data = Buffer.from(operation.data, 'base64');
        if (!target || operation.offset !== target.offset || !data.length || data.length > MIGRATION_CHUNK || target.offset + data.length > target.size) return { error: 'invalid' };
        const file = await open(target.file, 'r+');
        try { let written = 0;
          while (written < data.length) { const result = await file.write(data, written, data.length - written, target.offset + written); if (!result.bytesWritten) throw new Error('Incomplete write'); written += result.bytesWritten; }
          target.offset += data.length; return { offset: target.offset }; }
        finally { await file.close(); }
      }
      if (operation.kind === 'commit') {
        const target = this.imports.get(operation.transfer);
        if (!target || target.offset !== target.size) return { error: 'invalid' };
        // Durable intent precedes import/launch. Repeated commits never create another process.
        await writeFile(receipt, JSON.stringify({ status: 'uncertain' }), { mode: 0o600, flag: 'wx' });
        const sessionFile = await this.unpack(target);
        const tmuxSession = `starchoir-migrate-${operation.transfer}`;
        await launchPi(target.cwd, tmuxSession, { ...this.options, sessionFile, launchId: operation.transfer, tmuxExecutable: this.options.tmuxExecutable ?? process.env.STARCHOIR_TMUX_EXECUTABLE, piExecutable: this.options.piExecutable ?? process.env.STARCHOIR_PI_EXECUTABLE });
        const result: MigrationResult = { status: 'launched', tmuxSession };
        await writeFile(receipt, JSON.stringify(result), { mode: 0o600 });
        this.imports.delete(operation.transfer); await rm(target.file, { force: true });
        return result;
      }
      if (operation.kind === 'release') {
        const source = this.exports.get(operation.transfer); const target = this.imports.get(operation.transfer);
        if (source) await rm(source.file, { force: true });
        if (target) await rm(target.file, { force: true });
        this.exports.delete(operation.transfer); this.imports.delete(operation.transfer);
        return {};
      }
      return { error: 'invalid' };
    } catch (error) {
      return { error: (error as NodeJS.ErrnoException).code === 'EEXIST' ? 'exists' : operation.kind === 'commit' ? 'uncertain' : 'invalid' };
    } finally { this.active = false; }
  }
  private async prepare(id: string, paths: string[]): Promise<MigrationResult> {
    const previous = this.exports.get(id); if (previous) return JSON.stringify(previous.paths) === JSON.stringify(paths) ? previous.preview : { error: 'denied' };
    if (this.exports.size >= 2 || this.imports.has(id)) return { error: 'limited' };
    const ctx = this.context();
    if (!ctx || !ctx.isIdle() || ctx.hasPendingMessages()) return { error: 'busy' };
    const snapshot = this.snapshot(ctx); const sessionHash = digest(JSON.stringify(snapshot));
    const root = await realpath(ctx.cwd);
    if (paths.length && (root === parse(root).root || root === homedir())) return { error: 'denied' };
    const selected: { path: string; size: number; mtimeMs: number }[] = [];
    const skipped: string[] = [];
    const visited = new Set<string>();
    const protectedRoots = [this.options.stateDir ?? this.dir, process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent'), join(homedir(), '.ssh')].map(path => resolve(path));
    const walk = async (path: string) => {
      const name = relative(root, path).split('\\').join('/');
      if (visited.has(name)) return; visited.add(name);
      if (protectedRoots.some(root => path === root || path.startsWith(root + '/'))) { if (skipped.length < 80) skipped.push(name || '.'); return; }
      if (name && EXCLUDED.has(parse(path).base)) { if (skipped.length < 80) skipped.push(name); return; }
      const info = await lstat(path);
      if (info.isSymbolicLink() || !info.isDirectory() && !info.isFile()) { if (skipped.length < 80) skipped.push(name); return; }
      if (info.isDirectory()) { for (const child of (await readdir(path)).sort()) await walk(join(path, child)); return; }
      migrationPath.parse(name);
      if (parse(path).base === '.git' && (await readFile(path, 'utf8')).startsWith('gitdir:')) { if (skipped.length < 80) skipped.push(name); return; }
      selected.push({ path, size: info.size, mtimeMs: info.mtimeMs });
    };
    for (const path of paths) {
      migrationPath.parse(path);
      const absolute = resolve(root, path); const actual = await realpath(absolute);
      if (actual !== root && !actual.startsWith(root + '/')) return { error: 'denied' };
      // Check every ancestor, not just the selected endpoint.
      let parent = absolute;
      while (parent !== root) { if ((await lstat(parent)).isSymbolicLink()) return { error: 'denied' }; parent = dirname(parent); }
      await walk(absolute);
    }
    const file = join(this.dir, `${id}.export`); const payload = join(this.dir, `${id}.payload`);
    const handle = await open(payload, 'wx', 0o600);
    try {
      const files: Manifest['files'] = [];
      for (const item of selected) {
        const sha256 = await snapshotFile(item.path, item, handle);
        files.push({ path: relative(root, item.path).split('\\').join('/'), size: item.size, executable: !!((await lstat(item.path)).mode & 0o111), sha256 });
      }
      const marker = { type: 'custom', id: randomUUID(), parentId: snapshot.leaf, timestamp: new Date().toISOString(), customType: 'starchoir-migration', data: { sourceCwd: ctx.cwd } };
      const session = Buffer.from([snapshot.header, ...snapshot.entries, marker].map(entry => JSON.stringify(entry)).join('\n') + '\n');
      await handle.writeFile(session); await handle.close();
      const manifest: Manifest = { version: 1, localId: ctx.sessionManager.getSessionId(), files, session: { size: session.length, executable: false, sha256: digest(session) } };
      const header = Buffer.from(JSON.stringify(manifest));
      const size = 4 + header.length + files.reduce((sum, file) => sum + file.size, 0) + session.length;
      const output = await open(file, 'wx', 0o600); const input = await open(payload, 'r');
      try {
        const length = Buffer.alloc(4); length.writeUInt32BE(header.length); await output.writeFile(length); await output.writeFile(header);
        for await (const chunk of input.createReadStream({ autoClose: false })) await output.writeFile(chunk as Buffer);
      } finally { await output.close(); await input.close(); }
      const shown: NonNullable<MigrationResult['files']> = []; let previewBytes = 0;
      for (const { path, size, executable } of files.slice(0, 80)) { const entry = { path, size, executable }; previewBytes += Buffer.byteLength(JSON.stringify(entry)); if (previewBytes > 64 * 1024) break; shown.push(entry); }
      const exclusions: string[] = []; let excludedBytes = 0;
      for (const path of skipped) { excludedBytes += Buffer.byteLength(JSON.stringify(path)); if (excludedBytes > 8192) break; exclusions.push(path); }
      const preview: MigrationResult = { size, count: files.length, files: shown, omitted: files.length - shown.length, skipped: exclusions };
      if (this.disposed) { await rm(file, { force: true }); return { error: 'denied' }; }
      this.exports.set(id, { file, size, sessionHash, context: ctx, files: selected.map((item, index) => ({ ...item, sha256: files[index]!.sha256 })), paths, created: Date.now(), preview });
      return preview;
    } catch (error) { await handle.close().catch(() => {}); await rm(file, { force: true }); throw error; }
    finally { await rm(payload, { force: true }); }
  }
  private async unpack(target: Import) {
    const input = await open(target.file, 'r');
    try {
      const prefix = Buffer.alloc(4); if ((await input.read(prefix, 0, 4, 0)).bytesRead !== 4) throw new Error('Invalid snapshot');
      const size = prefix.readUInt32BE(); if (size + 4 > target.size) throw new Error('Invalid manifest');
      const header = Buffer.alloc(size); await input.read(header, 0, size, 4);
      const manifest = manifestSchema.parse(JSON.parse(header.toString()));
      const names = new Set<string>();
      for (const entry of manifest.files) { if (entry.path === '.' || names.has(entry.path)) throw new Error('Invalid paths'); names.add(entry.path); }
      if (4 + size + manifest.files.reduce((sum, file) => sum + file.size, 0) + manifest.session.size !== target.size) throw new Error('Invalid length');
      let offset = 4 + size;
      const take = async (entry: { size: number; sha256: string }) => {
        const data = Buffer.alloc(entry.size); let read = 0;
        while (read < data.length) { const chunk = await input.read(data, read, data.length - read, offset + read); if (!chunk.bytesRead) throw new Error('Incomplete snapshot'); read += chunk.bytesRead; }
        offset += data.length;
        if (digest(data) !== entry.sha256) throw new Error('Corrupt snapshot'); return data;
      };
      for (const entry of manifest.files) {
        const file = join(target.cwd, entry.path);
        // mkdir/lstat ensure an imported path never follows a link, including a concurrently planted one.
        let parent = target.cwd;
        for (const part of entry.path.split('/').slice(0, -1)) { parent = join(parent, part); await mkdir(parent, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; }); const info = await lstat(parent); if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Unsafe parent'); }
        if (await realpath(dirname(file)) !== dirname(file)) throw new Error('Unsafe parent');
        const output = await open(file, 'wx', entry.executable ? 0o700 : 0o600);
        try { if (await copyRange(input, offset, entry.size, output) !== entry.sha256) throw new Error('Corrupt snapshot'); } finally { await output.close(); }
        offset += entry.size;
      }
      const session = await take(manifest.session); const newline = session.indexOf(10);
      if (newline < 0) throw new Error('Invalid session');
      const sessionHeader = JSON.parse(session.subarray(0, newline).toString());
      if (sessionHeader.type !== 'session' || sessionHeader.id !== manifest.localId) throw new Error('Invalid session');
      sessionHeader.cwd = target.cwd;
      const sessionDir = SessionManager.create(target.cwd, this.options.sessionDir).getSessionDir();
      const file = join(sessionDir, `${new Date().toISOString().replace(/[:.]/g, '-')}_${manifest.localId}.jsonl`);
      await writeFile(file, Buffer.concat([Buffer.from(JSON.stringify(sessionHeader) + '\n'), session.subarray(newline + 1)]), { flag: 'wx', mode: 0o600 });
      return file;
    } finally { await input.close(); }
  }
  async dispose() {
    this.disposed = true;
    while (this.active) await new Promise(resolve => setTimeout(resolve, 10));
    for (const source of this.exports.values()) await rm(source.file, { force: true });
    for (const target of this.imports.values()) await rm(target.file, { force: true });
    this.exports.clear(); this.imports.clear();
  }
}
