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
  const { ThreadMenu } = await import('../apps/web/src/ThreadStrip.tsx');
  const session = (id: string, name: string): ThreadSession => ({ id, localId: id, machine: 'm', status: 'online', controllable: true, lastSeen: 0, summary: { name, cwd: '/work' } });
  const main = session('root', 'Main'), threads = Array.from({ length: 12 }, (_, i) => session(`t${i + 1}`, `Thread ${i + 1}`));
  threads[11].thread = { parent: { machine: 'm', localId: 't1' }, creator: 'operator', createdAt: 1, archived: false };
  const selected: string[] = [];
  function View() {
    const [active, setActive] = React.useState(main.id);
    return React.createElement(ThreadMenu<ThreadSession>, { main, threads, selected: active, activity: () => ({ kind: 'idle' }), onSelect: row => { selected.push(row.id); setActive(row.id); } });
  }
  try {
    const ui = render(React.createElement('div', null,
      React.createElement('button', null, 'Other pane'),
      React.createElement('div', { className: 'workspace-pane-body' }, React.createElement(View))));
    const trigger = ui.getByRole('button', { name: 'Threads' });
    const pane = trigger.closest<HTMLElement>('.workspace-pane-body')!;
    pane.getBoundingClientRect = () => new dom.window.DOMRect(640, 50, 520, 600);
    trigger.getBoundingClientRect = () => new dom.window.DOMRect(1090, 610, 28, 28);
    assert.equal(ui.queryByRole('tablist'), null);

    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    const menu = ui.getByRole('dialog', { name: 'Threads in Main' });
    assert.equal(menu.parentElement, pane);
    assert.equal(menu.style.getPropertyValue('--anchor-bottom'), '40px');
    assert.equal(menu.style.getPropertyValue('--anchor-end'), '42px');
    const current = within(menu).getByRole('button', { current: 'page' });
    assert.equal(dom.window.document.activeElement, current);
    const nested = within(menu).getByRole('button', { name: 'Thread 12' });
    assert.ok(within(menu).getByRole('button', { name: 'Thread 1' }).parentElement!.contains(nested));
    fireEvent.keyDown(current, { key: 'ArrowDown' }); fireEvent.keyDown(dom.window.document.activeElement!, { key: 'ArrowDown' });
    assert.equal(dom.window.document.activeElement, nested);
    fireEvent.click(nested);
    assert.deepEqual(selected, ['t12']);
    fireEvent.click(trigger);
    assert.equal(dom.window.document.activeElement, ui.getByRole('button', { name: 'Thread 12', current: 'page' }));
    const search = ui.getByRole('searchbox');
    fireEvent.change(search, { target: { value: '12' } });
    assert.ok(ui.getByRole('button', { name: 'Thread 1' })); assert.equal(ui.queryByRole('button', { name: 'Thread 2' }), null);
    fireEvent.change(search, { target: { value: 'absent' } }); assert.ok(ui.getByText('No matching threads'));
    search.focus();
    fireEvent.keyDown(dom.window.document.activeElement!, { key: 'Escape' });
    assert.equal(ui.queryByRole('dialog'), null); assert.equal(dom.window.document.activeElement, trigger);
    fireEvent.click(trigger);
    const other = ui.getByRole('button', { name: 'Other pane' });
    fireEvent.pointerDown(other); other.focus();
    assert.equal(ui.queryByRole('dialog'), null); assert.equal(dom.window.document.activeElement, other);
  } finally { cleanup(); dom.window.close(); Object.assign(globalThis, old); }
});

test('the compact thread switcher keeps New thread inside the menu', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const old = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  const React = await import('react');
  const { cleanup, fireEvent, render } = await import('@testing-library/react');
  const { ThreadMenu } = await import('../apps/web/src/ThreadStrip.tsx');
  const session = (id: string, name: string): ThreadSession => ({ id, localId: id, machine: 'm', status: 'online', controllable: true, lastSeen: 0, summary: { name, cwd: '/work' } });
  try {
    let created = 0;
    const ui = render(React.createElement(ThreadMenu<ThreadSession>, { selected: 'root', main: session('root', 'Main'), threads: [session('t1', 'Thread 1')], activity: () => ({ kind: 'idle' }), onSelect: () => {}, onNew: () => { created++; } }));
    const trigger = ui.getByRole('button', { name: 'Threads' });
    assert.equal(trigger.textContent, '');
    assert.equal(ui.queryAllByRole('button', { name: 'New thread' }).length, 0);
    fireEvent.click(trigger);
    fireEvent.click(ui.getByRole('button', { name: 'New thread' }));
    assert.equal(created, 1);
    assert.equal(ui.queryByRole('dialog'), null);
  } finally { cleanup(); dom.window.close(); Object.assign(globalThis, old); }
});
