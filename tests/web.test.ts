import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { visibleWindow } from './dom-safety.ts';
import { chooseOption } from './conversation-controls.ts';

test('App sidebar selection, machine filter, delivery modes, abort confirmation and invocation wording', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  visibleWindow(dom.window as unknown as Window & typeof globalThis);
  const old = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  const requests: { path: string; body?: any }[] = []; let authenticated = false;
  const session = { id: 'session-key', machine: 'machine-id', runtime: 'runtime-id', localId: 'local-id', summary: { cwd: '/full/workspace', state: 'idle', pending: false, branch: 'main' }, lastSeen: Date.now(), status: 'online', controllable: true, activity: [] };
  globalThis.fetch = async (path, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined; requests.push({ path: String(path), body });
    if (String(path).endsWith('/login')) { authenticated = true; return Response.json({ ok: true }); }
    if (!authenticated) return Response.json({}, { status: 401 });
    if (String(path).endsWith('/control')) return Response.json({ id: body.id, status: 'accepted' }, { status: 202 });
    return Response.json({ sessions: [session], machines: [{ id: 'machine-id', label: 'Laptop', revoked: 0 }], commands: [{ id: 'command-id', session: 'session-key', kind: 'prompt', status: 'invoked', created: Date.now() }, ...requests.filter(request => request.path.endsWith('/control')).map(request => ({ id: request.body.id, session: 'session-key', kind: request.body.control.kind, status: 'invoked', created: Date.now() }))] });
  };
  try {
    const ui = render(React.createElement(App));
    fireEvent.change(await waitFor(() => ui.getByLabelText('Admin credential')), { target: { value: 'a'.repeat(64) } }); fireEvent.click(ui.getByRole('button', { name: 'Log in' }));
    // The sidebar row no longer shows the path; the session row itself is the load signal.
    await waitFor(() => assert.ok(ui.getByRole('link', { name: /workspace.*Laptop/ })));
    assert.equal(ui.queryByText('/full/workspace'), null);
    assert.ok(ui.getByRole('complementary', { name: 'Session sidebar' }));
    fireEvent.click(ui.getByRole('button', { name: 'Filter sessions' })); assert.equal(ui.getByLabelText('Machine').getAttribute('title'), '1 authorized machines'); fireEvent.click(ui.getByRole('button', { name: 'Filter sessions' })); assert.ok(!ui.queryByLabelText('Machine'));
    assert.ok(ui.getByRole('navigation', { name: 'Sessions' }));
    assert.ok(ui.getByLabelText('Workspace controls'));
    const row = ui.getByRole('link', { name: /workspace.*Laptop/ });
    assert.ok(row.querySelector('.status-dot'));
    assert.equal(row.getAttribute('aria-current'), null);
    fireEvent.click(ui.getByRole('button', { name: 'Show sessions' })); assert.equal(ui.getByRole('button', { name: 'Hide sessions' }).getAttribute('aria-expanded'), 'true');
    fireEvent.click(row);
    assert.equal(row.getAttribute('aria-current'), 'page');
    assert.equal(ui.getByRole('button', { name: 'Show sessions' }).getAttribute('aria-expanded'), 'false');
    // The sidebar opens the conversation as a tab in the focused pane without changing the route.
    await waitFor(() => assert.equal(dom.window.document.querySelector('.workspace-view[data-focused]')?.getAttribute('data-view'), `session/${JSON.stringify(['machine-id', 'local-id'])}`));
    assert.equal(dom.window.location.pathname, '/');
    assert.ok(ui.getByRole('textbox', { name: 'Message session full/workspace' }));
    fireEvent.click(ui.getByRole('button', { name: 'Close tab: full/workspace' }));
    assert.equal(ui.queryByRole('textbox', { name: 'Message session full/workspace' }), null);
    // The row links to the session's address, which opens it as the main session.
    assert.equal(row.getAttribute('href'), '/s/session-key');
    dom.window.history.pushState(null, '', row.getAttribute('href')); dom.window.dispatchEvent(new dom.window.PopStateEvent('popstate'));
    await waitFor(() => assert.ok(dom.window.document.activeElement === ui.getByLabelText('Message')));
    fireEvent.click(ui.getByLabelText('Session details'));
    assert.ok(ui.getByText('machine-id'));
    assert.equal(ui.getByLabelText('Local session ID').getAttribute('title'), 'Copy Local session ID: local-id');
    assert.equal(ui.getAllByText('/full/workspace').length, 1);
    assert.equal(ui.queryByText(/Invoked means/), null);
    fireEvent.click(ui.getByRole('tab', { name: 'Activity' }));
    assert.ok(ui.getByText(/Control activity/));
    assert.ok(ui.getByText(/Dashboard actions for this session/));
    assert.ok(ui.getByText('Received by Pi'));
    fireEvent.click(ui.getByLabelText('Close session details'));
    await chooseOption(ui.getByLabelText('Delivery mode') as HTMLElement, 'steer');
    fireEvent.change(ui.getByLabelText('Message'), { target: { value: 'remote text' } });
    fireEvent.click(ui.getByRole('button', { name: 'Send' }));
    await waitFor(() => assert.equal(requests.filter(r => r.path.endsWith('/control')).length, 1));
    assert.deepEqual(requests.find(r => r.path.endsWith('/control'))?.body.control, { kind: 'steer', text: 'remote text' });
    await waitFor(() => assert.equal((ui.getByLabelText('Message') as HTMLTextAreaElement).value, ''));
    dom.window.confirm = () => false; fireEvent.click(ui.getByRole('button', { name: 'Abort' })); assert.equal(requests.filter(r => r.path.endsWith('/control')).length, 1);
    dom.window.confirm = () => true; fireEvent.click(ui.getByRole('button', { name: 'Abort' }));
    await waitFor(() => assert.equal(requests.filter(r => r.path.endsWith('/control')).length, 2));
    assert.equal(requests.filter(r => r.path.endsWith('/control'))[1].body.control.kind, 'abort');
    // Enter sends with the current delivery mode; Shift+Enter does not send; Escape only aborts when Pi is busy.
    fireEvent.change(ui.getByLabelText('Message'), { target: { value: 'typed text' } });
    fireEvent.keyDown(ui.getByLabelText('Message'), { key: 'Enter', shiftKey: true });
    assert.equal(requests.filter(r => r.path.endsWith('/control')).length, 2);
    fireEvent.keyDown(ui.getByLabelText('Message'), { key: 'Enter' });
    await waitFor(() => assert.equal(requests.filter(r => r.path.endsWith('/control')).length, 3), { timeout: 5000 });
    assert.deepEqual(requests.filter(r => r.path.endsWith('/control'))[2].body.control, { kind: 'steer', text: 'typed text' });
    dom.window.confirm = () => true;
    fireEvent.keyDown(ui.getByLabelText('Message'), { key: 'Escape' });
    assert.equal(requests.filter(r => r.path.endsWith('/control')).length, 3);
    fireEvent.click(ui.getByRole('button', { name: 'Filter sessions' }));
    await waitFor(() => assert.equal((ui.getByLabelText('Machine') as HTMLButtonElement).disabled, false));
    fireEvent.click(ui.getByLabelText('Machine')); fireEvent.click(ui.getByRole('option', { name: 'Laptop' }));
    assert.ok(ui.getByRole('region', { name: 'Work overview' }));
    assert.equal(row.getAttribute('aria-current'), null);
    // Every control was confirmed as invoked, so no saved copy stays on the device.
    await waitFor(() => assert.equal(dom.window.localStorage.getItem('starchoir-followups-v1'), null), { timeout: 5000 });
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, old); dom.window.close(); }
});

test('App login and empty onboarding explain protected terminal-only enrollment without creating sessions', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  visibleWindow(dom.window as unknown as Window & typeof globalThis);
  const old = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  let authenticated = false;
  const requests: string[] = [];
  globalThis.fetch = async path => {
    requests.push(String(path));
    if (String(path).endsWith('/login')) { authenticated = true; return Response.json({ ok: true }); }
    if (!authenticated) return Response.json({}, { status: 401 });
    return Response.json({ sessions: [], machines: [{ id: 'revoked-fixture', label: 'Retired', revoked: 1 }], commands: [] });
  };
  try {
    const ui = render(React.createElement(App));
    await waitFor(() => assert.ok(ui.getByLabelText('Admin credential')));
    assert.ok(ui.getByText(/using a local editor, outside any agent session/));
    assert.equal(ui.getByLabelText('Admin credential').getAttribute('type'), 'password');
    fireEvent.change(ui.getByLabelText('Admin credential'), { target: { value: 'a'.repeat(64) } });
    fireEvent.click(ui.getByRole('button', { name: 'Log in' }));
    fireEvent.click(await waitFor(() => ui.getByRole('button', { name: 'Filter sessions' }))); assert.equal(ui.getByLabelText('Machine').getAttribute('title'), '0 authorized machines');
    assert.ok(ui.getByText('Your terminal. A little closer.'));
    assert.ok(ui.getByText(/Pi connects through its coordinator extension/));
    assert.equal(ui.queryByRole('button', { name: 'New session' }), null);
    const guide = ui.getByText('How to authorize a machine');
    fireEvent.click(guide);
    assert.equal(guide.closest('details')?.open, true);
    assert.ok(ui.getByText(/Run these steps in separate terminals, outside Pi/));
    assert.ok(ui.getByText(/directory mode 0700, outside any project/));
    assert.ok(ui.getByText(/file mode 0600, parent 0700/));
    assert.ok(ui.getByText('node apps/coordinator/dist/cli.js enroll-token "$ENROLLMENT_FILE"'));
    assert.ok(ui.getByText(/node packages\/pi-extension\/dist\/enroll.js/));
    assert.ok(ui.getByText('/starchoir status'));
    assert.ok(ui.getByText(/Tokens expire after ten minutes and work once/));
    assert.equal(ui.queryByRole('textbox', { name: 'Message' }), null);
    assert.equal(requests.some(path => path.endsWith('/enroll') || path.endsWith('/control') || path.endsWith('/launch')), false);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, old); dom.window.close(); }
});

test('App busy delivery locks selection during dispatch, reports uncertainty without retry, and disables stale controls', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  visibleWindow(dom.window as unknown as Window & typeof globalThis);
  const old = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  const originalNow = Date.now;
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  const cwd = '/workspace/very-long-project-name/with/a/deeply/nested/full-working-directory';
  const machine = '11111111-2222-4333-8444-555555555555';
  const session = { id: 'session-key', machine, runtime: 'runtime-id', localId: 'local-id', summary: { name: 'Review the delivery flow', cwd, state: 'busy', pending: true }, lastSeen: Date.now(), status: 'online', controllable: true, activity: [{ at: Date.now(), event: 'tool_started' }] };
  let failInventory = false;
  let rejectControl: (reason: Error) => void = () => { throw new Error('No pending control'); };
  const controls: any[] = [];
  globalThis.fetch = async (path, init) => {
    if (String(path).endsWith('/control')) {
      controls.push(JSON.parse(String(init?.body)));
      return new Promise<Response>((_resolve, reject) => { rejectControl = reject; });
    }
    if (failInventory) throw new Error('fixture disconnected');
    return Response.json({ sessions: [session], machines: [{ id: machine, label: 'Development workstation', revoked: 0 }, { id: 'empty-machine', label: 'Other machine', revoked: 0 }], commands: [] });
  };
  try {
    const ui = render(React.createElement(App));
    await waitFor(() => assert.ok(ui.getByRole('link', { name: /Review the delivery flow/ })));
    fireEvent.click(ui.getByRole('button', { name: 'Filter sessions' })); fireEvent.click(ui.getByLabelText('Machine')); fireEvent.click(ui.getByRole('option', { name: 'Other machine' }));
    assert.ok(ui.getByText(/No sessions on this machine/));
    fireEvent.click(ui.getByLabelText('Machine')); fireEvent.click(ui.getByRole('option', { name: 'All machines' }));
    // Sidebar clicks open tabs in the focused pane; the session URL makes it the main session.
    dom.window.history.pushState(null, '', '/s/session-key'); fireEvent(dom.window as unknown as Window, new dom.window.PopStateEvent('popstate'));
    const row = ui.getByRole('link', { name: /Review the delivery flow/ });
    fireEvent.click(row);
    fireEvent.click(ui.getByLabelText('Session details'));
    assert.ok(ui.getByText(machine));
    assert.equal(ui.getAllByText(cwd).length, 1);
    fireEvent.click(ui.getByRole('tab', { name: 'Activity' }));
    assert.ok(ui.getByText('tool started'));
    fireEvent.click(ui.getByLabelText('Close session details'));
    assert.equal(ui.queryByText('Pi has messages queued.'), null);
    // Steer is the default and would go through while busy; Prompt is the one that locks.
    await chooseOption(ui.getByLabelText('Delivery mode') as HTMLElement, 'prompt');
    fireEvent.change(ui.getByLabelText('Message'), { target: { value: 'Wait for tools' } });
    assert.equal((ui.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled, true);
    fireEvent.submit(ui.getByLabelText('Message').closest('form')!);
    assert.equal(controls.length, 0);
    await chooseOption(ui.getByLabelText('Delivery mode') as HTMLElement, 'follow_up');
    fireEvent.click(ui.getByRole('button', { name: 'Send' }));
    assert.deepEqual(controls[0].control, { kind: 'follow_up', text: 'Wait for tools' });
    assert.equal(row.getAttribute('href'), '/s/session-key');
    assert.equal(fireEvent.click(row), false);
    if (!ui.queryByLabelText('Machine')) fireEvent.click(ui.getByRole('button', { name: 'Filter sessions' }));
    for (const name of ['Message', 'Machine', 'Delivery mode']) assert.equal((ui.getByLabelText(name) as HTMLInputElement).disabled, true);
    rejectControl(new Error('fixture network failure'));
    await waitFor(() => assert.ok(ui.getByText(/^Delivery unconfirmed, and later messages wait for it\. It clears by itself once it shows up in the conversation\. Otherwise send it again, recall it to edit, or dismiss it\./)));
    assert.equal(ui.getByLabelText('Queued message 1').textContent, 'Wait for tools');
    assert.equal((ui.getByLabelText('Message') as HTMLTextAreaElement).value, '');
    assert.ok(dom.window.localStorage.getItem('starchoir-followups-v1'));
    assert.equal(controls.length, 1);
    dom.window.confirm = () => true;
    fireEvent.keyDown(ui.getByLabelText('Message'), { key: 'Escape' });
    await waitFor(() => assert.equal(controls.length, 2));
    assert.equal(controls[1].control.kind, 'abort');
    rejectControl(new Error('fixture aborted'));
    failInventory = true;
    Date.now = () => originalNow() + 40000;
    const warning = await waitFor(() => ui.getByText('Waiting for a coordinator update. Messages stay on this device.'), { timeout: 2500 });
    assert.ok(warning.closest('.composer-area')); assert.ok(warning.compareDocumentPosition(ui.getByLabelText('Message')) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.equal((ui.getByRole('button', { name: 'Abort' }) as HTMLButtonElement).disabled, true);
    assert.equal((ui.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled, true);
    fireEvent.change(ui.getByLabelText('Message'), { target: { value: 'offline follow-up' } });
    assert.equal((ui.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled, false);
    fireEvent.keyDown(ui.getByLabelText('Message'), { key: 'Enter' });
    assert.equal(ui.getByLabelText(/^Queued message 2/).textContent, 'offline follow-up');
    assert.equal(controls.length, 2);
  } finally { Date.now = originalNow; cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, old); dom.window.close(); }
});

// The top bar always shows the coordinator icon; every other image comes from session content.
const contentImages = (document: Document) => [...document.querySelectorAll('img')].filter(img => !img.closest('.brand'));

function contentSession(rows: any[], overrides: any = {}) {
  const view = { generation: '11111111-2222-4333-8444-555555555555', since: Date.now() - 5000, mode: 'live', connected: true, gaps: 0, evicted: 0, rows, ...overrides };
  const session = {
    id: 'session-key', machine: 'machine-id', runtime: 'runtime-id', localId: 'local-id',
    summary: { name: 'Live session', cwd: '/workspace/project', state: 'idle', pending: false },
    lastSeen: Date.now(), status: 'online', controllable: true, activity: [],
    // Inventory carries only a summary; the rows come from /api/content for the selected session.
    content: { mode: view.mode, connected: view.connected, generation: view.generation, since: view.since, gaps: view.gaps, evicted: view.evicted, rowCount: view.rows.length },
  };
  return { session, view };
}

test('An offline session shows its persisted conversation tail', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  visibleWindow(dom.window as unknown as Window & typeof globalThis);
  const old = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  Object.defineProperty(dom.window.document, 'scrollingElement', { value: dom.window.document.documentElement, configurable: true });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  const { session, view } = contentSession([
    { at: Date.now() - 4000, row: { id: 'aaaaaaaa-1111-4333-8444-555555555555', kind: 'message', role: 'user', text: 'kept for later', state: 'complete', truncated: false } },
  ], { connected: false });
  globalThis.fetch = async (path) => {
    if (String(path).includes('/content')) return Response.json({ content: view });
    if (String(path).endsWith('/login')) return Response.json({ ok: true });
    return Response.json({ sessions: [session], machines: [{ id: 'machine-id', label: 'Laptop', revoked: 0 }], commands: [] });
  };
  try {
    const ui = render(React.createElement(App));
    fireEvent.click(await waitFor(() => ui.getByRole('link', { name: /Live session/ })));
    await waitFor(() => assert.ok(ui.getByText('kept for later')));
    // The tail stays visible with its disconnected notice, rather than an empty pane.
    assert.ok(ui.getByText('Disconnected. Entries reload when the session reconnects.'));
    assert.ok(ui.getByText('kept for later', { selector: '.markdown *' }));
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 60)); Object.assign(globalThis, old); dom.window.close(); }
});

test('Conversation renders untrusted content as inert text: no HTML injection and no script URLs', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  visibleWindow(dom.window as unknown as Window & typeof globalThis);
  const old = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  Object.defineProperty(dom.window.document, 'scrollingElement', { value: dom.window.document.documentElement, configurable: true });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  const payload = '<img src=x onerror="window.__pwned=1">\n<script>window.__pwned=1</script>\n\n[click](javascript:window.__pwned=1)\n**bold** and `code`';
  const { session, view } = contentSession([
    { at: Date.now(), row: { id: 'eeeeeeee-1111-4333-8444-555555555555', kind: 'message', role: 'assistant', text: payload, state: 'complete', truncated: false } },
  ]);
  globalThis.fetch = async (path) => {
    if (String(path).includes('/content')) return Response.json({ content: view });
    if (String(path).endsWith('/login')) return Response.json({ ok: true });
    return Response.json({ sessions: [session], machines: [{ id: 'machine-id', label: 'Laptop', revoked: 0 }], commands: [] });
  };
  try {
    const ui = render(React.createElement(App));
    fireEvent.click(await waitFor(() => ui.getByRole('link', { name: /Live session/ })));
    await waitFor(() => assert.ok(ui.getByText(/img src=x/)));
    assert.equal(dom.window.document.querySelectorAll('script').length + contentImages(dom.window.document).length, 0);
    assert.equal(dom.window.document.querySelector('a[href^="javascript:"]'), null);
    assert.equal((dom.window as any).__pwned, undefined);
    // Markdown outside the literal HTML block renders; script URLs are not anchors.
    const markdown = dom.window.document.querySelector('.markdown')!;
    assert.equal(markdown.querySelectorAll('strong').length, 1);
    assert.ok(markdown.querySelectorAll('code').length >= 1);
    assert.equal(markdown.querySelectorAll('a').length, 0);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 60)); Object.assign(globalThis, old); dom.window.close(); }
});

test('Dashboard-submitted busy messages appear above the composer until the queue drains', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/queued-session' });
  visibleWindow(dom.window as unknown as Window & typeof globalThis);
  const old = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  let pending = false; let observedPending = false; let delivered = false;
  const session = { id: 'queued-session', machine: 'machine', runtime: 'runtime', localId: 'local', summary: { name: 'Queued test', cwd: '/work', state: 'working', pending }, lastSeen: Date.now(), status: 'online', controllable: true, activity: [] };
  globalThis.fetch = async path => {
    if (String(path).endsWith('/control')) return Response.json({ status: 'invoked' });
    if (String(path).endsWith('/inventory')) observedPending ||= pending;
    if (String(path).includes('/content')) return Response.json({ content: { generation: '11111111-2222-4333-8444-555555555555', since: Date.now() - 5000, mode: 'live', connected: true, gaps: 0, evicted: 0, rows: delivered ? [{ at: Date.now(), row: { id: 'delivered-row', kind: 'message', role: 'user', text: 'Wait for results', state: 'complete', truncated: false } }] : [] } });
    return Response.json({ sessions: [{ ...session, summary: { ...session.summary, pending } }], machines: [{ id: 'machine', label: 'Machine', revoked: 0 }], commands: [] });
  };
  try {
    const ui = render(React.createElement(App));
    fireEvent.click(await waitFor(() => ui.getByRole('link', { name: /Queued test/ })));
    fireEvent.change(ui.getByLabelText('Message'), { target: { value: 'Wait for results' } });
    fireEvent.click(ui.getByRole('button', { name: 'Send' }));
    const region = await waitFor(() => ui.getByRole('region', { name: 'Message queue' }));
    assert.equal(ui.container.querySelector('.composer-area > .notice'), null);
    assert.equal(ui.queryByText('Sent to the coordinator. Waiting for Pi to receive it.'), null);
    await waitFor(() => assert.match(region.textContent ?? '', /Wait for results/));
    assert.ok(!region.querySelector('strong'));
    assert.equal(region.querySelector('.queue-meta')?.textContent, 'Steer · In Pi');
    assert.ok(region.closest('.session-scroll'));
    assert.equal(ui.getByLabelText('Message').closest('.session-scroll'), null);
    pending = true;
    await waitFor(() => assert.ok(observedPending), { timeout: 5000 });
    // The queue clears once the message shows up in the conversation.
    pending = false; delivered = true;
    await waitFor(() => assert.ok(!ui.queryByRole('region', { name: 'Message queue' })), { timeout: 5000 });
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 60)); Object.assign(globalThis, old); dom.window.close(); }
});
