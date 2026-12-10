import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import WebSocket from 'ws';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';

test('background activity and approval modes negotiate independently on the same connection', async () => {
  const h = await harness();
  try {
    const config = await h.enroll();
    for (const background of [false, true]) for (const approvals of [false, true]) {
      const runtime = randomUUID();
      const headers: Record<string, string> = {};
      if (background) headers['x-starchoir-background-activity'] = '1';
      if (approvals) headers['x-starchoir-approval-modes'] = '1';
      // Use the production handshake for the combined case, older offers for the rest.
      let connected = false;
      const client: AgentClient = new AgentClient({ config, runtime,
        socket: background && approvals ? undefined : url => new WebSocket(url, { headers }),
        summary: () => ({ localId: runtime, cwd: '/test', name: connected ? 'registered' : 'hello', state: 'idle', pending: false,
          ...(client.supportsBackgroundActivity ? { background: { jobs: 1, subscriptions: 0, blocking: false } } : {}),
          approvalModes: { current: 'default', choices: ['default'] },
        }), status(value) { connected = value.startsWith('connected'); }, execute: () => 'invoked',
      });
      try {
        client.start();
        const row = () => h.app.inventory().sessions.find(s => s.runtime === runtime);
        await until(() => row()?.summary.name === 'registered' && !!row()?.summary.background === background && !!row()?.summary.approvalModes === approvals);
        assert.equal(client.supportsBackgroundActivity, background);
        assert.equal(client.supportsApprovalModes, approvals);
      } finally { client.stop(); }
    }
  } finally { await h.close(); }
});
