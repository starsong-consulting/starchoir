import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { Store } from '../apps/coordinator/src/store.ts';
import { WrittenFiles, toolFiles } from '../apps/coordinator/src/written-files.ts';
import { ArchiveIndex } from '../apps/coordinator/src/archive-index.ts';
import type { ContentRow } from '../packages/protocol/src/index.ts';
import { temp } from '../packages/test-fixtures/fakes.ts';

test('write and edit tools across harnesses yield absolute file paths', () => {
  const ok = (name: string, input: string, cwd?: string) => toolFiles({ name, input, state: 'success' }, cwd);
  assert.deepEqual(ok('Write', '{"file_path":"/home/t/report.md","content":"# Hello \\"x\\"'), ['/home/t/report.md'], 'a truncated Claude preview still yields its path');
  assert.deepEqual(ok('NotebookEdit', '{"notebook_path":"/w/a b.ipynb"}'), ['/w/a b.ipynb']);
  assert.deepEqual(ok('edit', '{"files":[{"path":"src/a.ts","kind":"update"},{"path":"./b.ts"}]}', '/repo/'), ['/repo/src/a.ts', '/repo/b.ts'], 'Codex reports paths relative to the session directory');
  assert.deepEqual(ok('write', '{"path":"C:\\\\Users\\\\T\\\\x.txt"}'), ['C:/Users/T/x.txt']);
  assert.deepEqual(ok('edit', '{"path":"relative.txt"}'), [], 'a relative path without a directory is dropped');
  assert.deepEqual(ok('Read', '{"file_path":"/etc/hosts"}'), [], 'reads are not writes');
  assert.deepEqual(toolFiles({ name: 'Write', input: '{"file_path":"/x"}', state: 'error' }), []);
});

test('written files are kept per conversation, newest first, every one of them, in pages', () => {
  const dir = temp(); const store = new Store(dir);
  try {
    const files = new WrittenFiles(store);
    files.record('m', 'a', ['/w/one', '/w/two'], 1); files.record('m', 'a', ['/w/one'], 5); files.record('m', 'b', ['/w/other'], 2);
    assert.deepEqual(files.list('m', 'a').map(file => file.path), ['/w/one', '/w/two']);
    files.record('m', 'a', Array.from({ length: 510 }, (_, index) => `/w/many-${index}`), 10);
    assert.equal(files.list('m', 'a').length, 512); assert.deepEqual(files.list('m', 'b').map(file => file.path), ['/w/other']);
    const first = files.page('m', 'a', undefined, 0), last = files.page('m', 'a', undefined, 400);
    assert.equal(first.files.length, 200); assert.equal(first.next, 200);
    assert.equal(last.files.length, 112); assert.equal(last.next, null); assert.deepEqual(last.files.slice(-2).map(file => file.path), ['/w/one', '/w/two']);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('the whole archived transcript contributes linked and written files with their entry and origin', () => {
  const dir = temp(); const store = new Store(dir);
  try {
    const files = new WrittenFiles(store); const archive = new ArchiveIndex(store);
    const message = (id: string, at: number, text: string, role = 'assistant'): { at: number; row: ContentRow } => ({ at, row: { id, kind: 'message', role, text } as ContentRow });
    const write = (id: string, at: number, path: string): { at: number; row: ContentRow } => ({ at, row: { id, kind: 'tool', name: 'Write', input: JSON.stringify({ file_path: path }), output: 'ok', details: '', state: 'success', truncated: false } as ContentRow });
    archive.index('m', 'a', [
      message('1', 1, 'Takes: [v1](</r/take one.mp3>), [v2](/r/take-2.mp3#t=3) and [site](https://example.com).\n```\n[not](/r/code.md)\n```'),
      message('2', 2, '[lyrics](file:///r/lyrics.md) [rel](notes.md)', 'user'),
      write('3', 3, 'src/out.ts'),
      { at: 4, row: { id: '4', kind: 'tool', name: 'Read', input: '{"file_path":"/etc/hosts"}', output: '', details: '', state: 'success', truncated: false } as ContentRow },
      message('5', 5, 'Again: [v1](</r/take one.mp3>)'), write('6', 6, '/r/old.md'), write('7', 7, '/r/old.md'),
    ]);
    store.db.prepare("UPDATE archive_search_rows SET role=NULL WHERE entryId='5'").run();
    files.record('m', 'a', ['/r/take one.mp3'], 9); files.record('m', 'a', ['/repo/src/out.ts'], 8, '3'); files.record('m', 'a', ['/r/old.md'], 10); files.record('m', 'a', ['/r/live.md'], 11, 'live');
    assert.deepEqual(files.list('m', 'a', '/repo').map(file => [file.path, file.at, file.entryId, file.origin]), [
      ['/r/live.md', 11, 'live', 'tool'],
      ['/r/old.md', 10, '7', 'tool'],
      ['/r/take one.mp3', 9, undefined, 'tool'],
      ['/repo/src/out.ts', 8, '3', 'tool'],
      ['/r/old.md', 6, '6', 'tool'],
      ['/r/take one.mp3', 5, '5', 'message'],
      ['/r/lyrics.md', 2, '2', 'user'],
      ['/r/take one.mp3', 1, '1', 'assistant'], ['/r/take-2.mp3', 1, '1', 'assistant'],
    ]);
    assert.equal(files.list('m', 'a').find(file => file.entryId === '1')?.excerpt, 'Takes: v1, v2 and site.');
    archive.index('m', 'a', [message('5', 5, 'Again: [v1](</r/take one.mp3>)')]);
    assert.equal(files.list('m', 'a').find(file => file.entryId === '5')?.origin, 'assistant', 'indexing a known row again fills in its role');
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
