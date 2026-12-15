import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { visibleWindow } from './dom-safety.ts';

test('slow mail decisions, grants and revocations complete without duplicate requests', async t => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://test.example/s/local?mail=held-2' });
  visibleWindow(dom.window as unknown as Window & typeof globalThis);
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, HTMLDialogElement: globalThis.HTMLDialogElement, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLDialogElement: dom.window.HTMLDialogElement });
  const React = await import('react');
  const { render, fireEvent, cleanup } = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  const deadlines = new Map<AbortController, number>();
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const controller = new AbortController(); deadlines.set(controller, ms); return controller.signal;
  });
  const changes: string[] = [];
  const session = { id: 'local', machine: 'm', localId: 'chat', runtime: 'run', status: 'online', controllable: true, summary: { cwd: '/work', state: 'idle', pending: false }, lastSeen: Date.now(), activity: [] };
  globalThis.fetch = async (path, init) => {
    if (path === '/api/agent-mail/preview') return Response.json({ kind: 'held', id: 2, ticket: 'ticket', agent: 'Bot', account: 'work',
      sender: 'a@example.com', to: ['b@example.com'], cc: [], bcc: [], envelope: ['b@example.com'], text: 'Hello', subject: 'Subject', attachments: [] });
    if (path === '/api/agent-mail/decide' || path === '/api/agent-mail/session') {
      const { operation } = JSON.parse(String(init?.body));
      if (operation?.action !== 'list') {
        changes.push(operation?.action ?? 'send');
        // Advance the deadline through the slow bridge call and both queue reads.
        for (const [controller, ms] of deadlines) if (ms <= 55_000) controller.abort();
        init?.signal?.throwIfAborted();
      }
      if (!operation) return Response.json({ status: 'sent' });
      return Response.json({ connected: true, accounts: [{ alias: 'work', email: 'me@example.org' }], grants: operation.action === 'grant' ? [operation] : [] });
    }
    if (path === '/api/agent-mail') return Response.json({ pending: [], activity: [] });
    return Response.json({ sessions: [session], machines: [], commands: [], mailVersion: 1 });
  };
  try {
    const ui = render(React.createElement(App));
    fireEvent.click(await ui.findByRole('button', { name: 'Send message' }));
    fireEvent.click(ui.getByRole('button', { name: 'Confirm: Send message' }));
    await ui.findByText('Message sent.');
    fireEvent.click(ui.getByLabelText('Close dialog'));
    fireEvent.click(ui.getByLabelText('Session details'));
    fireEvent.click(ui.getByRole('tab', { name: 'Manage' }));
    fireEvent.click(await ui.findByRole('checkbox', { name: 'All recipients on this account' }));
    fireEvent.click(ui.getByRole('button', { name: 'Allow direct send to anyone' }));
    fireEvent.click(await ui.findByRole('button', { name: 'Revoke' }));
    await ui.findByText('No direct send permissions.');
    assert.deepEqual(changes, ['send', 'grant', 'revoke']);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, original); dom.window.close(); }
});

test('a session can receive and lose a direct send grant without changing the shared agent', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://test.example/?mail=permission-9' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, cleanup } = await import('@testing-library/react');
  const { SessionMail } = await import('../apps/web/src/SessionMail.tsx');
  const { useAgentMail } = await import('../apps/web/src/AgentMail.tsx');
  const calls: unknown[] = [];
  const api = async (path: string, input: any): Promise<any> => {
    if (path === 'agent-mail/preview') return { kind: 'permission', id: 9, ticket: 'ticket', agent: 'Sales', account: 'work', recipient: 'x@example.org', session: 'machine/chat', runtime: 'run', reason: 'Updates' };
    if (path === 'agent-mail/decide') { calls.push(input); return { status: 'forever' }; }
    if (path !== 'agent-mail/session') return { pending: [], activity: [] };
    if (input.operation.action !== 'list') calls.push(input);
    return { connected: true, accounts: [{ alias: 'work', email: 'me@example.org' }], grants: input.operation.action === 'grant' ? [input.operation] : [] };
  };
  function View() { return useAgentMail(1, api).dialog; }
  try {
    const ui = render(React.createElement(View));
    fireEvent.click(await ui.findByRole('button', { name: 'Allow until revoked' }));
    assert.ok(ui.getByText('x@example.org')); assert.ok(ui.getByText(/machine\/chat/));
    assert.deepEqual(calls, []);
    fireEvent.click(ui.getByRole('button', { name: 'Confirm: Allow until revoked' }));
    await ui.findByText('Allowed until revoked.');
    assert.deepEqual(calls, [{ ticket: 'ticket', choice: 'forever' }]);
    cleanup();
    const pane = render(React.createElement(SessionMail, { session: 'local', api }));
    fireEvent.click(await pane.findByRole('checkbox', { name: 'All recipients on this account' }));
    fireEvent.click(pane.getByRole('button', { name: 'Allow direct send to anyone' }));
    fireEvent.click(await pane.findByRole('button', { name: 'Revoke' }));
    await pane.findByText('No direct send permissions.');
    assert.deepEqual(calls.slice(1), [
      { session: 'local', operation: { action: 'grant', account: 'work', recipient: '', duration: 'once' } },
      { session: 'local', operation: { action: 'revoke', account: 'work', recipient: '' } }
    ]);
  } finally { cleanup(); dom.window.close(); Object.assign(globalThis, original); }
});

test('mail push link previews inert text with actual recipients and requires explicit confirmation', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://test.example/?mail=held-2' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, cleanup } = await import('@testing-library/react');
  const { useAgentMail } = await import('../apps/web/src/AgentMail.tsx');
  const decisions: unknown[] = [];
  const api = async (path: string, input?: unknown) => {
    if (path === 'agent-mail/preview') return { kind: 'held', id: 2, ticket: 'ticket', agent: 'Bot', account: 'fixture',
      sender: 'a@example.com', to: ['b@example.com'], cc: [], bcc: ['private@example.com'], envelope: ['b@example.com', 'private@example.com'],
      text: '<img src="https://tracker.example">', html: '<script>danger()</script>', attachments: [], subject: 'Subject' };
    if (path === 'agent-mail/decide') { decisions.push(input); return { status: 'sent' }; }
    const activity = ['search', 'search', 'search', 'draft_create', 'draft_create', 'send'].map((operation, i) => ({
      id: 8 - i, ts: new Date(Date.now() - i * 1000).toISOString(), agent: 'Studio', account: i === 2 ? 'other' : 'work', operation, outcome: i === 5 ? 'deny' : 'allow'
    }));
    return { pending: path === 'agent-mail/queue' ? [{ id: 3, kind: 'held', agent: 'Studio', account: 'work', subject: 'Print proof', created_at: new Date().toISOString() }] : [], activity };
  };
  function View() { const mail = useAgentMail(1, api); return React.createElement(React.Fragment, null, mail.trigger, mail.dialog); }
  try {
    const ui = render(React.createElement(View));
    const send = await ui.findByRole('button', { name: 'Send message' });
    assert.ok(ui.getByText('private@example.com'));
    assert.equal(document.querySelector('dialog img, dialog script, dialog iframe'), null);
    fireEvent.click(send);
    assert.ok(ui.getByText('b@example.com, private@example.com'));
    fireEvent.click(ui.getByRole('button', { name: 'Cancel' }));
    assert.equal(decisions.length, 0);
    fireEvent.click(ui.getByRole('button', { name: 'Send message' }));
    fireEvent.click(ui.getByRole('button', { name: 'Confirm: Send message' }));
    await ui.findByText('Message sent.');
    assert.deepEqual(decisions, [{ ticket: 'ticket', choice: 'send' }]);
    assert.equal(ui.queryByRole('button', { name: 'Send message' }), null);
    fireEvent.click(ui.getByRole('button', { name: 'Back to queue' }));
    await ui.findByRole('button', { name: 'Review Print proof' });
    assert.equal(ui.getAllByRole('row').length, 6);
    assert.ok(ui.getByText('×2'));
    assert.equal(ui.getAllByText('Create draft').length, 2);
    fireEvent.change(ui.getByLabelText('Activity type'), { target: { value: 'attention' } });
    assert.equal(ui.getAllByRole('row').length, 2);
    assert.ok(ui.getByText('Denied'));
    fireEvent.change(ui.getByLabelText('Filter mail activity'), { target: { value: 'missing' } });
    assert.ok(ui.getByText('No matching activity'));
    fireEvent.click(ui.getByRole('button', { name: 'Clear filters' }));
    assert.equal(ui.getAllByRole('row').length, 6);
  } finally { cleanup(); await new Promise<void>(resolve => setImmediate(resolve)); dom.window.close(); Object.assign(globalThis, original); }
});
