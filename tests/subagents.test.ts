import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { fleetSnapshot, SubagentMonitor } from '../packages/pi-extension/src/subagents.ts';
import { liveSubagents, nativeTodos, subagentEntryOf } from '../packages/harness-host/native-tasks.ts';
import { SubagentStore } from '../apps/coordinator/src/subagents.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';
const fleet = { version: 1, entries: [{ key: 'opaque', agent: 'reviewer', goal: 'Inspect tests', model: 'fixture/model', startedAt: 1, tokens: { input: 2, output: 3, total: 5 }, sessionFile: 'SECRET_PATH', thinking: 'SECRET_THINKING' }], totalActive: 1, omitted: 0 };
test('fleet snapshots project bounded public DTO fields without transcripts, IDs or source paths', () => {
  const snapshot = fleetSnapshot(fleet); assert.equal(snapshot.status, 'live'); assert.equal(snapshot.entries.length, 1); assert.ok(!JSON.stringify(snapshot).includes('SECRET'));
  const many = fleetSnapshot({ ...fleet, totalActive: 100, entries: Array.from({ length: 100 }, (_, n) => ({ ...fleet.entries[0], key: String(n), goal: 'x'.repeat(10_000) })) });
  assert.ok(many.entries.length <= 40); assert.ok(Buffer.byteLength(JSON.stringify(many)) <= 8192); assert.equal(many.omitted, 100 - many.entries.length);
  assert.equal(fleetSnapshot({ version: 2 }).status, 'unavailable');
  assert.equal(fleetSnapshot({ ...fleet, totalActive: 0 }).status, 'unavailable');
  const store = new SubagentStore(); store.set('s', snapshot); assert.equal(store.meta('s')?.status, 'live'); assert.equal(store.meta('s', Date.now() + 16_000)?.status, 'stale'); store.delete('s'); assert.equal(store.view('s').available, false);
});
test('monitor uses only untargeted read-only status RPC and disposes listeners on shutdown', () => {
  const handlers = new Map<string, (data: any) => void>(); const requests: any[] = []; const snapshots: unknown[] = [];
  const pi = { events: { on: (name: string, handler: (data: any) => void) => { handlers.set(name, handler); return () => { handlers.delete(name); }; }, emit: (_name: string, request: any) => { requests.push(request); handlers.get(`subagents:rpc:v1:reply:${request.requestId}`)?.({ version: 1, requestId: request.requestId, success: true, data: { fleet, text: 'SECRET_TRANSCRIPT' } }); } } } as unknown as ExtensionAPI;
  const monitor = new SubagentMonitor(pi, snapshot => snapshots.push(snapshot)); assert.equal(requests.length, 0); monitor.start(); assert.equal(requests.length, 1); assert.equal(requests[0].method, 'status'); assert.deepEqual(requests[0].params, {}); assert.equal(snapshots.length, 1); assert.ok(!JSON.stringify(snapshots).includes('SECRET')); monitor.stop(); assert.equal(handlers.size, 0);
});
test('an unavailable status owner cannot accumulate overlapping status requests', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const handlers = new Map<string, (data: any) => void>(); let requests = 0; let unavailable = 0;
  const pi = { events: { on: (name: string, handler: (data: any) => void) => { handlers.set(name, handler); return () => { handlers.delete(name); }; }, emit: () => { requests++; } } } as unknown as ExtensionAPI;
  const monitor = new SubagentMonitor(pi, snapshot => { if (snapshot.status === 'unavailable') unavailable++; }); monitor.start(); t.mock.timers.tick(20_000);
  assert.equal(requests, 1); assert.equal(unavailable, 1); monitor.stop(); assert.equal(handlers.size, 0);
});
test('subagent snapshots require authentication/sharing and disappear on disconnect without disk persistence', async () => {
  const h = await harness(); const config = await h.enroll(); const client = new AgentClient({ config, runtime: randomUUID(), content: true, subagents: true, summary: () => ({ localId: 'l', cwd: '/work', state: 'working', pending: false }), execute: () => 'invoked', status: () => {} });
  try {
    client.start(); await until(() => h.app.inventory().sessions.some(row => row.subagentSupport)); const session = h.app.inventory().sessions[0].id;
    assert.equal((await h.request('/api/subagents', { session })).status, 401); await h.login(); client.subagents(fleetSnapshot(fleet)); await until(() => h.app.inventory().sessions[0].subagents?.totalActive === 1);
    const response = await h.request('/api/subagents', { session }); assert.equal(response.status, 200); const body = await response.json(); assert.equal(body.snapshot.entries[0].agent, 'reviewer'); assert.ok(!JSON.stringify(h.app.inventory()).includes('Inspect tests'));
    assert.equal((await h.request('/api/subagents', { session }, { Origin: 'https://evil.example' })).status, 403);
    client.stop(); await until(() => !h.app.inventory().sessions[0].controllable); assert.deepEqual(await (await h.request('/api/subagents', { session })).json(), { available: false });
    assert.ok(!JSON.stringify(h.app.store.db.prepare('SELECT rows FROM content_lineage').all()).includes('reviewer'));
  } finally { client.stop(); await h.close(); }
});
test('native todo and subagent lists larger than one frame arrive complete', async () => {
  const h = await harness(); const config = await h.enroll(); const client = new AgentClient({ config, runtime: randomUUID(), content: true, subagents: true, summary: () => ({ localId: 'l', cwd: '/work', state: 'working', pending: false }), execute: () => 'invoked', status: () => {} });
  try {
    client.start(); await until(() => h.app.inventory().sessions.some(row => row.subagentSupport)); const session = h.app.inventory().sessions[0].id; await h.login();
    const tasks = nativeTodos(Array.from({ length: 300 }, (_, n) => ({ content: `task ${n} ${'x'.repeat(150)}`, status: 'pending', activeForm: 'y'.repeat(150) })));
    const agents = liveSubagents(Array.from({ length: 250 }, (_, n) => subagentEntryOf(`k${n}`, 'worker', 'g'.repeat(160))!));
    assert.equal(tasks.length, 300); assert.equal(agents.entries.length, 250); assert.equal(agents.omitted, 0);
    client.todos(tasks); client.subagents(agents);
    await until(() => h.app.inventory().sessions[0].todos?.length === 300);
    assert.deepEqual(h.app.inventory().sessions[0].todos!.map(task => task.id), tasks.map(task => task.id));
    await until(async () => (await (await h.request('/api/subagents', { session })).json()).snapshot?.entries.length === 250);
    client.todos(tasks.slice(0, 2)); await until(() => h.app.inventory().sessions[0].todos?.length === 2);
  } finally { client.stop(); await h.close(); }
});
