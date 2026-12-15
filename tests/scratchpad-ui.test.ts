import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

test('a delayed agent update does not replace text being edited', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const saved = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
  let tick!: () => void; let resolveRead!: (value: Response) => void; let reads = 0;
  dom.window.setInterval = ((fn: () => void) => { tick = fn; return 1; }) as typeof dom.window.setInterval;
  dom.window.clearInterval = () => {};
  globalThis.fetch = async () => {
    if (++reads === 1) return new Response(JSON.stringify({ text: 'initial' }), { status: 200 });
    return new Promise<Response>(resolve => { resolveRead = resolve; });
  };
  const React = await import('react');
  const { render, waitFor, fireEvent, act, cleanup } = await import('@testing-library/react');
  const { Scratchpad } = await import('../apps/web/src/Scratchpad.tsx');
  try {
    const ui = render(React.createElement(Scratchpad, { session: 'session' }));
    const field = ui.getByLabelText('Scratchpad Markdown') as HTMLTextAreaElement;
    await waitFor(() => assert.equal(field.value, 'initial'));
    await act(async () => { tick(); });
    fireEvent.change(field, { target: { value: 'typing' } });
    await act(async () => { resolveRead(new Response(JSON.stringify({ text: 'agent update' }), { status: 200 })); });
    assert.equal(field.value, 'typing');
    assert.match(ui.container.textContent!, /Unsaved changes/);
  } finally {
    cleanup(); Object.assign(globalThis, { window: saved.window, document: saved.document, fetch: saved.fetch });
    if (saved.navigator) Object.defineProperty(globalThis, 'navigator', saved.navigator); else Reflect.deleteProperty(globalThis, 'navigator');
    dom.window.close();
  }
});
