import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';

test('sessions mark files changed, relative to their directory, and the inventory numbers each change', async () => {
  const h = await harness(200); const config = await h.enroll();
  const client = new AgentClient({ config, runtime: randomUUID(), status: () => {}, peers: true, messageChannels: true, summary: () => ({ localId: 'renderer', cwd: '/work/site/', name: 'Renderer', state: 'idle', pending: false }), execute: () => 'invoked' });
  try {
    client.start(); await h.login();
    assert.equal((await h.request('/api/peer-machines', { machine: config.machine, enabled: true })).status, 200);
    await until(() => client.isConnected, 5000);
    const id = randomUUID();
    assert.deepEqual(await client.peer({ method: 'file_changed', id, paths: ['renders/cover.png', '/tmp/clip.mp4'] }), { kind: 'message', id, status: 'invoked' });
    const changes = h.app.inventory().fileChanges;
    assert.deepEqual(changes.map(({ machine, localId, path }) => ({ machine, localId, path })), [
      { machine: config.machine, localId: 'renderer', path: '/work/site/renders/cover.png' },
      { machine: config.machine, localId: 'renderer', path: '/tmp/clip.mp4' },
    ]);
    assert.ok(changes[1].seq > changes[0].seq);
    assert.deepEqual(await client.peer({ method: 'file_changed', id: randomUUID(), paths: [] }), { kind: 'error', error: 'invalid' });
  } finally { client.stop(); await h.close(); }
});
