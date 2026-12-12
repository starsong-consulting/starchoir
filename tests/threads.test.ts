import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/coordinator/src/store.ts';
import { Threads, ThreadError, threadKey } from '../apps/coordinator/src/threads.ts';
import { OperatorTurns } from '../apps/coordinator/src/operator-turns.ts';
import { threadCreate, threadMutation } from '../packages/protocol/src/threads.ts';

const machine = randomUUID();
const conv = (localId: string) => ({ machine, localId });
function setup(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-threads-')); const store = new Store(dir);
  t.after(() => { store.db.close(); rmSync(dir, { recursive: true, force: true }); });
  return { store, threads: new Threads(store) };
}
const plan = (threads: Threads, id: string, parent: string, extra: Partial<Parameters<Threads['plan']>[0]> = {}) => threads.plan({ id, machine, parentMachine: machine, parentLocalId: parent, title: null, forkPoint: null, creator: 'operator', creatorMachine: null, creatorLocalId: null, brief: null, model: null, user: null, ...extra });

test('a registered launch becomes a thread record and keeps its first message until delivered', t => {
  const { threads } = setup(t);
  const id = randomUUID(); plan(threads, id, 'root', { title: 'Flaky test', forkPoint: 'e1', brief: 'Why does it fail?', creator: 'agent', creatorMachine: machine, creatorLocalId: 'root' });
  assert.equal(threads.starting(conv('root'), 0), 1);
  const owed = threads.applyLaunch(id, conv('child'));
  assert.equal(owed?.brief, 'Why does it fail?');
  assert.deepEqual(threads.snapshot().get(threadKey(conv('child'))), { parent: conv('root'), title: 'Flaky test', forkPoint: 'e1', creator: 'agent', createdBy: conv('root'), archived: false, createdAt: owed!.created });
  assert.equal(threads.starting(conv('root'), 0), 0);
  // A reconnect before delivery offers the message again without touching the record.
  threads.rename(conv('child'), 'Renamed');
  assert.equal(threads.applyLaunch(id, conv('child'))?.brief, 'Why does it fail?');
  assert.equal(threads.get(conv('child'))?.title, 'Renamed');
  threads.delivered(id);
  assert.equal(threads.applyLaunch(id, conv('child')), undefined);
  // Without a brief nothing is owed, and a launch never makes a conversation its own thread.
  const plain = randomUUID(); plan(threads, plain, 'root', { ephemeral: true });
  assert.equal(threads.applyLaunch(plain, conv('second')), undefined);
  assert.equal(threads.info(threads.get(conv('second'))!).ephemeral, true);
  assert.deepEqual(threads.children(conv('root')).map(row => row.localId).sort(), ['child', 'second']);
  const self = randomUUID(); plan(threads, self, 'root');
  threads.applyLaunch(self, conv('root'));
  assert.equal(threads.parent(conv('root')), undefined);
});

test('reparenting prevents loops, detaching keeps the record, and deletion hands threads up', t => {
  const { threads } = setup(t);
  threads.setParent(conv('b'), conv('a')); threads.setParent(conv('c'), conv('b')); threads.setParent(conv('d'), conv('c'));
  assert.deepEqual(threads.lineage(conv('d')).map(row => row.localId), ['d', 'c', 'b', 'a']);
  assert.equal(threads.root(conv('d')).localId, 'a'); assert.equal(threads.depth(conv('d')), 3);
  assert.deepEqual(threads.descendants(conv('a')).map(row => row.localId), ['b', 'c', 'd']);
  for (const [child, parent] of [['a', 'a'], ['a', 'd'], ['b', 'c']]) assert.throws(() => threads.setParent(conv(child), conv(parent)), (error: unknown) => error instanceof ThreadError && error.status === 409);
  assert.equal(threads.parent(conv('a')), undefined);
  // A moved session keeps its own threads.
  threads.setParent(conv('c'), conv('a'));
  assert.deepEqual(threads.lineage(conv('d')).map(row => row.localId), ['d', 'c', 'a']);
  threads.rename(conv('c'), 'Topic'); threads.archive(conv('c'), true);
  threads.setParent(conv('c'), null);
  assert.deepEqual(threads.snapshot().get(threadKey(conv('c'))), { title: 'Topic', creator: 'operator', archived: true, createdAt: threads.get(conv('c'))!.created });
  threads.archive(conv('c'), false); threads.setParent(conv('c'), conv('b'));
  threads.forget(conv('c'));
  assert.equal(threads.get(conv('c')), undefined);
  assert.deepEqual(threads.parent(conv('d')), conv('b'));
});

test('a replacement conversation takes the place of a thread; a root keeps its family', t => {
  const { threads } = setup(t);
  threads.setParent(conv('old'), conv('root')); threads.rename(conv('old'), 'Flaky test'); threads.setParent(conv('grandchild'), conv('old'));
  assert.equal(threads.replace(conv('old'), conv('new')), true);
  assert.deepEqual(threads.parent(conv('new')), conv('root')); assert.equal(threads.get(conv('new'))!.title, 'Flaky test'); assert.equal(threads.get(conv('new'))!.archived, 0);
  assert.deepEqual(threads.children(conv('new')).map(row => row.localId), ['grandchild']); assert.equal(threads.get(conv('old'))!.archived, 1);
  assert.equal(threads.replace(conv('root'), conv('fresh-root')), false);
  assert.equal(threads.get(conv('fresh-root')), undefined); assert.deepEqual(threads.children(conv('root')).map(row => row.localId).sort(), ['new', 'old']);
  threads.rename(conv('root'), 'Release'); threads.report(conv('root'), 'report', 11, 'ready');
  assert.equal(threads.replace(conv('root'), conv('switched'), true), true);
  assert.deepEqual(threads.parent(conv('new')), conv('switched'));
  assert.equal(threads.get(conv('switched'))?.title, 'Release');
  assert.equal(threads.get(conv('switched'))?.reportExcerpt, 'ready');
});

test('the latest report replaces the previous one and is unseen until opened', t => {
  const { threads } = setup(t);
  threads.setParent(conv('child'), conv('root'));
  threads.report(conv('child'), 'r1', 10, 'first'); threads.seen(conv('child'));
  assert.equal(threads.snapshot().get(threadKey(conv('child')))?.report?.seen, true);
  threads.report(conv('child'), 'r2', 20, `second\n\tline ${'x'.repeat(300)}`);
  const report = threads.snapshot().get(threadKey(conv('child')))!.report!;
  assert.deepEqual({ id: report.id, at: report.at, seen: report.seen, length: report.excerpt.length, start: report.excerpt.slice(0, 12) }, { id: 'r2', at: 20, seen: false, length: 200, start: 'second line ' });
});

test('operator turns are tracked for any session', t => {
  const { store } = setup(t); const turns = new OperatorTurns(store);
  turns.accepted('c1', 's1', 'admin', 5, 'start a thread about the upload test');
  assert.equal(turns.current('s1', { state: 'working' }), undefined);
  turns.settled('c1', 's1', true);
  assert.deepEqual(turns.current('s1', { state: 'working', activeTurnId: 't1' }), { at: 5, user: 'admin', excerpt: 'start a thread about the upload test' });
  turns.observe('s1', { state: 'working', activeTurnId: 't1' }); turns.observe('s1', { state: 'idle' });
  assert.equal(turns.current('s1', { state: 'working', activeTurnId: 't2' }), undefined);
});

test('thread request schemas', () => {
  const id = randomUUID();
  assert.equal(threadCreate.safeParse({ id, session: 's', mode: 'brief' }).success, false);
  assert.equal(threadCreate.safeParse({ id, session: 's', mode: 'brief', brief: 'Look into it', harness: 'claude', model: 'anthropic/claude' }).success, true);
  assert.equal(threadCreate.safeParse({ id, session: 's', mode: 'fork', at: 'entry-1', marker: 'row 1' }).success, true);
  assert.equal(threadCreate.safeParse({ id, session: 's', mode: 'fork', at: 'bad entry' }).success, false);
  assert.equal(threadMutation.safeParse({ action: 'move', session: 's', parent: null }).success, true);
  assert.equal(threadMutation.safeParse({ action: 'rename', session: 's', title: '  ' }).success, false);
});
