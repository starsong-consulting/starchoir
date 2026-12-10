import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';
test('lifecycle controls require explicit runtime capability, not just advanced controls', async () => {
  const h = await harness(); const config = await h.enroll(); let executions = 0;
  const client = new AgentClient({ config, runtime: randomUUID(), summary: () => ({ localId: 'l', cwd: '/work', state: 'idle', pending: false }), execute: () => { executions++; return 'invoked'; }, status: () => {} });
  try { client.start(); await until(() => h.app.inventory().sessions.length === 1); await h.login(); const session = h.app.inventory().sessions[0]; assert.equal(session.advancedControls, true);
    for (const kind of ['detach', 'end']) assert.equal((await h.request('/api/control', { id: randomUUID(), session: session.id, requestedAt: Date.now(), control: { kind } })).status, 409);
    assert.equal(executions, 0);
  } finally { client.stop(); await h.close(); }
});
