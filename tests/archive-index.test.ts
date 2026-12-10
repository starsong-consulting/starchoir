import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../apps/coordinator/src/store.ts';
import { ArchiveIndex } from '../apps/coordinator/src/archive-index.ts';

const summary = { localId: 'session-a', cwd: '/project', state: 'idle' as const, pending: false };
test('archive index searches complete offline histories, updates rows and removes deleted content', () => {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-archive-index-')); const store = new Store(dir);
  try {
    const index = new ArchiveIndex(store); const row = { id: 'message-a', kind: 'message' as const, role: 'user' as const, text: 'Investigate Tilemaker reproducibility', state: 'complete' as const, truncated: false };
    index.index('machine-a', 'session-a', [{ at: 10, row }]); index.complete('machine-a', 'session-a');
    const sessions = [{ id: 'machine-a/session-a', machine: 'machine-a', localId: 'session-a', summary }];
    assert.equal(index.isComplete('machine-a', 'session-a'), true);
    assert.equal(index.search('tilemaker project', sessions, new Map()).length, 1);
    assert.equal(index.search('absent', sessions, new Map()).length, 0);
    index.index('machine-a', 'session-a', [{ at: 20, row: { ...row, text: 'Updated archive record' } }]);
    assert.equal(index.search('tilemaker', sessions, new Map()).length, 0);
    assert.equal(index.isComplete('machine-a', 'session-a'), true);
    store.db.prepare('DELETE FROM archive_search_rows WHERE machine=? AND localId=?').run('machine-a', 'session-a');
    assert.equal(index.search('updated archive', sessions, new Map()).length, 0);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('replayed history re-keys live rows instead of copying them, and old copies are dropped once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-archive-index-')); const store = new Store(dir);
  const message = (id: string, text: string) => ({ id, kind: 'message' as const, role: 'assistant' as const, text, state: 'complete' as const, truncated: false });
  const rows = () => store.db.prepare("SELECT entryId,at,body FROM archive_search_rows WHERE localId='agy' ORDER BY at, entryId").all().map(row => [row.entryId, row.at, row.body]);
  try {
    // Two old copies from before the fix: a live row and its replay under a stable ID, dated at the reload.
    store.db.prepare("INSERT INTO archive_search_rows(machine,localId,entryId,at,source,body) VALUES('m','agy','live-old',5,'message','Before the fix'),('m','agy','history/0',900,'message','Before the fix')").run();
    const index = new ArchiveIndex(store);
    assert.deepEqual(rows(), [['history/0', 5, 'Before the fix']]);
    index.index('m', 'agy', [{ at: 10, row: message('live-1', 'ok') }, { at: 20, row: message('live-2', 'Checked both PRs') }, { at: 30, row: message('live-3', 'ok') }]);
    index.index('m', 'agy', [{ at: 1000, row: message('history/1', 'ok'), history: true }, { at: 1000, row: message('history/2', 'Checked both PRs'), history: true }, { at: 1000, row: message('history/3', 'ok'), history: true }, { at: 1000, row: message('history/4', 'Only in the replay'), history: true }]);
    assert.deepEqual(rows(), [['history/0', 5, 'Before the fix'], ['history/1', 10, 'ok'], ['history/2', 20, 'Checked both PRs'], ['history/3', 30, 'ok'], ['history/4', 1000, 'Only in the replay']]);
    index.index('m', 'agy', [{ at: 2000, row: message('history/1', 'ok'), history: true }]);
    assert.deepEqual(rows()[1], ['history/1', 10, 'ok'], 'a second replay keeps the stable row and its time');
    new ArchiveIndex(store); assert.equal(rows().length, 5, 'the cleanup runs once');
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
