import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { defaults } from '../packages/protocol/src/agent-profiles.ts';

test('profile editor previews Terra without orchestration and saves only the current scope', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://test.example' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, cleanup } = await import('@testing-library/react');
  const { AgentProfiles } = await import('../apps/web/src/AgentProfiles.tsx');
  const writes: unknown[] = [];
  const api = async (_path: string, body?: unknown) => {
    if (body) writes.push(body);
    return { connected: true, revision: 3, model: 'openai-codex/gpt-6.1-terra', library: defaults, assignments: { global: 'Tech Lead', session: null } };
  };
  try {
    const ui = render(React.createElement(AgentProfiles, { session: 'target', api }));
    const select = await ui.findByLabelText(/^Active profile/);
    assert.match(ui.container.querySelector('pre')!.textContent!, /Developer/);
    assert.doesNotMatch(ui.container.querySelector('pre')!.textContent!, /Tech Lead/);
    fireEvent.change(select, { target: { value: 'Reviewer' } });
    assert.match(ui.container.querySelector('pre')!.textContent!, /Review independently/);
    fireEvent.click(ui.getByRole('button', { name: 'Save profiles' }));
    await ui.findByText(/Saved\. Applies/);
    assert.deepEqual(writes, [{ session: 'target', scope: 'session', selected: 'Reviewer', library: defaults, revision: 3 }]);
  } finally { cleanup(); Object.assign(globalThis, original); dom.window.close(); }
});
