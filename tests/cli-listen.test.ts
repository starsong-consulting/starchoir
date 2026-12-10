import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cli = join(import.meta.dirname, '..', 'apps', 'coordinator', 'src', 'cli.ts');
// Runs the CLI until it prints a line matching `until` (then stops it) or exits.
function run(args: string[], dir: string, until?: RegExp) {
  return new Promise<{ code: number | null; out: string }>(resolve => {
    const child = spawn(process.execPath, ['--import', 'tsx', cli, ...args], { env: { ...process.env, STARCHOIR_STATE_DIR: dir, STARCHOIR_PORT: '0', STARCHOIR_ORIGIN: 'http://localhost:8787', PATH: '/nonexistent' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const read = (chunk: Buffer) => { out += chunk; if (until?.test(out)) child.kill('SIGTERM'); };
    child.stdout.on('data', read); child.stderr.on('data', read);
    child.on('exit', code => resolve({ code, out }));
  });
}

test('the coordinator listens beyond loopback only with the dangerous flag, and start never prints the token without a terminal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-cli-'));
  try {
    const refused = await run(['serve', '--host', '0.0.0.0'], dir);
    assert.equal(refused.code, 2); assert.match(refused.out, /--dangerously-expose-to-network/);
    assert.equal((await run(['serve', '--host', 'example.com'], dir)).code, 2);
    const exposed = await run(['serve', '--host', '0.0.0.0', '--dangerously-expose-to-network'], dir, /WARNING: Starchoir is listening on 0\.0\.0\.0/);
    assert.match(exposed.out, /beyond loopback/);
    rmSync(join(dir, 'admin-token'));
    const started = await run(['start'], dir, /Dashboard: /);
    const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim();
    assert.match(started.out, /Sign in with the admin token in /);
    assert.ok(!started.out.includes(token));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
