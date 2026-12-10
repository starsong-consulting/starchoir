import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import type { Link, LinksOverview } from '../packages/protocol/src/links.ts';

const mail: Link = { id: '11111111-1111-4111-8111-111111111111', name: 'Agent Mail', icon: '', url: 'http://127.0.0.1:8025/', remoteUrl: 'https://mail.example.net/', position: 0, revision: 1 };

// One window for the whole file, never restored: React binds its event handling to the first document it
// renders into, and jsdom still delivers document events to it after the last test has returned.
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example', pretendToBeVisual: true });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
dom.window.confirm = () => true;

test('the links panel adds, validates and reorders links, and the menu opens them in a new tab', async () => {
  const server: LinksOverview = { links: [mail] };
  const posts: Record<string, any>[] = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const reply = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response;
    if (init?.method !== 'POST') return reply(server);
    const body = JSON.parse(String(init.body)); posts.push(body);
    if (body.action === 'save') { const { action: _action, ...fields } = body; server.links = [...server.links.filter(link => link.id !== body.id), { ...fields, position: server.links.length, revision: body.revision + 1 }]; }
    if (body.action === 'reorder') server.links = body.ids.map((id: string, position: number) => ({ ...server.links.find(link => link.id === id)!, position }));
    if (body.action === 'delete') server.links = server.links.filter(link => link.id !== body.id);
    return reply(server);
  }) as typeof fetch;
  const React = await import('react'); const { render, fireEvent, cleanup, waitFor } = await import('@testing-library/react');
  const { LinksPanel } = await import('../apps/web/src/LinksPanel.tsx'); const { LinksMenu } = await import('../apps/web/src/LinksMenu.tsx');
  const names = (list: HTMLElement) => [...list.querySelectorAll('.workflow-row-title strong')].map(node => node.textContent);
  try {
    const ui = render(React.createElement(LinksPanel));
    assert.deepEqual(names(await ui.findByRole('list', { name: 'Links' })), ['Agent Mail']);

    fireEvent.click(ui.getByRole('button', { name: 'Add link' }));
    fireEvent.change(ui.getByLabelText(/^Name/), { target: { value: 'Dev Server' } });
    fireEvent.change(ui.getByLabelText(/^URL(?! from)/), { target: { value: 'ftp://files.example' } });
    fireEvent.click(ui.getByRole('button', { name: 'Save link' }));
    assert.equal((await ui.findByRole('alert')).textContent, 'Enter an http or https URL without credentials.');
    assert.equal(posts.length, 0, 'an invalid link is not sent');

    fireEvent.change(ui.getByLabelText(/^URL(?! from)/), { target: { value: 'http://localhost:3000/app' } });
    fireEvent.click(ui.getByRole('button', { name: 'Save link' }));
    await waitFor(() => assert.deepEqual(names(ui.getByRole('list', { name: 'Links' })), ['Agent Mail', 'Dev Server']));
    const { id, ...saved } = posts[0];
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(saved, { action: 'save', revision: 0, name: 'Dev Server', icon: '', url: 'http://localhost:3000/app', remoteUrl: '' });

    fireEvent.click(ui.getByRole('button', { name: 'Move Dev Server up' }));
    await waitFor(() => assert.deepEqual(names(ui.getByRole('list', { name: 'Links' })), ['Dev Server', 'Agent Mail']));
    assert.deepEqual(posts.at(-1), { action: 'reorder', ids: [id, mail.id] });
    ui.unmount();

    // The page is loaded from coordinator.example, so the other URL wins where one is set.
    const menu = render(React.createElement(LinksMenu));
    const trigger = menu.getByRole('button', { name: 'Links' });
    fireEvent.click(trigger);
    const items = menu.getAllByRole('menuitem') as HTMLAnchorElement[];
    assert.deepEqual(items.map(item => [item.getAttribute('href'), item.target, item.rel]), [['http://localhost:3000/app', '_blank', 'noopener noreferrer'], ['https://mail.example.net/', '_blank', 'noopener noreferrer']]);
    assert.equal(document.activeElement, items[0]);
    fireEvent.keyDown(items[0], { key: 'ArrowDown' }); assert.equal(document.activeElement, items[1]);
    fireEvent.keyDown(items[1], { key: 'Escape' });
    assert.equal(menu.queryByRole('menu'), null); assert.equal(document.activeElement, trigger);
  } finally { cleanup(); }
});
