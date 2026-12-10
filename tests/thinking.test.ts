import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { control, summary, thinkingLevel } from '../packages/protocol/src/index.ts';
import { getSummary, invokeControl } from '../packages/pi-extension/src/adapter.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';

test('thinking commands use a strict level enum and summary metadata stays optional', () => {
  for (const level of thinkingLevel.options) assert.deepEqual(control.parse({ kind: 'thinking', level }), { kind: 'thinking', level });
  for (const level of ['', 'unlimited', 'HIGH']) assert.equal(control.safeParse({ kind: 'thinking', level }).success, false);
  assert.equal(control.safeParse({ kind: 'thinking', level: 'high', prompt: 'extra' }).success, false);
  const base = { localId: 'id', cwd: '/work', state: 'idle', pending: false };
  assert.ok(summary.safeParse(base).success);
  assert.ok(summary.safeParse({ ...base, thinking: 'max' }).success);
  assert.equal(summary.safeParse({ ...base, thinking: 'secret' }).success, false);
});

test('thinking adapter calls the public setter during work and with queued messages', () => {
  let idle = true; let pending = false; const levels: string[] = [];
  const pi = { sendUserMessage: () => {}, setThinkingLevel: (level: typeof thinkingLevel.options[number]) => levels.push(level) };
  const ctx = { isIdle: () => idle, hasPendingMessages: () => pending, abort: () => {} };
  assert.equal(invokeControl(pi, ctx, { kind: 'thinking', level: 'high' }), 'invoked');
  idle = false;
  assert.equal(invokeControl(pi, ctx, { kind: 'thinking', level: 'low' }), 'invoked');
  idle = true; pending = true;
  assert.equal(invokeControl(pi, ctx, { kind: 'thinking', level: 'low' }), 'invoked');
  pending = false;
  assert.equal(invokeControl({ sendUserMessage: () => {} }, ctx, { kind: 'thinking', level: 'low' }), 'failed');
  assert.deepEqual(levels, ['high', 'low', 'low']);
  const context = { ...ctx, cwd: '/work', sessionManager: { getSessionId: () => 'id' } } as unknown as ExtensionContext;
  assert.equal(getSummary({ getSessionName: () => undefined, getThinkingLevel: () => 'medium' }, context, false).thinking, 'medium');
  assert.equal(getSummary({ getSessionName: () => undefined }, context, false).thinking, undefined);
});

test('thinking controls are never sent to agents without an explicit capability', async () => {
  const h = await harness();
  const config = await h.enroll();
  const legacy = new FakeAgent(config, randomUUID(), { advancedControls: true });
  const current = new FakeAgent(config, randomUUID(), { advancedControls: true, thinkingControls: true, thinkingWhileBusy: true });
  try {
    await h.login(); await until(() => legacy.registered && current.registered);
    const sessions = h.app.inventory().sessions;
    const older = sessions.find(item => item.runtime === legacy.runtime)!;
    const newer = sessions.find(item => item.runtime === current.runtime)!;
    assert.equal(older.thinkingControls, false);
    assert.equal(newer.thinkingControls, true);
    assert.equal(older.thinkingWhileBusy, false); assert.equal(newer.thinkingWhileBusy, true);
    current.summary.state = 'working'; current.summary.pending = true; current.beat();
    await until(() => h.app.inventory().sessions.find(item => item.id === newer.id)?.summary.state === 'working');
    const request = (session: string) => ({ id: randomUUID(), session, requestedAt: Date.now(), control: { kind: 'thinking', level: 'high' } });
    const denied = request(older.id);
    assert.equal((await h.request('/api/control', denied)).status, 409);
    assert.equal(h.app.inventory().commands.find(item => item.id === denied.id)?.status, 'rejected_unsupported');
    assert.equal(legacy.commands.length, 0);
    assert.equal(legacy.closed, false);
    const accepted = request(newer.id);
    assert.equal((await h.request('/api/control', accepted)).status, 202);
    await until(() => current.commands.length === 1);
    assert.deepEqual(current.commands[0].control, accepted.control);
    current.result(current.commands[0]);
    await until(() => h.app.inventory().commands.some(item => item.id === accepted.id && item.status === 'invoked'));
    current.summary.thinking = 'high'; current.beat();
    await until(() => h.app.inventory().sessions.find(item => item.id === newer.id)?.summary.thinking === 'high');
  } finally { legacy.close(); current.close(); await h.close(); }
});
