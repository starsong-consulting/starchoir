import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import type { ContentEntry, LiveContent } from '../packages/protocol/src/index.ts';

const notice = (id: string, result?: string): ContentEntry => ({ at: 1, row: {
  id, kind: 'message', role: 'user', state: 'complete', truncated: false,
  text: `<task-notification><task-id>${id}</task-id><status>completed</status><summary>Agent finished</summary>${result ? `<result>${result}</result>` : ''}</task-notification>`,
} });

test('background notices keep their label and the first line of the formatted result in the collapsed row', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, cleanup } = await import('@testing-library/react');
  const { Conversation } = await import('../apps/web/src/SessionTimeline.tsx');
  const content: LiveContent = { generation: 'g', since: 1, mode: 'live', connected: true, gaps: 0, evicted: 0, rows: [
    notice('one', '## **Ready:** `build` [report](https://example.com/report)\n\n- All checks passed.'), notice('two'),
  ] };
  try {
    const ui = render(React.createElement(Conversation, { content, confirmed: true, sessionId: 's' }));
    const [first, second] = ui.container.querySelectorAll<HTMLDetailsElement>('.task-notice');
    const line = first.querySelector('summary')!;
    assert.equal(first.open, false);
    assert.equal(line.querySelector('.task-notice-label')?.textContent, 'Background tasks');
    assert.equal(line.querySelector('.task-notice-excerpt')?.textContent, 'Ready: build report…');
    assert.equal(line.querySelector('strong')?.textContent, 'Ready:');
    assert.equal(line.querySelector('code')?.textContent, 'build');
    assert.equal(line.querySelector('a, button'), null);
    assert.equal(second.querySelector('.task-notice-excerpt')?.textContent, 'Agent finished');
    first.open = true;
    assert.equal(first.querySelector('.markdown a')?.getAttribute('href'), 'https://example.com/report');
    assert.equal(first.querySelector('.markdown li')?.textContent, 'All checks passed.');
  } finally { cleanup(); Object.assign(globalThis, original); dom.window.close(); }
});
