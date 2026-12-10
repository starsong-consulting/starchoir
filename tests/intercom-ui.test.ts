import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { readFileSync } from 'node:fs';
import type { ContentEntry, ContentRow, LiveContent } from '../packages/protocol/src/index.ts';
import { intercomBody } from '../apps/web/src/intercom.ts';

type Message = Extract<ContentRow, { kind: 'message' }>;
const body = 'The change is ready.\n\n' + 'Keep the full explanation available without repeating transport metadata. '.repeat(5);
const envelope = (hint = true, id = 'message-one') => `**From Reviewer** (/work/peer)${hint ? '\n\nTo reply, use the intercom tool: intercom({ action: "reply", replyTo: "message-one", message: "..." })' : ''}\n\n_id ${id} · seq 42 · sent 2026-10-22T10:00:00.000Z · broker delivered 2026-10-22T10:00:00.100Z · receiver received 2026-10-22T10:00:00.200Z · injected 2026-10-22T10:00:00.300Z_\n\n${body}`;
const row = (): Message => ({ id: 'row-one', kind: 'message', role: 'custom', text: envelope(), state: 'complete', truncated: false, provenance: { source: 'intercom', origin: 'agent', relationship: 'peer', trust: 'unverified', id: 'message-one', replyTo: 'earlier-message', sender: { id: 'sender-session', name: 'Reviewer' }, expectsReply: true } });

test('intercom presentation removes only a recognized matching envelope and preserves the full original', () => {
  const source = row(); assert.equal(intercomBody(source), body); assert.equal(source.text, envelope());
  assert.equal(intercomBody({ ...source, text: envelope(false) }), body);
  assert.equal(intercomBody({ ...source, text: envelope().replaceAll('\n', '\r\n') }), body);
  for (const text of [envelope(true, 'another-message'), '**From Reviewer** (/work/peer)\n\nA body without recognized metadata', body]) assert.equal(intercomBody({ ...source, text }), text);
  assert.equal(intercomBody({ ...source, provenance: undefined, role: 'user' }), source.text);
  assert.equal(intercomBody({ ...source, provenance: { ...source.provenance!, source: 'coordinator' } }), source.text);
});

test('intercom starts as a one-line body preview, keeps warnings visible, and expands full text, metadata, copying and threads', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement }; const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react'); const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react'); const { Conversation } = await import('../apps/web/src/SessionTimeline.tsx');
  const entry: ContentEntry = { at: Date.now(), row: row(), history: true };
  const content: LiveContent = { generation: 'g', since: 1, mode: 'live', connected: true, gaps: 0, evicted: 0, rows: [entry] };
  let copied = '';
  try {
    const ui = render(React.createElement(Conversation, { content, confirmed: true, sessionId: 's' }));
    const disclosure = ui.container.querySelector<HTMLDetailsElement>('.intercom-message')!;
    assert.equal(disclosure.open, false); assert.equal(disclosure.querySelector('.markdown'), null);
    const summary = disclosure.querySelector('summary')!;
    assert.match(summary.textContent!, /IntercomReviewerThe change is ready/);
    assert.ok(summary.querySelector('.intercom-preview')!.textContent!.length <= 160); assert.equal(summary.lastElementChild?.tagName, 'TIME');
    assert.ok(!summary.textContent!.includes('replyTo')); assert.ok(!summary.textContent!.includes('message-one')); assert.ok(!summary.textContent!.includes('broker delivered'));
    assert.ok(ui.getByText('Unverified relay')); assert.ok(ui.getByText('Reply requested')); assert.ok(ui.getByText('earlier'));
    disclosure.open = true; fireEvent(disclosure, new dom.window.Event('toggle'));
    await waitFor(() => assert.ok(ui.getByRole('button', { name: 'View thread' })));
    assert.match(disclosure.querySelector('.markdown')!.textContent!, /without repeating transport metadata/);
    assert.ok(!disclosure.querySelector('.markdown')!.textContent!.includes('To reply, use the intercom tool'));
    const metadata = disclosure.querySelector<HTMLDetailsElement>('.intercom-details')!;
    assert.equal(metadata.open, false); metadata.open = true; fireEvent(metadata, new dom.window.Event('toggle'));
    assert.equal(metadata.querySelector('pre')!.textContent, entry.row.kind === 'message' ? entry.row.text : ''); assert.ok(ui.getByText('In reply to'));
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (text: string) => { copied = text; } } } });
    fireEvent.click(ui.getByRole('button', { name: 'Copy raw Markdown' })); await waitFor(() => assert.equal(copied, body));
    fireEvent.click(ui.getByRole('button', { name: 'View thread' })); assert.ok(ui.getByRole('button', { name: 'Show all messages' }));
    assert.equal(disclosure.open, true);
    disclosure.open = false; fireEvent(disclosure, new dom.window.Event('toggle'));
    assert.equal(disclosure.querySelector('.markdown'), null);
    ui.rerender(React.createElement(Conversation, { content: { ...content, rows: [{ ...entry, row: { ...row(), text: envelope().replace(body, 'Updated peer message') } }] }, confirmed: true, sessionId: 's' }));
    assert.equal(disclosure.open, false); assert.equal(disclosure.querySelector('.intercom-preview')!.textContent, 'Updated peer message');
    disclosure.open = true; fireEvent(disclosure, new dom.window.Event('toggle'));
    assert.equal(disclosure.querySelector<HTMLDetailsElement>('.intercom-details')!.open, false); assert.equal(disclosure.querySelector('.intercom-details pre'), null);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); dom.window.close(); Object.assign(globalThis, original); if (navigator) Object.defineProperty(globalThis, 'navigator', navigator); else Reflect.deleteProperty(globalThis, 'navigator'); }
});

test('long collapsed intercom content has explicit viewport bounds instead of intrinsic disclosure width', async () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'https://coordinator.example' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const style = dom.window.document.createElement('style'); style.textContent = readFileSync(new URL('../apps/web/src/style.css', import.meta.url), 'utf8'); dom.window.document.head.append(style);
  const React = await import('react'); const { render, cleanup } = await import('@testing-library/react'); const { Conversation } = await import('../apps/web/src/SessionTimeline.tsx');
  const source = row(); source.text = 'unbroken-message-'.repeat(1000); source.provenance!.sender.name = 'LongPeerName'.repeat(10);
  const content: LiveContent = { generation: 'g', since: 1, mode: 'live', connected: true, gaps: 0, evicted: 0, rows: [{ at: Date.now(), row: source }] };
  try {
    const ui = render(React.createElement('div', { className: 'session-scroll', style: { width: '280px' } }, React.createElement(Conversation, { content, confirmed: true, sessionId: 's' })));
    assert.equal(dom.window.getComputedStyle(ui.container.querySelector('.session-scroll')!).overflowX, 'hidden');
    for (const selector of ['.intercom-row', '.intercom-message', '.intercom-message > summary']) {
      const computed = dom.window.getComputedStyle(ui.container.querySelector(selector)!);
      assert.equal(parseFloat(computed.minWidth), 0, `${selector} must override intrinsic minimum width`);
      assert.equal(computed.width, '100%', `${selector} must use the available inline size`);
      assert.equal(computed.maxWidth, '100%', `${selector} must stay inside its parent`);
    }
    const header = dom.window.getComputedStyle(ui.container.querySelector('.intercom-message > summary')!);
    assert.equal(header.overflow, 'hidden');
    const preview = dom.window.getComputedStyle(ui.container.querySelector('.intercom-preview')!);
    assert.equal(preview.textOverflow, 'ellipsis'); assert.equal(parseFloat(preview.minWidth), 0);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); dom.window.close(); Object.assign(globalThis, original); }
});

test('ordinary input and other message sources retain their full presentation even if their text looks like intercom', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' }); const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react'); const { render, cleanup } = await import('@testing-library/react'); const { Conversation } = await import('../apps/web/src/SessionTimeline.tsx');
  const source = row(); const content: LiveContent = { generation: 'g', since: 1, mode: 'live', connected: true, gaps: 0, evicted: 0, rows: [{ at: 1, row: { ...source, role: 'user', provenance: undefined } }, { at: 2, row: { ...source, id: 'other', provenance: { ...source.provenance!, source: 'coordinator' } } }] };
  try {
    const ui = render(React.createElement(Conversation, { content, confirmed: true, sessionId: 's' }));
    assert.equal(ui.container.querySelectorAll('.intercom-message').length, 0);
    assert.equal(ui.container.querySelectorAll('.markdown').length, 2);
    assert.equal(ui.getAllByText(/To reply, use the intercom tool/).length, 2);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); dom.window.close(); Object.assign(globalThis, original); }
});
