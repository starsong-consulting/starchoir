import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import type { ContentEntry, LiveContent } from '../packages/protocol/src/index.ts';

const message: ContentEntry = { at: 1, row: { id: 'm', kind: 'message', role: 'assistant', state: 'complete', truncated: false, text: 'Done reading.' } };
const tool = (id: string, at: number): ContentEntry => ({ at, row: { id: id.repeat(64).slice(0, 64), kind: 'tool', name: 'bash', input: `ls ${id}`, output: 'file', details: '', state: 'success', truncated: false } });

test('tool calls can be shown, folded or hidden from the view menu, and the choice is remembered', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, cleanup, fireEvent, within } = await import('@testing-library/react');
  const { Conversation } = await import('../apps/web/src/SessionTimeline.tsx');
  const content: LiveContent = { generation: 'g', since: 1, mode: 'live', connected: true, gaps: 0, evicted: 0, rows: [tool('a', 2), tool('b', 3), message] };
  try {
    const ui = render(React.createElement(Conversation, { content, confirmed: true, sessionId: 's' }));
    const menu = async (name: string) => { fireEvent.click(ui.getByRole('button', { name: 'View' })); fireEvent.click(await ui.findByRole('menuitemcheckbox', { name })); };
    assert.equal(ui.container.querySelectorAll('.tool-run').length, 1);
    assert.equal(ui.container.querySelectorAll('.tool-group').length, 1);
    await menu('Show every call');
    assert.equal(ui.container.querySelectorAll('.tool-group').length, 0);
    assert.equal(ui.container.querySelectorAll('.tool-call').length, 2);
    await menu('Hide (2)');
    assert.equal(ui.container.querySelectorAll('.tool-run, .tool-call, .tool-group').length, 0);
    assert.ok(within(ui.container).getByText('Done reading.'));
    assert.match(ui.container.querySelector('.conversation-view-label')!.textContent!, /no tools/);
    assert.equal(dom.window.localStorage.getItem('starchoir-collapse-tools-v1'), 'hidden');
    await menu('Fold into one line');
    assert.equal(ui.container.querySelectorAll('.tool-group').length, 1);
  } finally { cleanup(); Object.assign(globalThis, original); dom.window.close(); }
});

test('the older collapse setting still reads: false showed every call', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  dom.window.localStorage.setItem('starchoir-collapse-tools-v1', 'false');
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, cleanup } = await import('@testing-library/react');
  const { Conversation } = await import('../apps/web/src/SessionTimeline.tsx');
  const content: LiveContent = { generation: 'g', since: 1, mode: 'live', connected: true, gaps: 0, evicted: 0, rows: [tool('a', 2), tool('b', 3)] };
  try {
    const ui = render(React.createElement(Conversation, { content, confirmed: true, sessionId: 's' }));
    assert.equal(ui.container.querySelectorAll('.tool-call').length, 2);
  } finally { cleanup(); Object.assign(globalThis, original); dom.window.close(); }
});
