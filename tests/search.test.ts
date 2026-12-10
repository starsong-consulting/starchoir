import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { searchSessions } from '../apps/coordinator/src/search.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import type { ContentEntry } from '../packages/protocol/src/index.ts';

const session = (id: string, lastSeen = 100) => ({ id, machine: 'm', localId: id, lastSeen, controllable: false, summary: { localId: id, cwd: '/project', state: 'idle' as const, pending: false }, activity: [] });
const message = (text: string, at: number): ContentEntry => ({ at, row: { id: randomUUID(), kind: 'message', role: 'user', text, state: 'complete', truncated: false } });
test('topic search ranks matching work rather than heartbeats, searches literal terms, and collapses runtimes', () => {
  const older = session('older', 9999); const newer = session('newer', 1);
  const fresh = { ...newer, id: 'fresh', controllable: true };
  const entries: Record<string, ContentEntry[]> = { older: [message('Configure Stoneway mail', 20)], fresh: [message('Inspect STONEWAY mail authentication', 40)] };
  const matches = searchSessions('stoneway mail', [older, newer, fresh], id => entries[id] ?? [], new Map()).matches;
  assert.deepEqual(matches.map(match => [match.session, match.at, match.source]), [['fresh', 40, 'message'], ['older', 20, 'message']]);
  assert.equal(searchSessions('stoneway missing', [older], id => entries[id], new Map()).matches.length, 0);
  assert.equal(searchSessions('.*', [older], id => entries[id], new Map()).matches.length, 0);
  assert.equal(searchSessions('', [older], () => [], new Map()).matches.length, 0);
  const metadata = { ...older, summary: { ...older.summary, name: 'Stoneway administration', cwd: '/mail/service' } };
  assert.equal(searchSessions('stoneway service', [metadata], () => [], new Map()).matches[0].source, 'session');
  assert.equal(searchSessions('laptop', [older], () => [], new Map([['m', 'Laptop']])).matches[0].source, 'session');
  const bounded = searchSessions('project', Array.from({ length: 60 }, (_, i) => session(String(i), i + 1)), () => [], new Map());
  assert.equal(bounded.matches.length, 50); assert.equal(bounded.hasMore, true);
  assert.equal(bounded.matches[0].at, 60);
  const long = searchSessions('Stoneway', [older], () => [message('x'.repeat(1000) + ' Stoneway ' + 'y'.repeat(1000), 1)], new Map()).matches[0];
  assert.ok(long.excerpt.includes('Stoneway')); assert.ok(long.excerpt.length <= 242);
});

test('authenticated topic search covers shared tools and persisted offline messages, respects machine scope and opt-out', async () => {
  const h = await harness(); const first = await h.enroll('First'); const second = await h.enroll('Second');
  const a = new FakeAgent(first, undefined, { content: true });
  const b = new FakeAgent(second, undefined, { content: true });
  const off = new FakeAgent(first, undefined, { content: false }); off.summary.localId = 'private-session';
  try {
    await until(() => a.registered && b.registered && off.registered);
    assert.equal((await h.request('/api/search', { query: 'Stoneway' })).status, 401);
    await h.login();
    for (const body of [{ query: '' }, { query: 'x'.repeat(161) }, { query: 'Stoneway', extra: true }, { query: 'Stoneway', machine: 'invalid' }]) assert.equal((await h.request('/api/search', body)).status, 400);
    a.content(1, message('Configure Stoneway mail', 10).row, { at: 10 });
    b.content(1, { id: 'a'.repeat(64), kind: 'tool', name: 'bash', input: '{}', output: 'Stoneway service healthy', details: '', state: 'success', truncated: false }, { at: 20 });
    await until(() => h.app.inventory().sessions.filter(session => session.content?.rowCount === 1).length === 2);
    let result = await (await h.request('/api/search', { query: 'stoneway' })).json() as any;
    assert.deepEqual(result.matches.map((match: any) => [match.at, match.source]), [[20, 'tool'], [10, 'message']]);
    const scoped = await (await h.request('/api/search', { query: 'Stoneway', machine: first.machine })).json() as any;
    assert.equal(scoped.matches.length, 1);
    a.close(); b.close();
    await until(() => h.app.inventory().sessions.every(session => session.localId === 'private-session' || session.status === 'offline'));
    result = await (await h.request('/api/search', { query: 'Stoneway' })).json();
    assert.equal(result.matches.length, 2);
    assert.ok(result.matches.every((match: any) => !match.session.endsWith('/private-session')));
  } finally { a.close(); b.close(); off.close(); await h.close(); }
});
