import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ContentCache, currentContent, fetchContent, matchesContent, type ContentSnapshot } from '../apps/web/src/content-cache.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import type { LiveContent } from '../packages/protocol/src/index.ts';

const content = (generation = 'g', text = 'text'): LiveContent => ({ generation, since: 1, mode: 'live', connected: true, gaps: 0, evicted: 0, rows: [{ at: 1, row: { id: randomUUID(), kind: 'message', role: 'assistant', text, state: 'complete', truncated: false } }] });
const snapshot = (session: string, value = content()): ContentSnapshot => ({ session, content: value, fetchedAt: 1 });

test('session snapshots obey LRU and UTF-8 byte bounds and never cross capture identities or opt-outs', () => {
  const cache = new ContentCache(2);
  cache.put(snapshot('a')); cache.put(snapshot('b')); cache.get('a'); cache.put(snapshot('c'));
  assert.ok(cache.peek('a')); assert.ok(!cache.peek('b')); assert.ok(cache.peek('c'));
  const value = content('g', 'α'.repeat(20));
  const bytes = new TextEncoder().encode(JSON.stringify(value)).length;
  const bounded = new ContentCache(20, bytes);
  bounded.put(snapshot('a', value)); assert.equal(bounded.retainedBytes, bytes);
  bounded.put(snapshot('b', value)); assert.ok(!bounded.peek('a')); assert.equal(bounded.retainedBytes, bytes);
  bounded.put(snapshot('oversized', content('g', 'x'.repeat(1000)))); assert.ok(!bounded.peek('oversized'));
  assert.equal(matchesContent(snapshot('a', value), { mode: 'live', generation: 'g' }), true);
  for (const meta of [undefined, { mode: 'disabled' as const, generation: 'g' }, { mode: 'live' as const, generation: 'new' }]) assert.equal(matchesContent(snapshot('a', value), meta), false);
  cache.clear(); assert.equal(cache.retainedBytes, 0); assert.ok(!cache.peek('a'));
});

test('newer inventory connection state replaces cached flags without discarding rows', () => {
  const cached = snapshot('a', { ...content(), connected: false });
  const connected = currentContent(cached, { connected: true }, 2)!;
  assert.equal(connected.connected, true);
  assert.equal(connected.rows, cached.content!.rows);
  assert.equal(cached.content!.connected, false);
  assert.equal(currentContent(cached, { connected: true }, 0), cached.content);
  assert.equal(currentContent(cached, undefined, 2), cached.content);
  assert.equal(currentContent(undefined, { connected: true }, 2), undefined);
  const live = snapshot('a');
  assert.equal(currentContent(live, { connected: false }, 2)!.connected, false);
});

test('304 content responses reuse the exact snapshot without parsing an empty response body', async () => {
  const original = globalThis.fetch;
  const value = content();
  let validator: string | undefined;
  let cached = false;
  globalThis.fetch = async (_path, init) => {
    validator = (init?.headers as Record<string, string>)?.['If-None-Match'];
    return cached ? new Response(null, { status: 304 }) : Response.json({ content: value }, { headers: { ETag: 'W/"snapshot"' } });
  };
  try {
    const signal = new AbortController().signal;
    const first = await fetchContent('a', undefined, signal);
    cached = true;
    const second = await fetchContent('a', first, signal);
    assert.equal(validator, 'W/"snapshot"'); assert.equal(second.content, first.content);
    assert.equal(second.session, 'a'); assert.ok(second.fetchedAt >= first.fetchedAt);
  } finally { globalThis.fetch = original; }
});

test('content validators are authenticated, detect changed rows and stay stable for offline persisted history', async () => {
  const h = await harness(); const config = await h.enroll(); const agent = new FakeAgent(config, undefined, { content: true });
  try {
    await until(() => agent.registered);
    const id = h.app.inventory().sessions[0].id;
    const path = `/api/content?session=${encodeURIComponent(id)}`;
    assert.equal((await h.request(path, undefined, { 'If-None-Match': 'W/"anything"' })).status, 401);
    await h.login();
    const row = { id: randomUUID(), kind: 'message', role: 'assistant', text: 'first', state: 'streaming', truncated: false };
    agent.content(1, row, { at: 1 });
    await until(() => h.app.inventory().sessions[0].content?.rowCount === 1);
    const first = await h.request(path); const etag = first.headers.get('etag')!;
    assert.ok(etag); assert.equal(first.headers.get('cache-control'), 'no-store');
    const unchanged = await h.request(path, undefined, { 'If-None-Match': etag });
    assert.equal(unchanged.status, 304); assert.equal(await unchanged.text(), '');
    agent.content(2, { ...row, text: 'completed', state: 'complete' });
    await until(async () => (await h.request(path, undefined, { 'If-None-Match': etag })).status === 200);
    agent.close(); await until(() => h.app.inventory().sessions[0].status === 'offline');
    const offline = await h.request(path); const offlineTag = offline.headers.get('etag')!;
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal((await h.request(path, undefined, { 'If-None-Match': offlineTag })).status, 304);
  } finally { agent.close(); await h.close(); }
});
