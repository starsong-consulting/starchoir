import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { expandDirectory } from '../packages/protocol/src/launch.ts';
import { launchRequest } from '../apps/coordinator/src/launch.ts';
import { harness, temp } from '../packages/test-fixtures/fakes.ts';
test('launch home syntax stays host-relative on the wire and expands only on the launcher', () => {
  assert.equal(launchRequest.parse({ id: randomUUID(), cwd: '~/src/project' }).cwd, '~/src/project');
  const parse = expandDirectory;
  assert.equal(parse('~'), homedir()); assert.equal(parse('~/src/project'), join(homedir(), 'src/project'));
  assert.equal(parse('~/literal $(touch INJECTED)'), join(homedir(), 'literal $(touch INJECTED)'));
  for (const bad of ['~other', '~other/src', '$HOME/src', '~/bad\n', '~/bad\0']) assert.throws(() => parse(bad));
});
test('recent launch paths are bounded, deduplicated and exclude uncertain launches', async () => {
  const dir = temp(); const executable = join(dir, 'fake-tmux');
  writeFileSync(executable, `#!${process.execPath}\nprocess.exit(0);\n`, { mode: 0o700 });
  const h = await harness(500, { launchSessions: true, tmuxExecutable: executable });
  try {
    await h.login();
    const launch = async (cwd: string) => {
      h.app.store.db.exec('UPDATE launches SET created=created-5000');
      return (await (await h.request('/api/launch', { id: randomUUID(), cwd })).json()).status;
    };
    for (let n = 0; n < 11; n++) {
      const cwd = join(dir, String(n)); mkdirSync(cwd);
      assert.equal(await launch(cwd), 'launched');
    }
    const recent = async () => (await (await h.request('/api/launch-paths')).json()) as { paths: string[] };
    assert.deepEqual((await recent()).paths, Array.from({ length: 10 }, (_, n) => join(dir, String(10 - n))));
    assert.equal(await launch(join(dir, 'missing')), 'rejected_directory'); assert.equal((await recent()).paths.length, 10);
    assert.equal(await launch(join(dir, '1')), 'launched'); assert.equal((await recent()).paths[0], join(dir, '1')); assert.equal((await recent()).paths.length, 10);
  } finally { await h.close(); rmSync(dir, { recursive: true, force: true }); }
});
