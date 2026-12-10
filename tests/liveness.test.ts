import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

test('a heartbeat left unclean by a visible page is reported on the next load; clean, hidden or old ones are not', async () => {
  const dom = new JSDOM('<!doctype html><html><body><textarea></textarea></body></html>', { url: 'https://coordinator.example/s/abcdefghijklmnopqrstuvwxyz' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLTextAreaElement: globalThis.HTMLTextAreaElement, HTMLInputElement: globalThis.HTMLInputElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLTextAreaElement: dom.window.HTMLTextAreaElement, HTMLInputElement: dom.window.HTMLInputElement });
  const { startLiveness } = await import('../apps/web/src/liveness.ts');
  const key = 'starchoir.liveness.tab';
  const beat = (change: object) => dom.window.localStorage.setItem(key, JSON.stringify({ at: Date.now() - 8000, clean: false, visible: true, typing: true, heapUsed: 300 * 1_048_576, heapLimit: 512 * 1_048_576, nodes: 9000, path: '/s/abcdefghijklmnopqrstuvwxyz', id: 'earlier', error: 'boom', ...change }));
  try {
    dom.window.sessionStorage.setItem('starchoir.tab-id', 'tab');
    assert.equal(startLiveness(), undefined, 'a first load has nothing to compare');
    beat({});
    assert.deepEqual(startLiveness(), { kind: 'unclean-exit', ago: 8, typing: true, heapUsedMb: 300, heapLimitMb: 512, nodes: 9000, path: '/s/…', error: 'boom' });
    for (const change of [{ clean: true }, { visible: false }, { at: Date.now() - 10 * 60_000 }]) { beat(change); assert.equal(startLiveness(), undefined, JSON.stringify(change)); }
    assert.equal(JSON.parse(dom.window.localStorage.getItem(key)!).clean, false, 'this load is the new heartbeat');
  } finally { Object.assign(globalThis, original); dom.window.close(); }
});
