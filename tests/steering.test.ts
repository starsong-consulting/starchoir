import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { nextSteering, steeringTarget, type QueuedSteering } from '../apps/web/src/steering.ts';

const item: QueuedSteering = { id: 'q', session: 'old', machine: 'm', localId: 'l', text: 'steer', state: 'queued' };
function echoedSteers(requests: { id: string; control: { text: string } }[]) {
  return Response.json({ content: { generation: '11111111-2222-4333-8444-555555555555', since: 0, mode: 'live', connected: true, gaps: 0, evicted: 0,
    rows: requests.map(request => ({ at: Date.now(), row: { id: request.id, kind: 'message', role: 'user', text: request.control.text, state: 'complete', truncated: false } })),
  } });
}
test('steering targets its conversation, handles a unique reconnected runtime, and preserves FIFO', () => {
  const old = { id: 'old', machine: 'm', localId: 'l', controllable: true };
  const fresh = { ...old, id: 'fresh' };
  assert.equal(steeringTarget(item, [old, fresh])?.id, 'old');
  assert.equal(steeringTarget(item, [{ ...old, controllable: false }, fresh])?.id, 'fresh');
  assert.equal(steeringTarget(item, [fresh, { ...fresh, id: 'other' }]), undefined);
  assert.equal(steeringTarget(item, [{ ...fresh, machine: 'another' }]), undefined);
  assert.equal(nextSteering([item], [old], 1)?.item.id, 'q');
  assert.equal(nextSteering([{ ...item, text: ' ' }, { ...item, id: 'later' }], [old], 1), undefined);
  assert.equal(nextSteering([{ ...item, state: 'uncertain' }, { ...item, id: 'later' }], [old], 1), undefined);
  const upload = { id: 'upload', uploadId: 'upload', token: '[File 1]', name: 'a', type: '', size: 1, lastModified: 0, offset: 0 };
  assert.equal(nextSteering([{ ...item, uploads: [upload], uploadStatus: 'attention' }, { ...item, id: 'later' }], [old], 1), undefined);
  assert.equal(nextSteering([{ ...item, uploads: [upload], uploadStatus: 'uploading' }, { ...item, id: 'other', localId: 'different' }], [old, { ...old, id: 'other-target', localId: 'different' }], 1)?.item.id, 'other');
  assert.equal(nextSteering([{ ...item, afterInventory: 10 }], [old], 10), undefined);
  assert.ok(nextSteering([{ ...item, afterInventory: 10 }], [old], 11));
});

test('offline steering stays editable, removes locally, and sends in order to a unique resumed runtime', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/old', pretendToBeVisual: true });
  const original = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  const session = { id: 'old', machine: 'm', localId: 'l', runtime: 'old-runtime', summary: { cwd: '/work', state: 'idle', pending: false }, status: 'offline', controllable: false, lastSeen: Date.now(), activity: [] };
  let online = false;
  const requests: any[] = []; const outcomes = new Map<string, string>();
  globalThis.fetch = async (path, init) => {
    if (String(path).endsWith('/control')) { const request = JSON.parse(String(init?.body)); requests.push(request); outcomes.set(request.id, 'invoked'); return Response.json({ status: 'accepted' }, { status: 202 }); }
    if (String(path).includes('/content?')) return echoedSteers(requests);
    return Response.json({ sessions: [session, ...(online ? [{ ...session, id: 'new', runtime: 'new-runtime', status: 'online', controllable: true }] : [])], machines: [{ id: 'm', label: 'Machine', revoked: 0 }], commands: [...outcomes].map(([id, status]) => ({ id, session: 'new', kind: 'steer', status, created: Date.now() })) });
  };
  try {
    const ui = render(React.createElement(App));
    const message = await waitFor(() => ui.getByLabelText('Message'));
    assert.equal((message as HTMLTextAreaElement).disabled, false);
    fireEvent.change(message, { target: { value: 'first' } }); fireEvent.keyDown(message, { key: 'Enter' });
    assert.equal(requests.length, 0);
    assert.equal((message as HTMLTextAreaElement).value, '');
    fireEvent.click(ui.getByRole('button', { name: 'Queued message 1, click to edit' }));
    fireEvent.change(ui.getByLabelText('Queued message 1'), { target: { value: 'edited first' } });
    fireEvent.blur(ui.getByLabelText('Queued message 1'));
    fireEvent.change(message, { target: { value: 'remove me' } }); fireEvent.keyDown(message, { key: 'Enter' });
    fireEvent.click(ui.getAllByRole('button', { name: 'Remove from queue' })[1]);
    assert.equal(ui.queryByLabelText(/Queued message 2/), null);
    fireEvent.change(message, { target: { value: 'second' } }); fireEvent.keyDown(message, { key: 'Enter' });
    assert.ok(dom.window.localStorage.getItem('starchoir-followups-v1'));
    online = true;
    await waitFor(() => assert.equal(requests.length, 2), { timeout: 5000 });
    assert.deepEqual(requests.map(request => [request.session, request.control]), [['new', { kind: 'steer', text: 'edited first' }], ['new', { kind: 'steer', text: 'second' }]]);
    await waitFor(() => assert.ok(!ui.queryByRole('region', { name: 'Message queue' })), { timeout: 5000 });
    assert.equal(ui.getByRole('button', { name: 'Show sessions' }).textContent, ''); assert.ok(ui.getByRole('button', { name: 'Show sessions' }).querySelector('svg[aria-hidden="true"]'));
    assert.equal(ui.getByLabelText('Session details').textContent, ''); assert.ok(ui.getByLabelText('Session details').querySelector('svg[aria-hidden="true"]'));
    assert.equal(ui.container.querySelector('.workspace-sidebar-header .brand img')?.getAttribute('src'), '/icon.svg');
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, original); dom.window.close(); }
});

test('a late receipt keeps a steer visible only until the Pi-assigned transcript row arrives', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/s', pretendToBeVisual: true });
  const original = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  const requests: any[] = []; const outcomes = new Map<string, string>(); let pending = false;
  const created = Date.now() - 45_000;
  globalThis.fetch = async (path, init) => {
    if (String(path).endsWith('/control')) {
      const request = JSON.parse(String(init?.body)); requests.push(request);
      if (requests.length === 1) outcomes.set(request.id, 'rejected_busy');
      else { outcomes.set(request.id, 'invoked'); pending = true; }
      return Response.json({ status: 'accepted' }, { status: 202 });
    }
    if (String(path).includes('/content?')) {
      const rows = pending ? [] : requests.filter(request => outcomes.get(request.id) === 'invoked').map(request => ({ at: created + 520, row: { id: 'pi-transcript-uuid', kind: 'message', role: 'user', text: request.control.text, state: 'complete', truncated: false } }));
      return Response.json({ content: { generation: 'g', since: 0, mode: 'live', connected: true, gaps: 0, evicted: 0, rows } });
    }
    return Response.json({ sessions: [{ id: 's', machine: 'm', localId: 'l', summary: { cwd: '/work', state: 'working', pending }, status: 'online', controllable: true, lastSeen: Date.now(), activity: [] }], machines: [], commands: [...outcomes].map(([id, status]) => ({ id, session: 's', kind: 'steer', status, created })) });
  };
  try {
    const ui = render(React.createElement(App));
    const message = await waitFor(() => ui.getByLabelText('Message'));
    fireEvent.change(message, { target: { value: 'steer through busy result' } }); fireEvent.keyDown(message, { key: 'Enter' });
    await waitFor(() => assert.equal(requests.length, 1));
    await waitFor(() => assert.equal(requests.length, 2), { timeout: 6000 });
    assert.notEqual(requests[0].id, requests[1].id);
    assert.deepEqual(requests.map(request => request.control), [{ kind: 'steer', text: 'steer through busy result' }, { kind: 'steer', text: 'steer through busy result' }]);
    await waitFor(() => assert.ok(ui.getByText('Steer · In Pi')), { timeout: 6000 });
    pending = false;
    await waitFor(() => assert.ok(!ui.queryByRole('region', { name: 'Message queue' })), { timeout: 6000 });
    assert.equal(requests.length, 2, 'the transcript echo never sends another command');
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, original); dom.window.close(); }
});

test('unconfirmed steering is not replayed and holds later messages until audit confirms delivery', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/old', pretendToBeVisual: true });
  const original = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  let online = false; let confirmed = false;
  const requests: any[] = [];
  globalThis.fetch = async (path, init) => {
    if (String(path).endsWith('/control')) {
      requests.push(JSON.parse(String(init?.body)));
      if (requests.length === 1) throw new Error('response lost');
      return Response.json({ status: 'accepted' });
    }
    if (String(path).includes('/content?')) return echoedSteers(confirmed ? requests : []);
    return Response.json({ sessions: [{ id: 'old', machine: 'm', localId: 'l', summary: { cwd: '/work', state: 'idle', pending: false }, status: online ? 'online' : 'offline', controllable: online, lastSeen: Date.now(), activity: [] }], machines: [], commands: confirmed ? requests.map(request => ({ id: request.id, session: 'old', kind: 'steer', status: 'invoked', created: Date.now() })) : [] });
  };
  try {
    const ui = render(React.createElement(App));
    const message = await waitFor(() => ui.getByLabelText('Message'));
    for (const text of ['first', 'later']) { fireEvent.change(message, { target: { value: text } }); fireEvent.keyDown(message, { key: 'Enter' }); }
    online = true;
    await waitFor(() => assert.ok(ui.getByText(/Delivery unconfirmed, and later messages wait for it\./)), { timeout: 5000 });
    assert.equal(requests.length, 1);
    assert.equal(ui.getByLabelText('Queued message 1').matches('textarea,[role=button]'), false);
    await new Promise(resolve => setTimeout(resolve, 2300));
    assert.equal(requests.length, 1);
    confirmed = true;
    await waitFor(() => assert.equal(requests.length, 2), { timeout: 5000 });
    assert.equal(requests[1].control.text, 'later');
    assert.notEqual(requests[0].id, requests[1].id);
    await waitFor(() => assert.ok(!ui.queryByRole('region', { name: 'Message queue' })), { timeout: 5000 });
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, original); dom.window.close(); }
});

test('slow content does not block inventory polling', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/old', pretendToBeVisual: true });
  const original = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, waitFor, cleanup } = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  let inventories = 0;
  globalThis.fetch = async path => {
    if (String(path).includes('/content?')) return new Promise<Response>(() => {});
    inventories++;
    return Response.json({ sessions: [{ id: 'old', machine: 'm', localId: 'l', summary: { cwd: '/work', state: 'idle', pending: false }, status: 'online', controllable: true, lastSeen: Date.now(), activity: [] }], machines: [], commands: [] });
  };
  try {
    const ui = render(React.createElement(App));
    await waitFor(() => assert.ok(ui.getByLabelText('Message')));
    const initial = inventories;
    await waitFor(() => assert.ok(inventories > initial), { timeout: 3500 });
    assert.equal(ui.queryByText(/Lost touch/), null);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, original); dom.window.close(); }
});

test('human input batching selects only a compatible FIFO prefix, without splitting oversized or uncertain inputs', async () => {
  const { nextHumanBatch } = await import('../apps/web/src/steering.ts');
  const head = { ...item, mode: 'prompt' as const, text: 'first' };
  const later = { ...head, id: 'later', mode: 'follow_up' as const, text: 'second\n[file](/tmp/a%20b)' };
  const prefix = (middle: Partial<QueuedSteering>) => nextHumanBatch([head, { ...later, ...middle }, { ...later, id: 'last' }], head, 1).map(row => row.id);
  assert.deepEqual(prefix({}), ['q', 'later', 'last']);
  for (const barrier of [{ state: 'uncertain' }, { state: 'sending' }, { text: 'x'.repeat(33000) }, { text: '漢'.repeat(12000) }, { session: 'replacement' }, { batchBoundary: 'after-control' }, { expectedTurnId: 'turn' }, { mode: 'steer' }] as const) assert.deepEqual(prefix(barrier), ['q']);
});
