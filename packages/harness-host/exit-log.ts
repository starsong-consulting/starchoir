import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { agentStateDir } from '../protocol/src/local.ts';

/** Records why a native bridge or its harness stopped, so a vanished session can be explained afterwards. */
export function recordExit(entry: Record<string, unknown>) {
  try {
    const dir = agentStateDir();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    appendFileSync(join(dir, 'native-exits.log'), JSON.stringify({ at: new Date().toISOString(), pid: process.pid, ...entry }) + '\n', { mode: 0o600 });
  } catch { /* Diagnostics only. */ }
}
