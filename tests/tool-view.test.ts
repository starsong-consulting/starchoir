import test from 'node:test';
import { randomUUID } from 'node:crypto';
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
  const path = '/work/audio/' + 'directory/'.repeat(12) + 'track-05.wav';
  const file = tool('a', 2), shell = tool('b', 3);
  Object.assign(file.row, { name: 'read', input: '', preview: path });
  Object.assign(shell.row, { preview: `cat ${path}` });
  const content: LiveContent = { generation: 'g', since: 1, mode: 'live', connected: true, gaps: 0, evicted: 0, rows: [file, shell, message] };
  try {
    const ui = render(React.createElement(Conversation, { content, confirmed: true, sessionId: 's' }));
    const menu = async (name: string) => { fireEvent.click(ui.getByRole('button', { name: 'View' })); fireEvent.click(await ui.findByRole('menuitemcheckbox', { name })); };
    assert.equal(ui.container.querySelectorAll('.tool-run').length, 1);
    assert.equal(ui.container.querySelectorAll('.tool-group').length, 1);
    await menu('Show every call');
    assert.equal(ui.container.querySelectorAll('.tool-group').length, 0);
    assert.equal(ui.container.querySelectorAll('.tool-call').length, 2);
    const [read, bash] = ui.container.querySelectorAll('.tool-preview');
    assert.equal(read.querySelector('.tool-path[dir=rtl] > bdi[dir=ltr]')?.textContent, path);
    assert.equal(bash.querySelector('.tool-path'), null);
    assert.match(bash.textContent!, /^cat \/work\/audio\/.*…$/);
    await menu('Hide (2)');
    assert.equal(ui.container.querySelectorAll('.tool-run, .tool-call, .tool-group').length, 0);
    assert.ok(within(ui.container).getByText('Done reading.'));
    assert.match(ui.container.querySelector('.conversation-view-label')!.textContent!, /no tools/);
    assert.equal(dom.window.localStorage.getItem('starchoir-collapse-tools-v1'), 'hidden');
    await menu('Fold into one line');
    assert.equal(ui.container.querySelectorAll('.tool-group').length, 1);
  } finally { cleanup(); Object.assign(globalThis, original); dom.window.close(); }
});

test('a resumed tool-only tail loads current messages before the preceding harness even in a full pane', async () => {
  const dom = new JSDOM('<!doctype html><body><div class="session-scroll"></div></body>', { url: 'https://coordinator.example' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, cleanup, fireEvent, act } = await import('@testing-library/react');
  const { Conversation } = await import('../apps/web/src/SessionTimeline.tsx');
  const pane = dom.window.document.querySelector<HTMLElement>('.session-scroll')!;
  Object.defineProperties(pane, { clientHeight: { value: 300 }, scrollHeight: { value: 900 } });
  const content: LiveContent = { generation: 'g', since: 1, mode: 'live', connected: true, historyAvailable: true, gaps: 0, evicted: 0, rows: [tool('b', 3)] };
  const calls: string[] = [];
  try {
    const ui = render(React.createElement(Conversation, { content, confirmed: true, sessionId: 's',
      loadHistory: async before => {
        calls.push('current');
        return before ? { cursor: null, hasMore: false, rows: [] } : { cursor: 'a'.repeat(64), hasMore: true, rows: [{ ...message, history: true as const, row: { ...message.row, id: randomUUID() } }] };
      },
      previous: { label: 'Claude', seamless: true, load: async () => { calls.push('previous'); return { rows: [message] }; } },
    }), { container: pane });
    await ui.findByText('Done reading.'); assert.deepEqual(calls, ['current']);
    await act(async () => { fireEvent.click(ui.getByRole('button', { name: 'Load older messages' })); });
    assert.equal(ui.getAllByText('Done reading.').length, 2);
    assert.deepEqual(calls, ['current', 'current', 'previous']);
  } finally { cleanup(); await new Promise(resolve => setImmediate(resolve)); Object.assign(globalThis, original); dom.window.close(); }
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
