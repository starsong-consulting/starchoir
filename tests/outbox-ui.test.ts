import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { visibleWindow } from './dom-safety.ts';
import { chooseOption, optionsOf } from './conversation-controls.ts';
import { nextSteering, type QueuedSteering } from '../apps/web/src/steering.ts';

test('queued prompts wait for idle and preserve FIFO across delivery modes', () => {
  const item: QueuedSteering = { id: 'first', session: 's', machine: 'm', localId: 'l', text: 'prompt', mode: 'prompt', state: 'queued' };
  const session = { id: 's', machine: 'm', localId: 'l', controllable: true, summary: { state: 'working', pending: false } };
  const queue = [item, { ...item, id: 'second', mode: 'steer' as const }];
  assert.equal(nextSteering(queue, [session], 1), undefined);
  assert.equal(nextSteering(queue, [{ ...session, summary: { state: 'idle', pending: true } }], 1), undefined);
  assert.equal(nextSteering(queue, [{ ...session, summary: { state: 'idle', pending: false } }], 1)?.item.id, 'first');
});

test('Enter queues every delivery mode offline above a separate composer and preserves each mode on reconnect', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/s' });
  visibleWindow(dom.window as unknown as Window & typeof globalThis);
  const original = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  let online = false; let idle = false;
  const requests: any[] = []; const outcomes = new Map<string, string>();
  globalThis.fetch = async (path, init) => {
    if (String(path).endsWith('/control')) { const request = JSON.parse(String(init?.body)); requests.push(request); outcomes.set(request.id, 'invoked'); return Response.json({ status: 'accepted' }); }
    // Delivered messages show up in the conversation, which is what clears them from the queue.
    if (String(path).includes('/content')) return Response.json({ content: { generation: '11111111-2222-4333-8444-555555555555', since: Date.now() - 5000, mode: 'live', connected: online, gaps: 0, evicted: 0, rows: requests.map(request => ({ at: Date.now(), row: { id: request.id, kind: 'message', role: 'user', text: request.control.text, state: 'complete', truncated: false } })) } });
    return Response.json({ sessions: [{ id: 's', machine: 'm', runtime: 'r', localId: 'l', status: online ? 'online' : 'offline', controllable: online, summary: { cwd: '/work', state: idle ? 'idle' : 'working', pending: false }, lastSeen: Date.now(), activity: [] }], machines: [], commands: [...outcomes].map(([id, status]) => ({ id, session: 's', kind: 'steer', status, created: Date.now() })) });
  };
  try {
    const ui = render(React.createElement(App));
    const message = await waitFor(() => ui.getByLabelText('Message')) as HTMLTextAreaElement;
    for (const mode of ['prompt', 'follow_up', 'steer']) {
      await chooseOption(ui.getByLabelText('Delivery mode') as HTMLElement, mode);
      assert.equal(message.disabled, false);
      fireEvent.change(message, { target: { value: `${mode} message` } });
      fireEvent.keyDown(message, { key: 'Enter', shiftKey: true });
      assert.equal(message.value, `${mode} message`);
      assert.equal((ui.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled, false);
      fireEvent.keyDown(message, { key: 'Enter' });
      assert.equal(message.value, '');
    }
    assert.equal(requests.length, 0);
    const queue = ui.getByRole('region', { name: 'Message queue' });
    const workspace = message.closest('.workspace')!;
    const scroll = workspace.querySelector('.session-scroll')!;
    const dock = message.closest('.composer-area')!;
    assert.ok(scroll.contains(queue));
    assert.equal(scroll.contains(message), false);
    assert.equal(scroll.nextElementSibling, dock);
    assert.equal(dock.parentElement, workspace);
    assert.equal(ui.queryByText('Messages from this tab'), null);
    assert.equal(ui.queryByText(/awaiting queue status|Waiting to reconnect/), null);
    fireEvent.click(ui.getByLabelText('Queued message 1, click to edit')); fireEvent.change(ui.getByLabelText('Queued message 1'), { target: { value: 'edited prompt' } });
    online = true;
    await waitFor(() => assert.ok(ui.getByText('Connected to the Pi process')), { timeout: 5000 });
    assert.equal(requests.length, 0);
    idle = true;
    await waitFor(() => assert.equal(requests.length, 3), { timeout: 10000 });
    assert.deepEqual(requests.map(request => request.control), [{ kind: 'prompt', text: 'edited prompt' }, { kind: 'follow_up', text: 'follow_up message' }, { kind: 'steer', text: 'steer message' }]);
    await waitFor(() => assert.ok(!ui.queryByRole('region', { name: 'Message queue' })), { timeout: 5000 });
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, original); dom.window.close(); }
});

test('queue growth follows the bottom but preserves a scrolled-away reader after deep-link login', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/s' });
  visibleWindow(dom.window as unknown as Window & typeof globalThis);
  const original = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  let authenticated = false;
  globalThis.fetch = async path => {
    if (String(path).endsWith('/login')) { authenticated = true; return Response.json({ ok: true }); }
    if (!authenticated) return Response.json({}, { status: 401 });
    return Response.json({ sessions: [{ id: 's', machine: 'm', runtime: 'r', localId: 'l', status: 'offline', controllable: false, summary: { cwd: '/work', state: 'idle', pending: false }, lastSeen: Date.now(), activity: [] }], machines: [], commands: [] });
  };
  try {
    const ui = render(React.createElement(App));
    fireEvent.change(await waitFor(() => ui.getByLabelText('Admin credential')), { target: { value: 'a'.repeat(64) } }); fireEvent.click(ui.getByRole('button', { name: 'Log in' }));
    const message = await waitFor(() => ui.getByLabelText('Message'));
    const scroll = ui.container.querySelector('.session-scroll') as HTMLElement;
    Object.defineProperties(scroll, { scrollHeight: { value: 1000, configurable: true }, clientHeight: { value: 200, configurable: true } });
    scroll.scrollTop = 800; fireEvent.scroll(scroll);
    scroll.scrollTop = 300; fireEvent.scroll(scroll);
    fireEvent.change(message, { target: { value: 'first' } }); fireEvent.keyDown(message, { key: 'Enter' });
    assert.equal(scroll.scrollTop, 300);
    scroll.scrollTop = 800; fireEvent.scroll(scroll);
    fireEvent.change(message, { target: { value: 'second' } }); fireEvent.keyDown(message, { key: 'Enter' });
    assert.equal(scroll.scrollTop, 1000);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, original); dom.window.close(); }
});
