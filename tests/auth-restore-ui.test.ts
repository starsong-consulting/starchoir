import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { harness } from '../packages/test-fixtures/fakes.ts';
const inventory = { sessions: [{ id: 's', machine: 'm', runtime: 'r', localId: 'l', status: 'online', controllable: true, lastSeen: 1, orderAt: 1, summary: { name: 'Restored', cwd: '/work', state: 'idle', pending: false }, activity: [] }], machines: [{ id: 'm', label: 'Host' }], commands: [] };

for (const transient of [false, true]) test(`startup ${transient ? 'retries network errors without login' : 'restores its cookie without showing login or losing the URL/draft'}`, async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/s', pretendToBeVisual: true }); const old = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, fetch: globalThis.fetch }; Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  let release!: (response: Response) => void; let calls = 0; const first = new Promise<Response>(resolve => { release = resolve; });
  globalThis.fetch = async (_input, options) => { assert.equal(options?.credentials, 'same-origin'); if (++calls === 1) { if (transient) throw new TypeError('Offline fixture'); return first; } return Response.json(inventory); };
  const React = await import('react'); const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react'); const { App } = await import('../apps/web/src/App.tsx');
  try {
    const ui = render(React.createElement(App)); assert.ok(!ui.queryByLabelText('Admin credential')); assert.ok(ui.getByText('Connecting…'));
    if (transient) { await waitFor(() => assert.ok(ui.getByRole('button', { name: 'Retry connection' }))); assert.ok(!ui.queryByLabelText('Admin credential')); fireEvent.click(ui.getByRole('button', { name: 'Retry connection' })); } else release(Response.json(inventory));
    await waitFor(() => assert.ok(ui.queryByLabelText('Message'))); assert.equal(dom.window.location.pathname, '/s/s'); fireEvent.change(ui.getByLabelText('Message'), { target: { value: 'Survives hard reload' } }); ui.unmount(); const restored = render(React.createElement(App)); assert.ok(!restored.queryByLabelText('Admin credential')); await waitFor(() => assert.equal((restored.getByLabelText('Message') as HTMLTextAreaElement).value, 'Survives hard reload')); assert.equal(dom.window.location.pathname, '/s/s');
  } finally { release(Response.json(inventory)); cleanup(); await new Promise(resolve => setTimeout(resolve, 60)); Object.assign(globalThis, old); dom.window.close(); }
});

test('confirmed sign-out supports password-manager autofill and optional remembered cookies without storing tokens', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/s', pretendToBeVisual: true }); const old = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, fetch: globalThis.fetch }; Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement }); let signed = false; let body: any;
  globalThis.fetch = async (input, options) => { if (String(input).endsWith('/login')) { body = JSON.parse(String(options?.body)); signed = true; return Response.json({ ok: true }); } return signed ? Response.json(inventory) : Response.json({}, { status: 401 }); };
  const React = await import('react'); const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react'); const { App } = await import('../apps/web/src/App.tsx');
  try {
    const ui = render(React.createElement(App)); await waitFor(() => assert.ok(ui.queryByLabelText('Admin credential'))); const credential = ui.getByLabelText('Admin credential') as HTMLInputElement; assert.equal(credential.autocomplete, 'current-password'); credential.value = 'a'.repeat(64);
    fireEvent.click(ui.getByRole('checkbox', { name: /Keep me signed in/ })); fireEvent.click(ui.getByRole('button', { name: 'Log in' })); await waitFor(() => assert.ok(ui.queryByLabelText('Message'))); assert.ok(body.token === 'a'.repeat(64)); assert.equal(body.remember, true);
    for (let i = 0; i < dom.window.localStorage.length; i++) assert.ok(!dom.window.localStorage.getItem(dom.window.localStorage.key(i)!)!.includes('a'.repeat(64)));
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 60)); Object.assign(globalThis, old); dom.window.close(); }
});

test('remembered authentication uses a bounded HttpOnly cookie and preserves the shorter default', async () => {
  const h = await harness();
  try {
    const token = readFileSync(join(h.dir, 'admin-token'), 'utf8').trim();
    for (const remember of [false, true]) { const response = await h.request('/api/login', { token, ...(remember ? { remember } : {}) }); assert.equal(response.status, 200); const cookie = response.headers.get('set-cookie')!; assert.ok(cookie.includes('Secure; HttpOnly; SameSite=Strict')); assert.ok(cookie.includes(`Max-Age=${remember ? 2592000 : 28800}`)); }
    assert.equal((await h.request('/api/login', { token, remember: 'yes' })).status, 400);
  } finally { await h.close(); }
});
