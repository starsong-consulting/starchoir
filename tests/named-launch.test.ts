process.env.STARCHOIR_AGENT_LIMITS = 'off';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { launchRequest } from '../packages/protocol/src/launch.ts';
import { control } from '../packages/protocol/src/index.ts';
import { FakeAgent, harness, temp, until } from '../packages/test-fixtures/fakes.ts';

test('named launches validate bounded names and pass them to Pi as literal argv', async () => {
  const dir = temp(); const executable = join(dir, 'tmux'); const output = join(dir, 'args');
  writeFileSync(executable, `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(output)}, JSON.stringify(process.argv.slice(2)));\n`, { mode: 0o700 });
  const h = await harness(500, { launchSessions: true, tmuxExecutable: executable });
  const name = "Task ' ; $(touch INJECTED)";
  try {
    await h.login();
    for (const invalid of ['', ' ', 'x'.repeat(121), 'one\ntwo', 'one\0two']) {
      const request = { id: randomUUID(), cwd: dir, name: invalid };
      assert.equal(launchRequest.safeParse(request).success, false);
      assert.equal(control.safeParse({ kind: 'launch_session', cwd: dir, name: invalid }).success, false);
      assert.equal((await h.request('/api/launch', request)).status, 400);
    }
    const request = { id: randomUUID(), cwd: dir, name: ` ${name} ` };
    assert.equal((await h.request('/api/launch', request)).status, 202);
    const args = JSON.parse(readFileSync(output, 'utf8'));
    assert.deepEqual(args.slice(-5), ['--', '/usr/bin/env', 'pi', '--name', name]);
    assert.equal((await h.request('/api/launch', { ...request, name: 'Another task' })).status, 409);
    assert.equal((await h.request('/api/launch', { ...request, name })).status, 200);
  } finally { await h.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('readable tmux names are safely normalized and preserve a unique request ID', async () => {
  const { namedTmuxSession, namedResumeTmuxSession } = await import('../packages/protocol/src/launch.ts'); const id = randomUUID();
  assert.equal(namedTmuxSession('/work/ignored', id, 'Batteries & Safety!'), `pi-batteries-safety-${id}`); assert.equal(namedTmuxSession('/work/My App', id), `pi-my-app-${id}`); assert.equal(namedTmuxSession('/', id, '🚀'), `pi-session-${id}`);
  assert.match(namedTmuxSession('/tmp', id, 'x'.repeat(200)), new RegExp(`^pi-x{32}-${id}$`)); assert.notEqual(namedTmuxSession('/work', randomUUID(), 'Same'), namedTmuxSession('/work', randomUUID(), 'Same')); assert.equal(namedResumeTmuxSession('machine', 'conversation', '/work', 'Title'), namedResumeTmuxSession('machine', 'conversation', '/work', 'Title'));
});

test('named remote launches use a capable broker and never send new fields to legacy agents', async () => {
  const h = await harness(1000, { launchSessions: true, localLaunchSessions: false, tmuxExecutable: '/must/not/run' });
  const config = await h.enroll('Remote'); const legacy = new FakeAgent(config, randomUUID(), { launchSessions: true, advancedControls: true });
  let capable: FakeAgent | undefined;
  try {
    await h.login(); await until(() => legacy.registered);
    assert.equal(h.app.inventory().launchTargets[0].named, false);
    const request = { id: randomUUID(), machine: config.machine, cwd: '~/project', name: 'Named remote task' };
    assert.equal((await h.request('/api/launch', request)).status, 409); assert.equal(legacy.commands.length, 0); assert.equal(legacy.closed, false);
    capable = new FakeAgent(config, randomUUID(), { launchSessions: true, namedLaunchSessions: true, descriptiveTmux: true, advancedControls: true });
    await until(() => capable!.registered && h.app.inventory().launchTargets[0].named);
    assert.equal((await h.request('/api/launch', request)).status, 202);
    await until(() => capable!.commands.length === 1);
    assert.deepEqual(capable.commands[0].control, { kind: 'launch_session', cwd: '~/project', name: 'Named remote task', tmuxName: `pi-named-remote-task-${request.id}` });
    assert.equal(legacy.commands.length, 0); capable.result(capable.commands[0]);
    await until(() => h.app.store.db.prepare('SELECT status FROM launches WHERE id=?').get(request.id)?.status === 'launched');
  } finally { capable?.close(); legacy.close(); await h.close(); }
});
