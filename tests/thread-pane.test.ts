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
const { render, fireEvent, waitFor, cleanup, act, within } = await import('@testing-library/react');
const { ThreadPane, threadHasDraft } = await import('../apps/web/src/ThreadPane.tsx');
const { ThreadMenu, markThreadSeen } = await import('../apps/web/src/ThreadStrip.tsx');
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

test('opening Jump shows more than fifty online conversations ordered by last use, not frequency', async () => {
  const { JumpDialog } = await import('../apps/web/src/JumpDialog.tsx');
  const { sessionActivity } = await import('../apps/web/src/ComposerStatus.tsx');
  const sessions = Array.from({ length: 55 }, (_, i) => ({ id: `${i}`, localId: `local-${i}`, runtime: `run-${i}`, machine: 'm', lastSeen: 1, status: 'online', controllable: true, summary: { cwd: '/work', name: `Task ${i}`, state: 'idle' as const, pending: false } }));
  const ui = render(React.createElement(JumpDialog, { sessions, current: '54', stale: false, disabled: false, lastOpened: row => Number(row.id), usage: row => 100 - Number(row.id), activityFor: row => sessionActivity(row.summary, true, false, row.status), machineLabel: id => id, choose() {}, close() {} }));
  const rows = ui.baseElement.querySelectorAll<HTMLElement>('.jump-result');
  assert.deepEqual([...rows].map(row => row.dataset.session), sessions.map(row => row.id).reverse());
});

test('the child lane has its own transcript pane and its composer sends to the thread session', async () => {
  const queued: Queued[] = [];
  const opened: string[] = [];
  const props = { id: 'threads', family: { menu: React.createElement('button', { type: 'button', 'aria-label': 'Threads' }), path: ['Release work', 'Uploads'].map(title => ({ title, open: () => opened.push(title) })) }, session: thread('t1', 'Flaky upload test'), contentCache: new ContentCache(), request: async () => ({ status: 'accepted' }), loadContent, inventoryAt: Date.now(), machineName: 'build box' };
  const page = (lane: ThreadOutbox) => React.createElement('div', null,
    React.createElement('main', { id: 'workspace', className: 'workspace' }, React.createElement('div', { className: 'session-scroll', id: 'main-scroll' })),
    React.createElement(ThreadPane, { ...props, outbox: lane }));
  const ui = render(page(outbox(queued)));
  const lane = ui.getByRole('region', { name: 'Thread pane: Flaky upload test' });
  assert.equal(lane.tagName, 'SECTION'); assert.equal(lane.id, 'threads-t1-panel'); assert.equal(lane.hasAttribute('aria-labelledby'), false);
  assert.equal(ui.container.querySelectorAll('main').length, 1);
  const row = await waitFor(() => ui.getByText('Transcript of t1'));
  const scroll = lane.querySelector(':scope > .session-scroll')!;
  assert.ok(scroll.querySelector(':scope > .session-body')!.contains(row));
  assert.notEqual(scroll.id, 'main-scroll');
  const input = ui.getByLabelText('Message thread Flaky upload test') as HTMLTextAreaElement;
  assert.equal(input.placeholder, 'Message…');
  // The thread's place in its family sits above the composer instead of in the placeholder.
  const path = lane.querySelector<HTMLElement>('.composer-path')!;
  // The family menu leads the line, and each session above is a link.
  assert.equal(path.firstElementChild?.getAttribute('aria-label'), 'Threads');
  const trail = path.querySelector<HTMLElement>('nav[aria-label="Thread path"]')!;
  assert.equal(trail.title, 'Release work / Uploads / Flaky upload test');
  assert.equal(trail.textContent, 'Release work/Uploads/Flaky upload test');
  fireEvent.click(within(trail).getByRole('button', { name: 'Uploads' }));
  assert.deepEqual(opened, ['Uploads']);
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

test('a secondary session pane removes each Pi echo once and keeps later steers visible', async () => {
  const createdAt = Date.now() - 90_000;
  const content = transcript('t1');
  content.rows = [{ at: createdAt + 520, row: { kind: 'message', id: 'pi-entry', role: 'user', text: 'Bass question', state: 'complete', truncated: false } }];
  const first = { id: 'first', session: 't1', text: 'Bass question', mode: 'steer', delivery: 'invoked' as const, seenPending: false, createdAt, receivedAt: Date.now() };
  const submitted = [first, { ...first, id: 'second', createdAt: createdAt + 50 }, { ...first, id: 'third', text: 'Next steer', createdAt: createdAt + 60_000 }];
  const ui = render(React.createElement(ThreadPane, { id: 'threads', session: thread('t1', 'Music', { thread: undefined }), sessionTab: true, machineName: 'build box', contentCache: new ContentCache(), request: async () => ({}), loadContent: async session => ({ session, content, fetchedAt: Date.now() }), inventoryAt: Date.now(), outbox: outbox([], { submitted }) }));
  await waitFor(() => assert.deepEqual([...ui.getByRole('region', { name: 'Message queue' }).querySelectorAll('.queue-text')].map(node => node.textContent), ['Bass question', 'Next steer']));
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
    const panel = ui.getByRole('region', { name: 'Thread pane: Flaky upload test' });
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

test('the thread menu carries state, report, unread and draft indicators', () => {
  const report = { id: 'r', at: 9, excerpt: 'Found it', seen: false };
  const one = thread('t1', 'Flaky upload test', { thread: { parent: { machine: 'm', localId: 'local-root' }, title: 'Flaky upload test', creator: 'agent', createdBy: { machine: 'm', localId: 'local-root' }, archived: false, createdAt: 5, report } });
  const two = thread('t2', 'Retry logic', { orderAt: 20 }), three = thread('t3', 'Parser split');
  const selections: string[] = [];
  const props = { id: 'threads', main, threads: [one, two, three], activity: (row: ThreadPaneSession) => ({ kind: row.id === 't1' ? 'waiting' : 'idle' }), hasDraft: (row: ThreadPaneSession) => row.id === 't3', onSelect: (row: ThreadPaneSession) => { selections.push(row.id); } };
  const ui = render(React.createElement(ThreadMenu<ThreadPaneSession>, { ...props, selected: 't1' }));
  const trigger = ui.getByRole('button', { name: 'Threads' });
  assert.ok(trigger.hasAttribute('data-unread')); fireEvent.click(trigger);
  const first = ui.getByRole('button', { name: 'Flaky upload test, waiting for input, report pending' });
  assert.equal(first.getAttribute('aria-current'), 'page');
  assert.equal(first.title, 'Flaky upload test\nPi · waiting for input\nStarted by Upload pipeline rework');
  assert.equal(first.querySelector('.status-dot.waiting')!.getAttribute('aria-hidden'), 'true');
  assert.match(first.textContent!, /Report/);
  const second = ui.getByRole('button', { name: 'Retry logic, unread' });
  assert.equal(second.hasAttribute('aria-current'), false);
  assert.ok(ui.getByRole('button', { name: 'Parser split, draft' }));
  assert.ok(ui.getByRole('button', { name: 'Upload pipeline rework' }));
  assert.equal(first.querySelector('button, [role=button]'), null);
  act(() => markThreadSeen(two));
  assert.ok(ui.getByRole('button', { name: 'Retry logic' }));
  assert.equal(trigger.hasAttribute('data-unread'), false);
  fireEvent.click(second); assert.deepEqual(selections, ['t2']);
  assert.equal(ui.queryByRole('dialog'), null);
});
