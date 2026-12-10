import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';

test('a resume offer counts down and sends the operator\'s choice once', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example', pretendToBeVisual: true });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const library = await import('@testing-library/react');
  const { ThreadResumeOffers } = await import('../apps/web/src/ThreadResumeOffers.tsx');
  const calls: { path: string; body: unknown }[] = [];
  const offer = { id: '3f2a9c1e-0000-4000-8000-000000000001', session: 'm/r/l', name: 'Design Refresh', from: 'Sunfield', excerpt: 'Pick it up again', dueAt: Date.now() + 8_000 };
  try {
    const ui = library.render(React.createElement(ThreadResumeOffers, { offers: [offer, { ...offer, id: '3f2a9c1e-0000-4000-8000-000000000002', name: 'Other thread' }], call: async (path, body) => { calls.push({ path, body }); } }));
    assert.ok(ui.getByText('Design Refresh has ended'));
    assert.ok(ui.getAllByText(/Resuming it to deliver the message in [78] s\./).length === 2);
    library.fireEvent.click(ui.getAllByRole('button', { name: 'Don\'t resume' })[0]);
    library.fireEvent.click(ui.getByRole('button', { name: 'Resume now' }));
    assert.deepEqual(calls, [{ path: 'thread-resume-offers', body: { id: offer.id, resume: false } }, { path: 'thread-resume-offers', body: { id: '3f2a9c1e-0000-4000-8000-000000000002', resume: true } }]);
    assert.equal(ui.queryByRole('region', { name: 'Thread resume offers' }), null);
  } finally { library.cleanup(); Object.assign(globalThis, original); dom.window.close(); }
});
