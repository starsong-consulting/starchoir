import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const script = resolve('scripts/patch-pi-cancel.mjs');
const handler = 'abortHandler:()=>{this.restoreQueuedMessagesToEditor({abort:!0})},commandContextActions:';
test('Pi 1.x patch matches the runtime handler rather than a pinned build hash', () => {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-pi-patch-'));
  const chunk = join(dir, 'dist/bundle/chunks/main.js');
  try {
    mkdirSync(join(dir, 'dist/bundle/chunks'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: '@earendil-works/pi-coding-agent', version: '1.999.3' }));
    writeFileSync(chunk, `synthetic-build;${handler}`);
    const run = () => execFileSync(process.execPath, [script, dir], { encoding: 'utf8' });
    assert.match(run(), /Installed queue-preserving/);
    assert.match(readFileSync(chunk, 'utf8'), /starchoir\.cancel-tools\.supported/);
    assert.equal(readFileSync(`${chunk}.starchoir-cancel-backup`, 'utf8'), `synthetic-build;${handler}`);
    assert.match(run(), /already installed/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
