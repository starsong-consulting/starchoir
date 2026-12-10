import { fileURLToPath } from 'node:url';
import { nativeHarness, nativeIdentity, type NativeHarness } from './native-harness.ts';
import { execFile } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { z } from 'zod';
import { createPublicKey } from 'node:crypto';
import { machineConfig, sessionName } from './index.ts';
import { readPrivate, writePrivate, hash, agentStateDir } from './local.ts';
import { workspaceId } from './workspaces.ts';
import { loginBinary } from './login-discovery.ts';

const exec = promisify(execFile);
export const launchRequest = z.object({
  id: z.string().uuid(),
  machine: z.string().uuid().optional(),
  harness: nativeHarness.optional(),
  seamless: z.literal(true).optional(),
  handoffFrom: z.string().min(1).max(400).optional(),
  name: sessionName.optional(),
  labelId: z.string().uuid().optional(),
  workspaceId: workspaceId.optional(),
  cwd: z.string().min(1).max(4096).refine(value => (isAbsolute(value) || value === '~' || value.startsWith('~/')) && !/[\x00-\x1f\x7f]/.test(value)),
}).strict();

export function expandDirectory(cwd: string) {
  const value = launchRequest.shape.cwd.parse(cwd);
  return value === '~' ? homedir() : value.startsWith('~/') ? join(homedir(), value.slice(2)) : value;
}
export function resumeTmuxSession(machine: string, localId: string) { return `pi-remote-resume-${hash(`${machine}/${localId}`).slice(0, 32)}`; }
function tmuxSlug(value: string) { return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || 'session'; }
export function namedTmuxSession(cwd: string, id: string, title?: string) { const label = title?.trim() || cwd.replace(/\/+$/, '').split('/').pop() || 'session'; return `pi-${tmuxSlug(label)}-${id}`; }
export function namedResumeTmuxSession(machine: string, localId: string, cwd: string, title?: string) { return namedTmuxSession(cwd, hash(`${machine}/${localId}`).slice(0, 32), title); }
export const resumeRequest = z.object({ id: z.string().uuid(), session: z.string().min(1).max(400) }).strict();
export const branchRequest = resumeRequest.extend({ target: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/).optional() }).strict();
export const resumeId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/);

export function localMachine(dir = agentStateDir()) {
  try {
    const config = machineConfig.parse(JSON.parse(readPrivate(join(dir, 'machine.json'))));
    return { machine: config.machine, url: new URL(config.url).origin, publicKey: createPublicKey(config.privateKey).export({ type: 'spki', format: 'pem' }).toString() };
  } catch { return undefined; }
}

export function sessionLockPath(stateDir: string, localId: string) {
  return join(stateDir, 'locks', `${hash(localId)}.pid`);
}
export function activeSessionLock(stateDir: string, localId: string): { pid: number } | undefined {
  const path = sessionLockPath(stateDir, localId);
  try {
    const raw = readPrivate(path);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { pid?: unknown; localId?: unknown };
    if (typeof parsed.pid !== 'number' || !Number.isInteger(parsed.pid) || parsed.pid <= 0 || parsed.localId !== localId) return undefined;
    try { process.kill(parsed.pid, 0); return { pid: parsed.pid }; }
    catch (error) {
      if ((error as { code?: string }).code === 'EPERM') return { pid: parsed.pid };
      rmSync(path, { force: true });
      return undefined;
    }
  } catch { return undefined; }
}
/** The standalone launcher's fixed conversation ID; the coordinator hides it from session lists. */
export const LAUNCHER_LOCAL_ID = 'starchoir-launcher';
export function acquireSessionLock(stateDir: string, localId: string, pid = process.pid) {
  const dir = join(stateDir, 'locks');
  const path = sessionLockPath(stateDir, localId);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writePrivate(path, JSON.stringify({ pid, localId, startedAt: Date.now() }));
  } catch { /* Lock directory unavailable; proceed without blocking Pi. */ }
  return () => {
    try {
      const raw = readPrivate(path);
      if (raw && (JSON.parse(raw) as { pid?: unknown }).pid === pid) rmSync(path, { force: true });
    } catch { /* Already cleaned up. */ }
  };
}

export class LaunchDirectoryError extends Error { constructor() { super('Working directory is unavailable or not a directory'); } }
export class LaunchExecutableError extends Error { constructor() { super('Unable to start tmux or the selected harness'); } }
export class LaunchSessionExistsError extends Error { constructor(message = 'A tmux session with this name already exists') { super(message); } }
// A harness is offered wherever its CLI is installed; STARCHOIR_<HARNESS>_BIN overrides the lookup.
export function harnessExecutable(kind: NativeHarness) { return loginBinary(kind); }
export function configuredHarnesses() { return nativeHarness.options.filter(kind => !!harnessExecutable(kind)); }
export async function launchPi(cwd: string, name: string, options: { harness?: NativeHarness; tmuxExecutable?: string; piExecutable?: string; launchId?: string; localId?: string; sessionFile?: string; sessionName?: string; legacyResumeName?: string; lockStateDir?: string } = {}) {
  let directory: string;
  try { directory = await realpath(expandDirectory(cwd)); if (!(await stat(directory)).isDirectory()) throw new LaunchDirectoryError(); }
  catch { throw new LaunchDirectoryError(); }
  if (options.localId) {
    const lockDir = options.lockStateDir ?? agentStateDir();
    if (activeSessionLock(lockDir, options.localId)) throw new LaunchSessionExistsError('This session is already open in a running process');
  }
  if (options.legacyResumeName && options.legacyResumeName !== name) {
    try { await exec(options.tmuxExecutable ?? 'tmux', ['has-session', '-t', `=${options.legacyResumeName}`], { timeout: 5000, maxBuffer: 16_384 }); throw new LaunchSessionExistsError(); }
    catch (error) { if ((error as { code?: number }).code !== 1) throw error; }
  }
  const identity = options.localId ? nativeIdentity(options.localId) : undefined;
  const kind = options.harness ?? identity?.harness;
  if (kind && (!configuredHarnesses().includes(kind) || options.sessionFile || options.localId && identity?.harness !== kind)) throw new LaunchExecutableError();
  const executable = kind ? harnessExecutable(kind)! : options.piExecutable ?? 'pi';
  const candidates = executable.includes('/') ? [resolve(directory, executable)] : (process.env.PATH ?? '').split(':').map(path => resolve(directory, path || '.', executable));
  let available = false;
  for (const candidate of candidates) {
    try { await access(candidate, constants.X_OK); if ((await stat(candidate)).isFile()) { available = true; break; } } catch { /* Try the next PATH entry. */ }
  }
  if (!available) throw new LaunchExecutableError();
  const args = ['new-session', '-d', '-s', name, '-c', directory, '-x', '120', '-y', '40'];
  for (const key of ['PATH', 'STARCHOIR_AGENT_DIR', 'STARCHOIR_CONTENT', 'PI_CODING_AGENT_DIR', 'PI_CODING_AGENT_SESSION_DIR', 'STARCHOIR_LAUNCH_SESSIONS']) {
    if (process.env[key] !== undefined) args.push('-e', `${key}=${process.env[key]}`);
  }
  if (options.launchId) args.push('-e', `STARCHOIR_LAUNCH_ID=${z.string().uuid().parse(options.launchId)}`, '-e', 'STARCHOIR_LAUNCH_SESSION=');
  // Multiple command arguments make tmux execute directly, without shell interpolation.
  if (kind) {
    // Override stale tmux server environment even when the launcher opted out.
    for (const key of ['STARCHOIR_NATIVE_PEERS', 'STARCHOIR_NATIVE_INTERCOM_SOCKET', 'PI_INTERCOM_SCOPE_ID']) args.push('-e', `${key}=${process.env[key] ?? ''}`);
    const bridge = fileURLToPath(new URL('./native-host.js', import.meta.url));
    try { await access(bridge, constants.R_OK); } catch { throw new LaunchExecutableError(); }
    if (options.lockStateDir) args.push('-e', `STARCHOIR_AGENT_DIR=${options.lockStateDir}`);
    args.push('--', process.execPath, bridge, kind, executable, options.sessionName ?? '', identity?.id ?? '');
  } else args.push('--', '/usr/bin/env', executable);
  if (!kind && options.sessionName !== undefined) args.push('--name', sessionName.parse(options.sessionName));
  if (options.sessionFile !== undefined) {
    if (!isAbsolute(options.sessionFile) || /[\x00-\x1f\x7f]/.test(options.sessionFile)) throw new Error('Invalid session file');
    args.push('--session', options.sessionFile);
  } else if (!kind && options.localId !== undefined) args.push('--session', resumeId.parse(options.localId));
  try {
    await exec(options.tmuxExecutable ?? 'tmux', args, { timeout: 5000, maxBuffer: 16_384 });
    // A native bridge's fatal errors (a V8 abort included) only reach its pane; mirror the pane to a log that outlives it.
    if (kind) {
      const logs = join(options.lockStateDir ?? agentStateDir(), 'logs');
      try { mkdirSync(logs, { recursive: true, mode: 0o700 }); await exec(options.tmuxExecutable ?? 'tmux', ['pipe-pane', '-o', '-t', `=${name}:`, `exec cat >> '${join(logs, `${name}.log`)}'`], { timeout: 5000, maxBuffer: 16_384 }); }
      catch { /* Diagnostics only. */ }
    }
  }
  catch (error) {
    const failure = error as { code?: string | number; syscall?: string; stderr?: string };
    if (failure.code === 'ENOENT' && failure.syscall?.startsWith('spawn ')) throw new LaunchExecutableError();
    if (failure.code === 1 && failure.stderr?.trim() === `duplicate session: ${name}`) throw new LaunchSessionExistsError();
    throw error;
  }
  return directory;
}
