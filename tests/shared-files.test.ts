import test from 'node:test';
import assert from 'node:assert/strict';
import type { ContentEntry } from '../packages/protocol/src/index.ts';
import { sharedPaths } from '../apps/web/src/SharedFiles.tsx';
import { arrangeShares, mergeShares, orderCaption, parseShareView, rowShares, uniqueShares, type Share, type ShareView } from '../apps/web/src/shared-items.ts';

test('gallery collects distinct local message links, media, and external links, excluding code and tool output', () => {
  const entries = [
    { row: { kind: 'message', text: '[Report](</tmp/a b.pdf>) ![chart](/tmp/chart.png) [again](/tmp/chart.png#page) [folder](/tmp/gallery/) `[skip](/tmp/skipped)` [Docs](https://example.org/docs) [Bad](javascript:alert(1))' } },
    { row: { kind: 'tool', output: '[private](/tmp/private)' } },
  ] as ContentEntry[];
  assert.deepEqual(sharedPaths(entries), ['/tmp/a b.pdf', '/tmp/chart.png', '/tmp/gallery/']);
  const shares = rowShares(entries.map((entry, index) => ({ ...entry, at: 5, row: { ...entry.row, id: `m${index}`, role: 'assistant' } })) as ContentEntry[]);
  assert.deepEqual(shares.files.map(share => [share.key, share.at, share.entryId, share.origin]), [['/tmp/a b.pdf', 5, 'm0', 'assistant'], ['/tmp/chart.png', 5, 'm0', 'assistant'], ['/tmp/gallery/', 5, 'm0', 'assistant']]);
  assert.deepEqual(shares.links.map(share => [share.key, share.label, share.host]), [['https://example.org/docs', 'Docs', 'example.org']]);
  assert.match(shares.files[0].excerpt!, /^Report chart again folder /);
});

const at = (day: number, hour: number, minute = 0) => new Date(2026, 0, day, hour, minute).getTime();
const view = (group: ShareView['group'], sort: ShareView['sort'], reversed = false) => ({ group, sort, reverse: { time: false, name: false, type: false, [sort]: reversed } });
const outline = (shares: Share[], ...args: Parameters<typeof view>) => arrangeShares(shares, view(...args)).map(group => `${group.kind}${group.label ? ` ${group.label}` : ''}: ${group.items.map(item => item.key.split('/').at(-1)).join(' ')}`);

test('shares from loaded rows and the coordinator merge without duplicates', () => {
  const live: Share[] = [{ key: '/r/a.md', at: 10, entryId: 'm1', origin: 'assistant', excerpt: 'Here' }, { key: '/r/b.md', at: 20, entryId: 'live-id', origin: 'user' }];
  const merged = mergeShares(live, [
    { key: '/r/a.md', at: 10, entryId: 'm1', origin: 'message' },
    { key: '/r/b.md', at: 20, entryId: 'replayed-id', origin: 'message', excerpt: 'Take b' },
    { key: '/r/a.md', at: 30, entryId: 'm3', origin: 'message' },
    { key: '/r/a.md', at: 10, entryId: 't1', origin: 'tool' },
    { key: '/r/a.md', at: 40, origin: 'tool' }, { key: '/r/a.md', at: 41, origin: 'tool' },
  ]);
  assert.deepEqual(merged.map(share => [share.key, share.at, share.entryId, share.origin]), [
    ['/r/a.md', 10, 'm1', 'assistant'], ['/r/b.md', 20, 'live-id', 'user'], ['/r/a.md', 30, 'm3', 'message'], ['/r/a.md', 10, 't1', 'tool'], ['/r/a.md', 41, undefined, 'tool'],
  ]);
  assert.equal(merged[1].excerpt, 'Take b', 'the replayed copy of a live row fills in what the row lacks');
  assert.deepEqual(uniqueShares(merged).map(share => [share.key, share.at]), [['/r/a.md', 41], ['/r/b.md', 20]]);
  assert.deepEqual(mergeShares([{ key: '/r/c.md', at: 1, entryId: 'm9', origin: 'message' }], [{ key: '/r/c.md', at: 1, entryId: 'm9', origin: 'user' }])[0].origin, 'user');
});

test('shares group by message with tool writes in runs, and by type, day or not at all, in the chosen direction', () => {
  const shares: Share[] = [
    { key: '/r/b.mp3', at: at(5, 9), entryId: 'm1', origin: 'assistant', excerpt: 'Two takes' }, { key: '/r/a.mp3', at: at(5, 9), entryId: 'm1', origin: 'assistant', excerpt: 'Two takes' },
    { key: '/r/notes.md', at: at(5, 10), entryId: 't1', origin: 'tool' }, { key: '/r/z.ts', at: at(5, 10, 5), entryId: 't2', origin: 'tool' }, { key: '/r/notes.md', at: at(5, 10, 6), entryId: 't3', origin: 'tool' },
    { key: '/r/late.md', at: at(5, 11), entryId: 't4', origin: 'tool' },
    { key: '/r/a.mp3', at: at(6, 8), entryId: 'm2', origin: 'user' }, { key: '/r/Makefile', at: at(6, 8, 1), entryId: 't5', origin: 'tool' },
  ];
  const byMessage = arrangeShares(shares, view('message', 'time'));
  assert.deepEqual(byMessage.map(group => [group.kind, group.entryId, group.items.map(item => item.key.split('/').at(-1))]), [
    ['tools', undefined, ['Makefile']], ['message', 'm2', ['a.mp3']], ['tools', undefined, ['late.md']], ['tools', undefined, ['notes.md', 'z.ts']], ['message', 'm1', ['a.mp3', 'b.mp3']],
  ]);
  assert.equal(byMessage[4].excerpt, 'Two takes'); assert.equal(byMessage[3].at, at(5, 10, 6)); assert.equal(byMessage[3].items[0].entryId, 't3', 'a run keeps the last write of a file');
  assert.equal(uniqueShares(shares).length, 6, 'a file in several groups counts once');
  assert.deepEqual(outline(shares, 'message', 'time', true), ['message: b.mp3 a.mp3', 'tools: z.ts notes.md', 'tools: late.md', 'message: a.mp3', 'tools: Makefile']);
  assert.deepEqual(outline(shares, 'message', 'name', true).slice(-2), ['tools: z.ts notes.md', 'message: b.mp3 a.mp3'], 'groups stay newest first when the items sort by name');
  assert.deepEqual(outline(shares, 'type', 'time'), ['type .md: late.md notes.md', 'type .mp3: a.mp3 b.mp3', 'type .ts: z.ts', 'type No extension: Makefile']);
  assert.deepEqual(outline(shares, 'type', 'type', true), ['type No extension: Makefile', 'type .ts: z.ts', 'type .mp3: b.mp3 a.mp3', 'type .md: notes.md late.md']);
  assert.deepEqual(outline(shares, 'day', 'name'), ['day: a.mp3 Makefile', 'day: b.mp3 late.md notes.md z.ts']);
  assert.deepEqual(outline(shares, 'day', 'time', true), ['day: b.mp3 z.ts notes.md late.md', 'day: a.mp3 Makefile']);
  assert.deepEqual(outline(shares, 'none', 'name', true), ['all: z.ts notes.md Makefile late.md b.mp3 a.mp3']);
  assert.deepEqual(outline(shares, 'none', 'time'), ['all: Makefile a.mp3 late.md notes.md z.ts b.mp3']);
  assert.deepEqual(arrangeShares([], view('none', 'time')), []);
  assert.equal(orderCaption(view('message', 'name', true)), 'Z to A, newest messages first'); assert.equal(orderCaption(view('type', 'time', true)), 'Oldest first, types A to Z'); assert.equal(orderCaption(view('day', 'time')), 'Newest first');
  assert.deepEqual(parseShareView('{"group":"day","sort":"bogus","reverse":{"name":true},"lists":{"media":true}}'), { group: 'day', sort: 'time', reverse: { time: false, name: true, type: false }, lists: { media: true, files: true } });
  assert.deepEqual(parseShareView('not json'), { group: 'message', sort: 'time', reverse: { time: false, name: false, type: false }, lists: { media: false, files: true } });
});
