import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

test('Pi actually resolves a patched brace-expansion, independently of the root audit lock', () => {
  const pi = createRequire(resolve('node_modules/@earendil-works/pi-coding-agent/package.json'));
  const minimatch = createRequire(pi.resolve('minimatch'));
  const version = minimatch('brace-expansion/package.json').version as string;
  const [major, minor, patch] = version.split('.').map(Number);
  assert.ok(major > 5 || major === 5 && (minor > 0 || patch >= 12), `Pi loads vulnerable brace-expansion ${version}; run npm run patch:pi after an install with --ignore-scripts`);
});
