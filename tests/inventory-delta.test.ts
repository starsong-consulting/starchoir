import test from 'node:test';
import assert from 'node:assert/strict';
import { inventoryCompared, inventoryDelta, applyInventoryDelta, type InventoryDocument } from '../packages/protocol/src/inventory-delta.ts';

test('compact inventory sends no subagent timestamp churn but preserves liveness transitions', () => {
  const old: InventoryDocument = { sessions: [{ id: 's', status: 'online', lastSeen: 61000, subagents: { status: 'live', totalActive: 0, omitted: 0, receivedAt: 61000 } }] };
  const fresh: InventoryDocument = { sessions: [{ ...old.sessions[0], lastSeen: 62000, subagents: { status: 'live', totalActive: 0, omitted: 0, receivedAt: 62000 } }] };
  assert.equal(inventoryDelta('e', old, fresh, true).changed.length, 0); assert.equal(inventoryDelta('e', old, fresh).changed.length, 1);
  assert.deepEqual(inventoryCompared('subagents', old.sessions[0], true), inventoryCompared('subagents', fresh.sessions[0], true));
  fresh.sessions[0].subagents = { status: 'stale', totalActive: 0, omitted: 0, receivedAt: 62000 };
  const delta = inventoryDelta('e', old, fresh, true); const result = applyInventoryDelta(old, delta, 'e'); assert.equal((result.sessions[0].subagents as { status: string }).status, 'stale');
});

test('compact inventory patches only changed command, activity and summary fields', () => {
  const commands = Array.from({ length: 100 }, (_, index) => ({ id: `command-${index}`, session: `session-${index}`, status: 'invoked', kind: 'prompt', created: 1000 - index }));
  const activity = Array.from({ length: 100 }, (_, index) => ({ id: `event-${index}`, text: `event ${index} ${'x'.repeat(100)}`, at: index }));
  const before: InventoryDocument = { sessions: [{ id: 's', status: 'online', lastSeen: 61000, summary: { models: Array.from({ length: 100 }, (_, i) => `model-${i}`), state: 'idle', pending: false }, activity }], commands };
  const after: InventoryDocument = { ...before, sessions: [{ ...before.sessions[0], summary: { ...(before.sessions[0].summary as object), state: 'working' }, activity: [...activity.slice(1), { id: 'event-new', text: 'new activity', at: 100 }] }], commands: commands.map((row, i) => i === 0 ? { ...row, status: 'failed' } : row) };
  const delta = inventoryDelta('v2', before, after, true); assert.equal(delta.top.commands, undefined); assert.equal(delta.lists?.commands.upsert.length, 1); assert.equal(delta.changed[0].set.summary, undefined); assert.deepEqual(delta.changed[0].merge?.summary.set, { state: 'working' }); assert.equal(delta.changed[0].lists?.activity.upsert.length, 1); assert.ok(Buffer.byteLength(JSON.stringify(delta)) < 800); assert.deepEqual(applyInventoryDelta(before, delta, 'v2'), after);
  const added = { ...after, commands: [{ id: 'new-command', status: 'accepted' }, ...(after.commands as object[]).slice(0, 99)] };
  const next = inventoryDelta('v3', after, added, true); assert.deepEqual(next.lists?.commands.prepend, ['new-command']); assert.equal(next.lists?.commands.order, undefined); assert.deepEqual(applyInventoryDelta(after, next, 'v3'), added);
  const legacy = inventoryDelta('v1', before, after); assert.ok(legacy.top.commands); assert.ok(legacy.changed[0].set.summary); assert.deepEqual(applyInventoryDelta(before, legacy, 'v1'), after);
});

test('inventory deltas preserve additions, removals, status and freshness', () => {
  const before: InventoryDocument = { sessions: [{ id: 'a', status: 'online', lastSeen: 61000, question: { id: 'q' }, summary: { state: 'waiting' } }, { id: 'b', status: 'offline', lastSeen: 30 }], serverTime: 70000, machines: ['m'], old: true };
  const after: InventoryDocument = { sessions: [{ id: 'a', status: 'online', lastSeen: 62000, summary: { state: 'working' } }, { id: 'c', status: 'online', lastSeen: 62000 }], serverTime: 71000, machines: ['m'] };
  const delta = inventoryDelta('v1', before, after); const merged = applyInventoryDelta(before, delta, 'v1', after.serverTime); assert.equal(merged.serverTime, 71000); assert.equal(merged.old, undefined); assert.equal(merged.sessions[0].question, undefined); assert.deepEqual(merged.sessions.map(row => row.id), ['a', 'c']); assert.equal((merged.sessions[0].summary as { state: string }).state, 'working'); assert.equal(merged.sessions[0].lastSeen, 61000); assert.throws(() => applyInventoryDelta(before, delta, 'different'), /Invalid/);
});
