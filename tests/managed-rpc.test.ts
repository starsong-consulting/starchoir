import test from 'node:test';
import assert from 'node:assert/strict';
import { managedControlAllowed, managedInput, remoteModeAllowed } from '../packages/pi-extension/src/managed-rpc.ts';
import type { Command } from '../packages/protocol/src/index.ts';

test('RPC attachment is explicit and does not enable print mode', () => {
  assert.equal(remoteModeAllowed('tui', false), true);
  assert.equal(remoteModeAllowed('rpc', false), false);
  assert.equal(remoteModeAllowed('rpc', true), true);
  assert.equal(remoteModeAllowed('print', true), false);
});
test('managed inputs require the host and preserve the authenticated command', () => {
  const frame = { control: { kind: 'prompt', text: 'Inspect the current task' } } as Command;
  assert.equal(managedInput(frame, undefined), 'rejected_scope');
  assert.equal(managedInput(frame, received => { assert.equal(received, frame); return 'invoked'; }), 'invoked');
  assert.equal(managedInput({ control: { kind: 'abort' } } as Command, undefined), undefined);
});
test('managed lifecycle cannot escape the host-owned conversation', () => {
  for (const kind of ['prompt', 'steer', 'follow_up', 'abort', 'cancel_tools', 'rename', 'model', 'thinking', 'compact', 'detach']) assert.equal(managedControlAllowed(kind), true, kind);
  for (const kind of ['launch_session', 'resume_session', 'branch_session', 'navigate', 'fork', 'slash', 'new_session', 'end', 'restart', 'reload']) assert.equal(managedControlAllowed(kind), false, kind);
});
