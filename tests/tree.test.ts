import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { sessionTree } from '../packages/pi-extension/src/tree.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { TreeRelay } from '../apps/coordinator/src/tree.ts';
import type WebSocket from 'ws';
import { harness, until } from '../packages/test-fixtures/fakes.ts';
const tree = [{ entry: { id: 'user1', parentId: null, type: 'message', timestamp: '2026-01-01', message: { role: 'user', content: 'hello' } }, children: [{ entry: { id: 'answer1', parentId: 'user1', type: 'message', timestamp: '2026-01-01', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'SECRET_THINKING' }, { type: 'text', text: 'answer' }] } }, children: [] }] }];
const ctx = { sessionManager: { getTree: () => tree, getLeafId: () => 'answer1' } } as unknown as ExtensionContext;
test('tree snapshots include branch identities and user/text previews, never thinking', () => {
  const result = sessionTree(ctx, 0); assert.equal(result.nodes.length, 2); assert.equal(result.leaf, 'answer1'); assert.equal(result.nodes[0].forkable, true); assert.equal(result.nodes[1].forkable, false); assert.equal(result.nodes[1].parent, 'user1'); assert.ok(!JSON.stringify(result).includes('SECRET_THINKING'));
  assert.equal(sessionTree(ctx, 1).nodes[0].id, 'answer1');
});
test('large branchy trees keep the current leaf path so per-message rewind and branch stay available', () => {
  const children = Array.from({ length: 2100 }, (_, index) => ({ entry: { id: `n${index}`, parentId: 'root', type: 'message', timestamp: 1, message: { role: 'user', content: `message ${index}` } }, children: [] }));
  const big = [{ entry: { id: 'root', parentId: null, type: 'message', timestamp: 1, message: { role: 'user', content: 'root' } }, children }];
  const ctx = { sessionManager: { getTree: () => big, getLeafId: () => 'n2099' } } as unknown as ExtensionContext;
  const result = sessionTree(ctx, 0); assert.equal(result.truncated, true);
  const leaf = result.nodes.find(node => node.id === 'n2099'); assert.ok(leaf); assert.equal(leaf.parent, 'root'); assert.equal(leaf.depth, 1);
});
test('long sequential histories stay within the tree protocol bound and retain the leaf', () => {
  const roots: any[] = [{ entry: { id: 'root', parentId: null, type: 'message', timestamp: 1, message: { role: 'user', content: 'root' } }, children: [] }];
  let parent = roots[0];
  for (let index = 0; index < 2005; index++) {
    const child = { entry: { id: `n${index}`, parentId: index ? `n${index - 1}` : 'root', type: 'message', timestamp: 1, message: { role: 'user', content: `message ${index}` } }, children: [] };
    parent.children.push(child); parent = child;
  }
  const long = { sessionManager: { getTree: () => roots, getLeafId: () => 'n2004' } } as unknown as ExtensionContext;
  const first = sessionTree(long, 0); const last = sessionTree(long, 1960);
  assert.equal(first.total, 2000); assert.equal(first.truncated, true); assert.equal(first.nodes[0].id, 'n5');
  assert.equal(last.nodes.length, 40); assert.equal(last.nodes.at(-1)?.id, 'n2004');
});
test('simultaneous tree reads share matching requests and serialize different pages', async () => {
  const relay = new TreeRelay(); const frames: { id: string; offset: number }[] = [];
  const ws = { readyState: 1, bufferedAmount: 0, send: (text: string) => { frames.push(JSON.parse(text)); } } as unknown as WebSocket;
  const one = relay.request('session', ws, 0); const same = relay.request('session', ws, 0); const next = relay.request('session', ws, 40);
  assert.equal(one, same); assert.deepEqual(frames.map(frame => frame.offset), [0]);
  const page = sessionTree(ctx, 0); relay.response('session', frames[0].id, page);
  assert.deepEqual(await one, page); assert.deepEqual(await same, page); assert.deepEqual(frames.map(frame => frame.offset), [0, 40]);
  const nextPage = sessionTree(ctx, 40); relay.response('session', frames[1].id, nextPage); assert.deepEqual(await next, nextPage);
});

test('tree read queue respects concurrency and resolves queued reads on disconnect', async () => {
  const relay = new TreeRelay(); const frames: { id: string; offset: number }[] = [];
  const ws = { readyState: 1, bufferedAmount: 0, send: (text: string) => { frames.push(JSON.parse(text)); } } as unknown as WebSocket;
  const reads = Array.from({ length: 9 }, (_, index) => relay.request(`session${index}`, ws, 0)); assert.equal(frames.length, 8);
  relay.response('session0', frames[0].id, sessionTree(ctx, 0)); assert.equal(frames.length, 9);
  for (let index = 1; index < 9; index++) relay.disconnect(`session${index}`);
  assert.ok(await reads[0]); assert.deepEqual(await Promise.all(reads.slice(1)), Array(8).fill(null));
});

test('tree browsing is authenticated, capability-gated and available during native work', async () => {
  const h = await harness(); const config = await h.enroll(); const client = new AgentClient({ config, runtime: randomUUID(), content: true, summary: () => ({ localId: 's', cwd: '/work', state: 'working', pending: false }), execute: () => 'invoked', status: () => {}, tree: offset => sessionTree(ctx, offset) });
  try {
    client.start(); await until(() => h.app.inventory().sessions.some(row => row.tree)); const session = h.app.inventory().sessions[0].id;
    assert.equal((await h.request('/api/tree', { session, offset: 0 })).status, 401); await h.login();
    const response = await h.request('/api/tree', { session, offset: 0 }); assert.equal(response.status, 200); const body = await response.json() as { page: ReturnType<typeof sessionTree> }; assert.equal(body.page.nodes[0].id, 'user1');
    assert.equal((await h.request('/api/tree', { session, offset: 0 }, { Origin: 'https://evil.example' })).status, 403);
  } finally { client.stop(); await h.close(); }
});
