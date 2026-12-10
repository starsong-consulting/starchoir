import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { visibleWindow } from './dom-safety.ts';
import type { LiveContent } from '../packages/protocol/src/index.ts';
import type { ThreadOutbox, ThreadPaneSession } from '../apps/web/src/ThreadPane.tsx';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/root?thread=t1' });
visibleWindow(dom.window as unknown as Window & typeof globalThis);
const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
const React = await import('react');
const { render, fireEvent, waitFor, cleanup, act } = await import('@testing-library/react');
const { ThreadPane, threadHasDraft } = await import('../apps/web/src/ThreadPane.tsx');
const { ThreadStrip, markThreadSeen } = await import('../apps/web/src/ThreadStrip.tsx');
const { ContentCache } = await import('../apps/web/src/content-cache.ts');
const { DraftStore } = await import('../apps/web/src/drafts.ts');
const { DeliveryModes } = await import('../apps/web/src/delivery-mode.ts');
afterEach(() => { cleanup(); dom.window.localStorage.clear(); });
// React's scheduler may still hold a task from the last unmount; let it run while the window exists.
after(async () => { await new Promise(resolve => setTimeout(resolve, 20)); dom.window.close(); Object.assign(globalThis, original); });

const thread = (id: string, title: string, extra: Partial<ThreadPaneSession> = {}) => ({
  id, machine: 'm', localId: `local-${id}`, status: 'online', controllable: true, lastSeen: 1, orderAt: 5,
  summary: { cwd: '/work', state: 'idle', pending: false }, content: { mode: 'live', connected: true, generation: 'g', rowCount: 1 },
  thread: { parent: { machine: 'm', localId: 'local-root' }, title, creator: 'operator', archived: false, createdAt: 5 }, ...extra,
}) as ThreadPaneSession;
const main = thread('root', 'Upload pipeline rework', { thread: undefined, summary: { cwd: '/work', name: 'Upload pipeline rework', state: 'idle', pending: false } as ThreadPaneSession['summary'] });
const transcript = (session: string): LiveContent => ({ generation: 'g', since: 1, mode: 'live', connected: true, gaps: 0, evicted: 0, rows: [{ at: Date.now(), row: { id: `row-${session}`, kind: 'message', role: 'assistant', text: `Transcript of ${session}`, state: 'complete', truncated: false } }] });
const loadContent = async (session: string) => ({ session, content: transcript(session), fetchedAt: Date.now() });
type Queued = Parameters<ThreadOutbox['queue']>;
/** An outbox that records what the thread composer puts in line. */
const outbox = (queued: Queued[] = [], extra: Partial<ThreadOutbox> = {}): ThreadOutbox => ({
  local: [], submitted: [], sending: false, modes: new DeliveryModes(), dashboard: false, multipart: false,
  queue: (...args) => { queued.push(args); return ''; }, redirect: () => false, recall: () => undefined, edit() {}, resend() {}, remove() {}, slash: async () => false, ...extra,
});

test('the child lane has its own transcript pane and its composer sends to the thread session', async () => {
  const queued: Queued[] = [];
  const props = { id: 'threads', session: thread('t1', 'Flaky upload test'), contentCache: new ContentCache(), request: async () => ({ status: 'accepted' }), loadContent, inventoryAt: Date.now(), machineName: 'build box' };
  const page = (lane: ThreadOutbox) => React.createElement('div', null,
    React.createElement('main', { id: 'workspace', className: 'workspace' }, React.createElement('div', { className: 'session-scroll', id: 'main-scroll' })),
    React.createElement(ThreadPane, { ...props, outbox: lane }));
  const ui = render(page(outbox(queued)));
  const lane = ui.getByRole('tabpanel');
  assert.equal(lane.tagName, 'SECTION'); assert.equal(lane.id, 'threads-t1-panel'); assert.equal(lane.getAttribute('aria-labelledby'), 'threads-t1-tab');
  assert.equal(ui.container.querySelectorAll('main').length, 1);
  const row = await waitFor(() => ui.getByText('Transcript of t1'));
  const scroll = lane.querySelector(':scope > .session-scroll')!;
  assert.ok(scroll.querySelector(':scope > .session-body')!.contains(row));
  assert.notEqual(scroll.id, 'main-scroll');
  const input = ui.getByLabelText('Message thread Flaky upload test') as HTMLTextAreaElement;
  assert.equal(input.placeholder, 'Message thread: Flaky upload test');
  assert.equal(scroll.contains(input), false); assert.ok(lane.contains(input));
  for (const id of ['message', 'activity-heading', 'composer-attachments', 'conversation-history-control']) assert.equal(lane.querySelector(`[id="${id}"]`), null);
  assert.notEqual(document.activeElement, input);
  fireEvent.keyDown(scroll, { key: 'Enter', ctrlKey: true, shiftKey: true });
  assert.equal(document.activeElement, input);
  fireEvent.change(input, { target: { value: 'Run it again' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => assert.equal(input.value, ''));
  assert.deepEqual(queued.map(([, text, mode, uploads]) => [text, mode, uploads.length]), [['Run it again', 'steer', 0]]);
  ui.rerender(page(outbox(queued, { submitted: [{ id: queued[0][0], session: 't1', text: 'Run it again', mode: 'steer', delivery: 'invoked', seenPending: false, createdAt: Date.now() }] })));
  const queue = ui.getByRole('region', { name: 'Message queue' });
  assert.ok(scroll.contains(queue)); assert.match(queue.textContent!, /Run it again/);
});

test('drafts stay with their thread when the lane switches threads, and an offline thread keeps its draft and offers resume', async () => {
  const drafts = new DraftStore(dom.window.localStorage);
  const one = thread('t1', 'Flaky upload test'), two = thread('t2', 'Retry logic');
  const props = { id: 'threads', contentCache: new ContentCache(), drafts, request: async () => ({ status: 'accepted' }), loadContent, inventoryAt: Date.now(), outbox: outbox(), machineName: 'build box' };
  const ui = render(React.createElement(ThreadPane, { ...props, session: one }));
  fireEvent.change(ui.getByLabelText('Message thread Flaky upload test'), { target: { value: 'for the flaky test' } });
  ui.rerender(React.createElement(ThreadPane, { ...props, session: two }));
  const second = ui.getByLabelText('Message thread Retry logic') as HTMLTextAreaElement;
  assert.equal(second.value, ''); assert.equal(ui.queryByLabelText('Message thread Flaky upload test'), null);
  assert.notEqual(document.activeElement, second);
  assert.equal(threadHasDraft(drafts, one), true); assert.equal(threadHasDraft(drafts, two), false);
  fireEvent.change(second, { target: { value: 'for the retry' } });
  ui.rerender(React.createElement(ThreadPane, { ...props, session: one }));
  assert.equal((ui.getByLabelText('Message thread Flaky upload test') as HTMLTextAreaElement).value, 'for the flaky test');
  assert.equal(threadHasDraft(drafts, two), true);
  let resumed = 0;
  ui.rerender(React.createElement(ThreadPane, { ...props, session: { ...one, controllable: false, status: 'offline' }, onResume: async () => { resumed++; return { status: 'launched', tmuxSession: 'pi-t1' }; } }));
  assert.equal((ui.getByLabelText('Message thread Flaky upload test') as HTMLTextAreaElement).value, 'for the flaky test');
  await waitFor(() => ui.getByText('Transcript of t1'));
  fireEvent.click(ui.getByRole('button', { name: 'Resume now' })); assert.equal(resumed, 1);
  await waitFor(() => ui.getByText(/tmux attach -t pi-t1/));
  assert.equal(threadHasDraft(drafts, one), true);
});

test('a file attached in the thread composer goes to the thread with the message', async () => {
  const queued: Queued[] = [];
  // The upload never answers here; the attachment leaves the composer still pending and uploads in the background.
  const fetch = globalThis.fetch; globalThis.fetch = () => new Promise<Response>(() => {});
  try {
    const handed: (Map<string, { file: File }> | undefined)[] = [];
    const lane = outbox(queued, { queue: (...args) => { queued.push(args); handed.push(args[4](args[3].map(item => item.id))); return ''; } });
    const ui = render(React.createElement(ThreadPane, { id: 'threads', session: thread('t1', 'Flaky upload test', { files: true }), contentCache: new ContentCache(), request: async () => ({ status: 'accepted' }), loadContent, inventoryAt: Date.now(), outbox: lane, machineName: 'build box' }));
    const panel = ui.getByRole('tabpanel');
    const picker = panel.querySelector<HTMLInputElement>('input[type=file]')!;
    const file = new dom.window.File(['log line'], 'ci.log', { type: 'text/plain' });
    fireEvent.change(picker, { target: { files: [file] } });
    const input = ui.getByLabelText('Message thread Flaky upload test') as HTMLTextAreaElement;
    await waitFor(() => assert.match(panel.textContent ?? '', /ci\.log/));
    assert.equal(document.getElementById('composer-attachments'), null);
    fireEvent.change(input, { target: { value: 'see the log' } });
    fireEvent.click(ui.getByRole('button', { name: 'Send' }));
    await waitFor(() => assert.equal(queued.length, 1));
    const [, text, , uploads] = queued[0];
    assert.equal(uploads.length, 1); assert.equal(uploads[0].name, 'ci.log'); assert.match(text, /^see the log/); assert.ok(text.includes(uploads[0].token));
    assert.equal(handed[0]?.get(uploads[0].id)?.file.name, 'ci.log');
    await waitFor(() => assert.equal(input.value, ''));
  } finally { globalThis.fetch = fetch; }
});

test('the strip is a tab list named Threads whose tab names carry state, report, unread and draft', () => {
  const report = { id: 'r', at: 9, excerpt: 'Found it', seen: false };
  const one = thread('t1', 'Flaky upload test', { thread: { parent: { machine: 'm', localId: 'local-root' }, title: 'Flaky upload test', creator: 'agent', createdBy: { machine: 'm', localId: 'local-root' }, archived: false, createdAt: 5, report } });
  const two = thread('t2', 'Retry logic', { orderAt: 20 }), three = thread('t3', 'Parser split');
  const selections: string[] = [];
  const props = { id: 'threads', main, threads: [one, two, three], activity: (row: ThreadPaneSession) => ({ kind: row.id === 't1' ? 'waiting' : 'idle' }), hasDraft: (row: ThreadPaneSession) => row.id === 't3', onSelect: (row: ThreadPaneSession) => { selections.push(row.id); } };
  const ui = render(React.createElement(ThreadStrip<ThreadPaneSession>, { ...props, placement: 'lane', selected: 't1' }));
  const list = ui.getByRole('tablist', { name: 'Threads' });
  assert.equal(list.getAttribute('aria-orientation'), 'horizontal');
  const first = ui.getByRole('tab', { name: 'Flaky upload test, waiting for input, report pending' });
  assert.equal(first.getAttribute('aria-selected'), 'true'); assert.equal(first.getAttribute('aria-controls'), 'threads-t1-panel'); assert.equal(first.id, 'threads-t1-tab');
  assert.equal(first.title, 'Started by Upload pipeline rework');
  assert.equal(first.querySelector('.status-dot.waiting')!.getAttribute('aria-hidden'), 'true');
  assert.equal(first.querySelectorAll('.thread-tab-badge, .thread-tab-unread, .thread-tab-draft').length, 1);
  const second = ui.getByRole('tab', { name: 'Retry logic, unread' });
  assert.equal(second.getAttribute('aria-selected'), 'false');
  assert.ok(ui.getByRole('tab', { name: 'Parser split, draft' }));
  assert.equal(ui.getAllByRole('tab')[0].getAttribute('aria-label'), 'Upload pipeline rework');
  assert.equal(first.querySelector('button, [role=button]'), null);
  act(() => markThreadSeen(two));
  assert.ok(ui.getByRole('tab', { name: 'Retry logic' }));
  fireEvent.click(second); assert.deepEqual(selections, ['t2']);

  // The parent leads in the dock as well. Arrow keys move focus without opening another conversation.
  ui.rerender(React.createElement(ThreadStrip<ThreadPaneSession>, { ...props, placement: 'dock', selectedPanel: 'workspace' }));
  const tabs = ui.getAllByRole('tab');
  assert.equal(tabs[0].getAttribute('aria-label'), 'Upload pipeline rework'); assert.equal(tabs[0].getAttribute('aria-selected'), 'true'); assert.equal(tabs[0].getAttribute('aria-controls'), 'workspace');
  assert.ok(tabs.slice(1).every(tab => tab.getAttribute('aria-selected') === 'false' && !tab.hasAttribute('aria-controls')));
  assert.deepEqual(tabs.map(tab => tab.tabIndex), [0, -1, -1, -1]);
  fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
  assert.equal(document.activeElement, tabs[1]); assert.deepEqual(selections, ['t2']);
});
