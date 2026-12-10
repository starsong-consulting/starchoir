import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import { applyNewSession, captureSessionName, restoreSessionName } from '../packages/pi-extension/src/new-session.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';

test('fresh sessions use the native command API only when scope/idle/expiry match, and honor cancellation', async () => {
  const runtime = randomUUID(); let calls = 0; let receipts = 0; let idle = true; let pending = false; let cancelled = false;
  const frame = { v: 1 as const, type: 'command' as const, id: randomUUID(), runtime, localId: 's', seq: 1, issuedAt: Date.now(), expiresAt: Date.now() + 30000, control: { kind: 'new_session' as const } };
  const ctx = { mode: 'tui', sessionManager: { getSessionId: () => 's' }, isIdle: () => idle, hasPendingMessages: () => pending, newSession: async () => { calls++; return { cancelled }; } } as unknown as ExtensionCommandContext;
  idle = false; assert.equal(await applyNewSession(frame, runtime, ctx, () => receipts++), false); idle = true; pending = true; assert.equal(await applyNewSession(frame, runtime, ctx, () => receipts++), false); pending = false;
  assert.equal(await applyNewSession(frame, randomUUID(), ctx, () => receipts++), false); assert.equal(await applyNewSession({ ...frame, expiresAt: 0 }, runtime, ctx, () => receipts++), false); assert.equal(calls, 0); assert.equal(receipts, 0);
  assert.equal(await applyNewSession(frame, runtime, ctx, () => receipts++), true); cancelled = true; assert.equal(await applyNewSession(frame, runtime, ctx, () => receipts++), false); assert.equal(calls, 2); assert.equal(receipts, 2);
});
test('a remote fresh session restores its prior Pi session name', () => {
  let name: string | undefined = 'Maps'; const api = { getSessionName: () => name, setSessionName: (value: string) => { name = value; } };
  const saved = captureSessionName(api); name = undefined; restoreSessionName(api, saved); assert.equal(name, 'Maps');
  name = undefined; restoreSessionName(api, captureSessionName(api)); assert.equal(name, undefined);
});

test('new-session controls require their explicit runtime capability', async () => {
  const h = await harness(); const config = await h.enroll(); let calls = 0;
  const client = new AgentClient({ config, runtime: randomUUID(), lifecycle: { detach: true, end: true }, summary: () => ({ localId: 's', cwd: '/work', state: 'idle', pending: false }), execute: () => { calls++; return 'invoked'; }, status: () => {} });
  try { client.start(); await until(() => h.app.inventory().sessions.length === 1); await h.login(); const session = h.app.inventory().sessions[0].id; assert.equal((await h.request('/api/control', { id: randomUUID(), session, requestedAt: Date.now(), control: { kind: 'new_session' } })).status, 409); assert.equal(calls, 0); } finally { client.stop(); await h.close(); }
});
