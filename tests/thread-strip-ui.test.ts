import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import type { ThreadSession } from '../apps/web/src/threads.ts';

test('the pinned family picker shows nested threads, marks the active conversation and restores keyboard focus', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const old = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  const React = await import('react');
  const { cleanup, fireEvent, render, within } = await import('@testing-library/react');
  const { ThreadStrip } = await import('../apps/web/src/ThreadStrip.tsx');
  const session = (id: string, name: string): ThreadSession => ({ id, localId: id, machine: 'm', status: 'online', controllable: true, lastSeen: 0, summary: { name, cwd: '/work' } });
  const main = session('root', 'Main'), threads = Array.from({ length: 12 }, (_, i) => session(`t${i + 1}`, `Thread ${i + 1}`));
  threads[11].thread = { parent: { machine: 'm', localId: 't1' }, creator: 'operator', createdAt: 1, archived: false };
  const selected: string[] = [], scrolled: string[] = [];
  Object.defineProperty(dom.window.HTMLElement.prototype, 'scrollIntoView', { value(this: HTMLElement) { scrolled.push(this.id); } });
  function View() {
    const [active, setActive] = React.useState(main.id);
    return React.createElement(ThreadStrip<ThreadSession>, { id: 'tab', main, threads, selected: active, placement: 'dock', activity: () => ({ kind: 'idle' }), onSelect: row => { selected.push(row.id); setActive(row.id); } });
  }
  try {
    const ui = render(React.createElement(View));
    const pane = ui.container.querySelector<HTMLDivElement>('.thread-strip-tabs')!;
    const trigger = ui.getByRole('button', { name: 'Threads' });
    assert.equal(pane.contains(trigger), false);
    Object.defineProperties(pane, { clientWidth: { value: 300 }, scrollWidth: { value: 680 } });
    assert.equal(fireEvent.wheel(pane, { deltaY: 3, deltaMode: 1 }), false); assert.equal(pane.scrollLeft, 48);
    assert.equal(fireEvent.wheel(pane, { deltaY: 25, deltaX: 35 }), true); assert.equal(pane.scrollLeft, 48);
    fireEvent.wheel(pane, { deltaY: 1000 });
    assert.equal(pane.scrollLeft, pane.scrollWidth - pane.clientWidth);
    assert.equal(fireEvent.wheel(pane, { deltaY: 25 }), true);

    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    const menu = ui.getByRole('dialog', { name: 'Threads in Main' });
    const current = within(menu).getByRole('button', { current: 'page' });
    assert.equal(dom.window.document.activeElement, current);
    const nested = within(menu).getByRole('button', { name: 'Thread 12' });
    assert.ok(within(menu).getByRole('button', { name: 'Thread 1' }).parentElement!.contains(nested));
    fireEvent.keyDown(current, { key: 'ArrowDown' }); fireEvent.keyDown(dom.window.document.activeElement!, { key: 'ArrowDown' });
    assert.equal(dom.window.document.activeElement, nested);
    fireEvent.click(nested);
    assert.deepEqual(selected, ['t12']); assert.ok(scrolled.includes('tab-t12-tab'));
    assert.equal(ui.getByRole('tab', { name: 'Thread 12', selected: true }).id, 'tab-t12-tab');
    fireEvent.click(trigger);
    assert.equal(dom.window.document.activeElement?.textContent, 'Thread 12');
    fireEvent.keyDown(dom.window.document.activeElement!, { key: 'Escape' });
    assert.equal(ui.queryByRole('dialog'), null); assert.equal(dom.window.document.activeElement, trigger);
  } finally { cleanup(); dom.window.close(); Object.assign(globalThis, old); }
});

test('the threads button is just a chevron, and New thread is in the menu it opens', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const old = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  const React = await import('react');
  const { cleanup, fireEvent, render } = await import('@testing-library/react');
  const { ThreadStrip } = await import('../apps/web/src/ThreadStrip.tsx');
  const session = (id: string, name: string): ThreadSession => ({ id, localId: id, machine: 'm', status: 'online', controllable: true, lastSeen: 0, summary: { name, cwd: '/work' } });
  try {
    let created = 0;
    const ui = render(React.createElement(ThreadStrip<ThreadSession>, { id: 'tab', main: session('root', 'Main'), threads: [session('t1', 'Thread 1')], placement: 'dock', activity: () => ({ kind: 'idle' }), onSelect: () => {}, onNew: () => { created++; } }));
    const trigger = ui.getByRole('button', { name: 'Threads' });
    assert.equal(trigger.textContent, '');
    assert.equal(ui.queryAllByRole('button', { name: 'New thread' }).length, 0);
    fireEvent.click(trigger);
    fireEvent.click(ui.getByRole('button', { name: 'New thread' }));
    assert.equal(created, 1);
    assert.equal(ui.queryByRole('dialog'), null);
  } finally { cleanup(); dom.window.close(); Object.assign(globalThis, old); }
});
