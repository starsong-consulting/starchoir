import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';

test('a popped-out preview reaches only the window opened for it, once, and that window can hand it back', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/m%2Fr%2Fl' });
  const original = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  const { popOut, receivePopout, canPopIn } = await import('../apps/web/src/popout.ts');
  const { readTabWorkspace } = await import('../apps/web/src/workspace-memory.ts');
  const preview = { id: 'preview-3', session: 'm/r/l', kind: 'file' as const, path: '/work/render.png', minimized: true, mini: false, expanded: false };
  const opened: string[] = [];
  dom.window.open = ((url: string) => { opened.push(url); return {} as Window; }) as typeof dom.window.open;
  try {
    assert.equal(popOut('/s/m%2Fr%2Fl', preview), true);
    assert.equal(opened.length, 1);
    const target = new URL(opened[0], 'https://coordinator.example');
    assert.equal(target.pathname, '/s/m%2Fr%2Fl');
    const id = target.searchParams.get('popout')!;
    assert.ok(dom.window.localStorage.getItem(`starchoir-pane-popout:${id}`));

    // The new window: the address is cleaned, the handoff consumed, and only the preview is open.
    dom.reconfigure({ url: `https://coordinator.example${opened[0]}` });
    receivePopout();
    assert.equal(dom.window.location.search, '');
    assert.equal(dom.window.localStorage.getItem(`starchoir-pane-popout:${id}`), null);
    const workspace = readTabWorkspace()!;
    assert.equal(workspace.mainClosed, true);
    assert.equal(workspace.focus, 'preview-3');
    assert.deepEqual(workspace.previews.map(item => [item.path, item.minimized]), [['/work/render.png', false]]);
    // Without its opener the window cannot hand the pane back.
    assert.equal(canPopIn(), false);

    // A pasted address with a used or unknown handoff opens nothing extra.
    dom.window.sessionStorage.clear();
    dom.reconfigure({ url: `https://coordinator.example${opened[0]}` });
    receivePopout();
    assert.equal(readTabWorkspace(), undefined);
  } finally { Object.assign(globalThis, original); dom.window.close(); }
});
