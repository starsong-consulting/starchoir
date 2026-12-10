import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import type { ContentEntry } from '../packages/protocol/src/index.ts';

test('the shared files drawer groups files and links by message with times and reverses the order', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://pi.example/s/one', pretendToBeVisual: true });
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'getComputedStyle', 'localStorage'] as const;
  const previous = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: dom.window[name] });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import('react-dom/client'); const { act } = await import('react');
  const { fireEvent, within } = await import('@testing-library/dom');
  const { SharedFiles } = await import('../apps/web/src/SharedFiles.tsx');
  const today = new Date().setHours(0, 0, 30, 0), earlier = new Date(2020, 2, 4, 15, 30).getTime();
  const message = (id: string, at: number, role: string, text: string) => ({ at, row: { id, kind: 'message', role, text, state: 'complete', truncated: false } }) as ContentEntry;
  const rows = [message('m1', earlier, 'user', 'Please check [the brief](/r/brief.md)'), message('m2', today, 'assistant', 'Mixes: [one](/r/one.mp3) and [notes](/r/notes.md), see [docs](https://example.org/docs)')];
  const written = async (offset: number) => offset === 0 ? { files: [{ path: '/r/notes.md', at: today, entryId: 'm2', origin: 'assistant' as const }, { path: '/r/out.ts', at: today + 1000, entryId: 't1', origin: 'tool' as const }], next: 2 }
    : { files: [{ path: '/r/old.ts', at: earlier - 1000, entryId: 't0', origin: 'tool' as const }], next: null };
  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => { root.render(React.createElement(SharedFiles, { rows, written })); });
    const page = within(dom.window.document.body);
    await act(async () => { fireEvent.click(page.getByRole('button', { name: 'Shared media, files and links' })); });
    await act(async () => { fireEvent.click(page.getByRole('radio', { name: /Files/ })); });
    const drawer = dom.window.document.querySelector('.shared-files-drawer')!;
    assert.match(page.getByRole('radio', { name: /Files/ }).textContent!, /Files3$/, 'the count is of unique files');
    const heads = [...drawer.querySelectorAll('.shared-group-head')];
    assert.deepEqual(heads.map(head => head.querySelector('strong')!.textContent), ['Written by tools', 'Linked by the agent', 'Linked by the user']);
    assert.equal(heads[1].querySelector('a')!.getAttribute('href'), '#message-m2'); assert.equal(heads[0].querySelector('a'), null);
    assert.match(heads[1].querySelector('.shared-group-excerpt')!.textContent!, /^Mixes: one and notes/);
    assert.match(heads[2].querySelector('time')!.textContent!, /\d.*,.*\d/, 'an older group shows a date and a time');
    assert.equal(heads[2].querySelector('time')!.title, new Date(earlier).toLocaleString());
    const items = [...drawer.querySelectorAll('.folder-item')];
    assert.deepEqual(items.map(item => item.getAttribute('title')), ['/r/out.ts', '/r/notes.md', '/r/brief.md']);
    assert.ok(items.every(item => item.querySelector('time')?.getAttribute('datetime')), 'every item carries its time');
    assert.match(drawer.querySelector('.shared-files-caption')!.textContent!, /^Newest first · 3 files$/);
    await act(async () => { fireEvent.click(page.getByRole('button', { name: 'Newest first' })); });
    assert.deepEqual([...drawer.querySelectorAll('.folder-item')].map(item => item.getAttribute('title')), ['/r/brief.md', '/r/notes.md', '/r/out.ts']);
    assert.match(drawer.querySelector('.shared-files-caption')!.textContent!, /^Oldest first/);
    assert.equal(JSON.parse(dom.window.localStorage.getItem('starchoir-shared-files-view-v1')!).reverse.time, true, 'the direction is remembered');
    await act(async () => { fireEvent.click(page.getByRole('button', { name: 'Show older files' })); });
    assert.deepEqual([...drawer.querySelectorAll('.folder-item')].map(item => item.getAttribute('title')), ['/r/old.ts', '/r/brief.md', '/r/notes.md', '/r/out.ts'], 'an older page of recorded files joins the list');
    assert.equal(page.queryByRole('button', { name: 'Show older files' }), null);
    await act(async () => { fireEvent.click(page.getByRole('radio', { name: /Links/ })); });
    assert.equal(drawer.querySelector('.shared-group-head strong')!.textContent, 'Linked by the agent'); assert.ok(drawer.querySelector('.shared-links-list time'));
  } finally {
    await act(async () => { root.unmount(); }); dom.window.close();
    names.forEach((name, index) => { const descriptor = previous[index]; if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete (globalThis as Record<string, unknown>)[name]; });
  }
});
