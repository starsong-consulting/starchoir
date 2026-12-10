import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadExtensions, clearExtensionCache } from '../node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/loader.js';

test('package extension entry loads a fresh factory through the supported Pi loader on each reload', async () => {
  const manifest = JSON.parse(readFileSync('packages/pi-extension/package.json', 'utf8'));
  assert.equal(manifest.pi.extensions[0], './dist/index.ts');
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-reload-'));
  const entry = join(dir, basename(manifest.pi.extensions[0]));
  const key = `starchoir-test-${randomUUID()}`;
  try {
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    for (const marker of ['first', 'second']) {
      writeFileSync(entry, `export default function() { globalThis[${JSON.stringify(key)}] = ${JSON.stringify(marker)}; }`);
      clearExtensionCache();
      const result = await loadExtensions([entry], dir);
      assert.deepEqual(result.errors, []);
      assert.equal((globalThis as Record<string, unknown>)[key], marker);
    }
  } finally {
    delete (globalThis as Record<string, unknown>)[key];
    clearExtensionCache(); rmSync(dir, { recursive: true, force: true });
  }
});
