import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';

test('a native send refused as offline during a bridge reload goes to the resumed runtime automatically', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/old', pretendToBeVisual: true });
  const old = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  const React = await import('react'); const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react'); const { App } = await import('../apps/web/src/App.tsx');
  const localId = 'claude:32be2849-7cad-4259-97f0-3622f8fb2a72'; const requests: any[] = []; const commands = new Map<string, any>(); let reloaded = false;
  const row = (id: string, runtime: string, status: string) => ({ id, machine: 'machine', localId, runtime, status, controllable: status === 'online', advancedControls: true, lastSeen: Date.now(), summary: { localId, cwd: '/work', state: 'idle', pending: false, nativeQueue: true }, activity: [] });
  globalThis.fetch = async (path, init) => {
    if (String(path).endsWith('/control')) {
      const request = JSON.parse(String(init?.body)); requests.push(request);
      const status = request.session === 'old' ? 'rejected_offline' : 'invoked'; if (status === 'rejected_offline') reloaded = true;
      commands.set(request.id, { ...request, kind: request.control.kind, created: Date.now(), status });
      return Response.json({ status });
    }
    return Response.json({ sessions: reloaded ? [row('old', 'r1', 'offline'), row('new', 'r2', 'online')] : [row('old', 'r1', 'online')], machines: [], commands: [...commands.values()] });
  };
  try {
    const ui = render(React.createElement(App)); const input = await waitFor(() => ui.getByLabelText('Message')) as HTMLTextAreaElement;
    await waitFor(() => assert.equal(input.disabled, false));
    fireEvent.change(input, { target: { value: 'ccrider?' } }); fireEvent.click(ui.getByLabelText('Send'));
    await waitFor(() => assert.equal(requests.length, 2), { timeout: 12000 });
    assert.deepEqual(requests.map(request => [request.session, request.control.text]), [['old', 'ccrider?'], ['new', 'ccrider?']]);
    assert.notEqual(requests[0].id, requests[1].id);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 60)); Object.assign(globalThis, old); dom.window.close(); }
});
