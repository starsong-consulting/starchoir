import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function bootId(): string {
  try { return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); } catch { return ''; }
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Whether a live process of this boot holds the lock. */
export function serverLockHeld(lock: string): boolean {
  let holder: { pid?: unknown; boot?: unknown } | undefined;
  try { holder = JSON.parse(readFileSync(join(lock, 'owner'), 'utf8')); } catch { return false; /* no lock, or crashed before writing its owner */ }
  return holder?.boot === bootId() && typeof holder.pid === 'number' && alive(holder.pid);
}

/**
 * Take the single-writer lock for a state directory. A lock left by a process that died or by a
 * previous boot (crash, power loss, unclean reboot) is taken over; a lock held by a live process
 * still fails closed.
 */
export function acquireServerLock(lock: string): void {
  const owner = join(lock, 'owner');
  const boot = bootId();
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (serverLockHeld(lock)) throw error;
    rmSync(lock, { recursive: true, force: true });
    mkdirSync(lock, { mode: 0o700 });
  }
  writeFileSync(owner, JSON.stringify({ pid: process.pid, boot }), { mode: 0o600 });
}
