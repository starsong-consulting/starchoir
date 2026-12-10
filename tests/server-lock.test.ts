import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireServerLock } from '../apps/coordinator/src/server-lock.ts';

const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();

test('server lock fails closed for a live holder and takes over stale ones', t => {
  const dir = mkdtempSync(join(tmpdir(), 'server-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lock = join(dir, 'server.lock');
  const owner = () => JSON.parse(readFileSync(join(lock, 'owner'), 'utf8'));

  acquireServerLock(lock);
  assert.deepEqual(owner(), { pid: process.pid, boot });
  assert.throws(() => acquireServerLock(lock), { code: 'EEXIST' });

  // Left by a previous boot, e.g. an unclean reboot.
  writeFileSync(join(lock, 'owner'), JSON.stringify({ pid: process.pid, boot: 'previous-boot' }));
  acquireServerLock(lock);
  assert.equal(owner().boot, boot);

  // Left by a process that has exited.
  writeFileSync(join(lock, 'owner'), JSON.stringify({ pid: 2 ** 22 + 1, boot }));
  acquireServerLock(lock);
  assert.equal(owner().pid, process.pid);

  // Left by a crash before the owner record was written (or by an older release).
  rmSync(lock, { recursive: true });
  mkdirSync(lock);
  acquireServerLock(lock);
  assert.equal(owner().pid, process.pid);
});
