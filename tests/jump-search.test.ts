import test from 'node:test';
import assert from 'node:assert/strict';
import { jumpConversations, jumpSessions, shortJumpId } from '../apps/web/src/jump-search.ts';
const rows = [
  { id: 'coordinator', machine: 'mono', summary: { name: 'Starchoir', cwd: '/home/alex/src/starchoir' }, activity: [{ text: 'secret conversation contents' }] },
  { id: 'mail', machine: 'sky', summary: { name: 'Mail service', cwd: '/srv/stoneway' }, activity: [] },
  { id: 'accent', machine: 'sky', summary: { name: 'Café settings', cwd: '/work/cafe' }, activity: [] },
];
const label = (id: string) => id === 'mono' ? 'Workstation WSL' : 'Sparrow';
const ids = (query: string) => jumpSessions(rows, query, label).map(row => row.id);
test('jump search matches titles, directories, machine labels and IDs without searching contents', () => {
  assert.deepEqual(ids('strchr'), ['coordinator']);
  assert.deepEqual(ids('stnwy'), ['mail']);
  assert.deepEqual(ids('wkstn strchr'), ['coordinator']);
  assert.deepEqual(ids('SPARROW cafe'), ['accent']);
  assert.deepEqual(ids('café'), ['accent']);
  assert.deepEqual(ids('secret'), []);
  assert.deepEqual(ids('no-match'), []);
  assert.deepEqual(ids('  '), rows.map(row => row.id));
});
test('exact matches rank above fuzzy ones and ties preserve sidebar recency', () => {
  const candidates = ['Foobar', 'Far out object bar', 'Foobar'].map((name, i) => ({ id: i, machine: 'm', summary: { name, cwd: '/work' } }));
  assert.deepEqual(jumpSessions(candidates, 'foobar', () => '').map(row => row.id), [0, 2, 1]);
  assert.deepEqual(jumpSessions(candidates, 'zz', () => ''), []);
});

test('Jump matches case-insensitive conversation, runtime and full-ID fragments with AND filters', () => {
  const row = { id: 'host/12345678-runtime/01a167e6-20a5-74d8-aaab-3a2528d85c56', localId: '01a167e6-20a5-74d8-aaab-3a2528d85c56', runtime: '12345678-runtime', machine: 'm', summary: { name: 'Server work', cwd: '/srv' } };
  for (const query of ['01a167e6', '01A167E6', 'aaab-3a25', '12345678', row.id, 'server 01a167e6']) assert.deepEqual(jumpSessions([row], query, () => 'Host'), [row]);
  assert.deepEqual(jumpSessions([row], 'missing 01a167e6', () => 'Host'), []);
  assert.deepEqual(jumpSessions([row], '016e20a', () => 'Host'), []);
});

test('Jump groups disconnected runtime history by conversation, not by title or directory', () => {
  const row = (id: string, localId: string, lastSeen: number, status = 'offline', machine = 'm') => ({ id, localId, runtime: id, lastSeen, status, machine, controllable: status === 'online', summary: { cwd: '/same', name: 'Same title' } });
  const sessions = [row('old-a', 'a', 1), row('latest-b', 'b', 30), row('live-a', 'a', 20, 'online'), row('newer-offline-a', 'a', 99), row('old-b', 'b', 10), row('other-machine', 'a', 1, 'offline', 'other')];
  assert.deepEqual(jumpConversations(sessions).map(row => row.id), ['latest-b', 'live-a', 'other-machine']);
  assert.equal(sessions.length, 6);
});

test('Jump keeps distinct connected processes visible and chooses the newest disconnected runtime otherwise', () => {
  const sessions = ['old', 'first', 'second', 'stale'].map((id, index) => ({ id, localId: 'same', runtime: id, lastSeen: index, status: index === 0 ? 'offline' : index === 3 ? 'stale' : 'online', machine: 'm', controllable: index === 1 || index === 2 }));
  assert.deepEqual(jumpConversations(sessions).map(row => row.id), ['first', 'second', 'stale']);
  assert.deepEqual(jumpConversations(sessions.map(row => ({ ...row, status: 'offline', controllable: false }))).map(row => row.id), ['stale']);
});

test('Jump identity abbreviations extend past shared prefixes', () => {
  const ids = ['12345678-one', '12345678-two'];
  assert.equal(shortJumpId(ids[0], ids), '12345678-o'); assert.equal(shortJumpId(ids[1], ids), '12345678-t');
  assert.equal(shortJumpId('short', ['short']), 'short'); assert.equal(shortJumpId('abcdefgh-unique', ['abcdefgh-unique']), 'abcdefgh');
});
