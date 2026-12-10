// Isolated subprocess only: coordinate first creation without production test hooks.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const [dir, mode] = process.argv.slice(2);
const file = join(dir, 'ledger.sqlite');
if (mode === 'create-barrier') {
  const openSync = fs.openSync;
  fs.openSync = function (path, flags, ...args) {
    if (String(path) === file && flags === 'wx') {
      process.send({ phase: 'create-ready' });
      const deadline = Date.now() + 10_000;
      const wait = new Int32Array(new SharedArrayBuffer(4));
      // Both children must reach exclusive creation before the parent releases either.
      while (!fs.existsSync(join(dir, 'release-create'))) {
        if (Date.now() >= deadline) throw new Error('Creation barrier timed out');
        Atomics.wait(wait, 0, 0, 10);
      }
    }
    return openSync.call(this, path, flags, ...args);
  };
  syncBuiltinESMExports();
}
try {
  const { Ledger } = await import('../pi-extension/src/ledger.ts');
  process.send({ phase: 'initializing' });
  const ledger = new Ledger(dir);
  const runtime = randomUUID(); const now = Date.now();
  const frame = { v: 1, type: 'command', id: randomUUID(), runtime, localId: 'same', seq: 1, issuedAt: now, expiresAt: now + 30000, control: { kind: 'abort' } };
  let calls = 0;
  const invoke = () => { calls++; return 'invoked'; };
  const first = ledger.execute(frame, runtime, 'same', invoke);
  const duplicate = ledger.execute(frame, runtime, 'same', invoke);
  ledger.close();
  process.send({ phase: 'done', runtime, first, duplicate, calls });
  process.disconnect();
} catch (error) {
  process.send({ phase: 'failed', message: String(error) });
  process.exitCode = 1;
  process.disconnect();
}
