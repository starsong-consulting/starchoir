import test from 'node:test';
import assert from 'node:assert/strict';
import { ToolDetailRelay } from '../apps/coordinator/src/tool-details.ts';
import { ToolSearchRelay } from '../apps/coordinator/src/tool-search.ts';

test('tool detail and search replies are bound to their session and requested row', async () => {
  const frames: any[] = []; const ws = { bufferedAmount: 0, send: (body: string, callback: (error?: Error) => void) => { frames.push(JSON.parse(body)); callback(); } } as any;
  const id = 'a'.repeat(64); const other = 'b'.repeat(64);
  const row = (id: string) => ({ id, kind: 'tool' as const, name: 'bash', input: 'input', output: 'output', details: '', state: 'success' as const, truncated: false });
  const detail = new ToolDetailRelay(); const result = detail.request('session-a', ws, id); const frame = frames[0];
  assert.throws(() => detail.response('session-b', frame.id, row(id))); assert.throws(() => detail.response('session-a', frame.id, row(other)));
  detail.response('session-a', frame.id, row(id)); assert.equal((await result)?.output, 'output');
  const search = new ToolSearchRelay(); const found = search.request('session-a', ws, [id], ['needle'], ['needle']); const searchFrame = frames[1];
  assert.throws(() => search.response('session-b', ws, searchFrame.id, { rowId: id, excerpt: 'needle' })); assert.throws(() => search.response('session-a', ws, searchFrame.id, { rowId: other, excerpt: 'needle' }));
  search.response('session-a', ws, searchFrame.id, { rowId: id, excerpt: 'needle' }); assert.equal((await found)?.match?.rowId, id);
  const pending = search.request('session-a', ws, [id], [], ['needle']); search.disconnect('session-a'); assert.equal(await pending, undefined);
});
