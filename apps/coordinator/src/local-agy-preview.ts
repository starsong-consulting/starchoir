import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { activeSessionLock } from '../../../packages/protocol/src/launch.ts';
import { nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';

// A signed summary alone is not evidence that its cwd is on the coordinator.
// The caller checks local enrollment; bind the root to the kernel's cwd for
// the live, conversation-locked host, including bridges started before files support.
export function localAgyPreview(stateDir: string, localId: string, advertisedCwd: string) {
  const identity = nativeIdentity(localId);
  if (identity?.harness !== 'agy' || process.platform !== 'linux') return;
  const lock = activeSessionLock(stateDir, localId);
  if (!lock) return;
  try {
    const proc = `/proc/${lock.pid}`;
    if (statSync(proc).uid !== process.getuid!()) return;
    const [, script, kind, , , resume] = readFileSync(`${proc}/cmdline`, 'utf8').split('\0');
    if (!script || basename(script) !== 'native-host.js' || kind !== 'agy' || resume && resume !== identity.id) return;
    const cwd = realpathSync(`${proc}/cwd`);
    if (cwd === advertisedCwd) return { stateDir, cwd, pid: lock.pid };
  } catch { /* No process proof, no coordinator-side filesystem access. */ }
}
