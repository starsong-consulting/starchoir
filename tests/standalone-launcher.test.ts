import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import { LAUNCHER_LOCAL_ID } from '../packages/protocol/src/launch.ts';

test('a standalone launcher is hidden from sessions but launches native harnesses on its machine', async () => {
  const h = await harness(800, { launchSessions: true, localLaunchSessions: false });
  const host = await h.enroll();
  const launcher = new FakeAgent(host, randomUUID(), { launchSessions: true, advancedControls: true, namedLaunchSessions: true, headers: { 'x-starchoir-harnesses': 'claude' } });
  launcher.summary = { ...launcher.summary, localId: LAUNCHER_LOCAL_ID };
  try {
    await until(() => launcher.registered); await h.login();
    const inventory = h.app.inventory();
    assert.equal(inventory.sessions.length, 0);
    assert.deepEqual(inventory.launchTargets.find(target => target.id === host.machine)?.harnesses, ['claude']);
    const response = await h.request('/api/launch', { id: randomUUID(), machine: host.machine, cwd: '/work', harness: 'claude' });
    assert.ok([200, 202].includes(response.status));
    await until(() => launcher.commands.length === 1);
    assert.equal(launcher.commands[0].control.kind, 'launch_session');
    assert.equal((launcher.commands[0].control as { harness?: string }).harness, 'claude');
  } finally { launcher.close(); await h.close(); }
});
