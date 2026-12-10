import test from 'node:test';
import assert from 'node:assert/strict';
import { ToolCancellation } from '../packages/pi-extension/src/tool-cancellation.ts';
import { randomUUID } from 'node:crypto';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';

const supported = Symbol.for('starchoir.cancel-tools.supported');
const flag = Symbol.for('starchoir.cancel-tools.active');
const flags = globalThis as typeof globalThis & { [key: symbol]: unknown };
test('cancellation is scoped to the observed call and resumes once after an abort', async () => {
  const messages: unknown[] = []; let aborts = 0; let idle = false;
  const ctx = { isIdle: () => idle, abort: () => { assert.equal(flags[flag], true); aborts++; }, sessionManager: { getSessionId: () => 'session' }, ui: { notify: () => assert.fail('unexpected notification') } } as any;
  const cancel = new ToolCancellation({ sendMessage: (...args: unknown[]) => { messages.push(args); } } as any, () => ctx);
  try {
    assert.equal(cancel.request('tool', ctx), 'rejected_scope'); flags[supported] = true;
    cancel.start('tool'); assert.equal(cancel.request('other', ctx), 'rejected_scope'); assert.equal(cancel.request('tool', ctx), 'invoked'); assert.equal(flags[flag], undefined); assert.equal(cancel.request('tool', ctx), 'rejected_busy');
    assert.equal(aborts, 1); cancel.end('tool'); idle = true; cancel.settled(true, ctx); await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(messages.length, 1); assert.equal((messages[0] as any[])[1].triggerTurn, true);
    cancel.settled(true, ctx); await new Promise(resolve => setTimeout(resolve, 10)); assert.equal(messages.length, 1); assert.equal(cancel.request('tool', ctx), 'rejected_scope');
  } finally { cancel.dispose(); delete flags[supported]; delete flags[flag]; }
});
test('coordinator rejects cancellation for an agent without the capability', async () => {
  const h = await harness(); const config = await h.enroll(); const agent = new FakeAgent(config, randomUUID(), { advancedControls: true });
  try {
    await until(() => agent.registered); await h.login(); const session = h.app.inventory().sessions[0];
    const response = await h.request('/api/control', { id: randomUUID(), session: session.id, requestedAt: Date.now(), control: { kind: 'cancel_tools', tool: 'a'.repeat(64) } });
    assert.equal(response.status, 409); assert.equal((await response.json() as { status: string }).status, 'rejected_unsupported'); assert.equal(agent.commands.length, 0);
  } finally { agent.close(); await h.close(); }
});
test('continuation does not start a duplicate run if another input already started one', async () => {
  flags[supported] = true; const messages: unknown[] = []; let idle = false;
  const ctx = { isIdle: () => idle, abort: () => {}, sessionManager: { getSessionId: () => 'same' } } as any;
  const cancel = new ToolCancellation({ sendMessage: (...args: unknown[]) => messages.push(args) } as any, () => ctx);
  try { cancel.start('tool'); assert.equal(cancel.request('tool', ctx), 'invoked'); idle = true; cancel.settled(true, ctx); idle = false; await new Promise(resolve => setTimeout(resolve, 20)); assert.equal(messages.length, 0); }
  finally { cancel.dispose(); delete flags[supported]; }
});
test('cancelled continuation does not cross a session replacement', async () => {
  flags[supported] = true; const messages: unknown[] = []; let current: any;
  const ctx = { isIdle: () => false, abort: () => {}, sessionManager: { getSessionId: () => 'old' } } as any;
  const cancel = new ToolCancellation({ sendMessage: (...args: unknown[]) => messages.push(args) } as any, () => current);
  try { cancel.start('tool'); assert.equal(cancel.request('tool', ctx), 'invoked'); current = { ...ctx, isIdle: () => true, sessionManager: { getSessionId: () => 'new' } }; cancel.settled(true, ctx); await new Promise(resolve => setTimeout(resolve, 20)); assert.equal(messages.length, 0); }
  finally { cancel.dispose(); delete flags[supported]; }
});
