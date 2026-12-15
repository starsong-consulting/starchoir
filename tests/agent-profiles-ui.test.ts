import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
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
    const scope = ui.getByLabelText(/^Apply to/) as HTMLSelectElement;
    const save = ui.getByRole('button', { name: 'Save profiles' }) as HTMLButtonElement;
    assert.ok(save.disabled);
    const profiles = ui.getByText('Profiles', { selector: 'summary' }).closest('details')!;
    assert.equal(profiles.open, false);
    fireEvent.click(profiles.querySelector('summary')!);
    fireEvent.click(ui.getByRole('button', { name: 'Duplicate profile' }));
    const copy = ui.getByRole('textbox', { name: 'Duplicate profile' });
    fireEvent.change(copy, { target: { value: 'Developer' } });
    assert.match(ui.getByRole('alert').textContent!, /already in use/);
    fireEvent.change(copy, { target: { value: 'My copy' } });
    fireEvent.click(ui.getByRole('button', { name: 'Create' }));
    assert.ok(ui.getByText('Unsaved shared library changes'));
    fireEvent.click(ui.getByRole('button', { name: 'Discard' }));
    assert.equal(ui.queryByText('My copy'), null);
    assert.ok(save.disabled);
    fireEvent.change(select, { target: { value: 'Reviewer' } });
    assert.ok(scope.disabled);
    assert.match(ui.container.querySelector('pre')!.textContent!, /Review independently/);
    fireEvent.click(ui.getByRole('button', { name: 'Save profiles' }));
    await ui.findByText(/Saved\. Applies/);
    assert.deepEqual(writes, [{ session: 'target', scope: 'session', selected: 'Reviewer', library: defaults, revision: 3 }]);
  } finally { cleanup(); await setImmediate(); Object.assign(globalThis, original); dom.window.close(); }
});

test('session settings list repository profiles first and report invalid files', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://test.example' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, cleanup } = await import('@testing-library/react');
  const { AgentProfiles } = await import('../apps/web/src/AgentProfiles.tsx');
  const writes: any[] = [];
  const repo = { key: 'web', label: 'Web specialist', description: 'Use for UI changes.', instructions: 'Check the design system.' };
  const api = async (_path: string, body?: unknown) => {
    if (body) writes.push(body);
    return { connected: true, revision: 1, model: 'openai-codex/gpt-6.3-astra', library: defaults, assignments: { global: null, session: null }, repoProfiles: { status: 'ok' as const, profiles: [repo] } };
  };
  try {
    const ui = render(React.createElement(AgentProfiles, { session: 'target', api }));
    const active = await ui.findByLabelText(/^Active profile/) as HTMLSelectElement;
    assert.deepEqual([...active.querySelectorAll('optgroup')].map(group => group.label), ['Repository', 'Shared library']);
    assert.match(ui.container.textContent!, /Use for UI changes\./);
    fireEvent.change(active, { target: { value: 'repository:web' } });
    assert.match(ui.container.querySelector('pre')!.textContent!, /Check the design system/);
    fireEvent.click(ui.getByRole('button', { name: 'Save profiles' }));
    await ui.findByText(/Saved\. Applies/);
    assert.equal(writes[0].selected, 'repository:web');
    cleanup();
    const invalid = async () => ({ ...await api(''), repoProfiles: { status: 'invalid' as const, error: 'Bad JSON' } });
    const broken = render(React.createElement(AgentProfiles, { session: 'target', api: invalid }));
    assert.match((await broken.findByText(/Invalid repository profiles/)).textContent!, /Bad JSON/);
    assert.equal(broken.container.querySelector('optgroup[label="Repository"]'), null);
  } finally { cleanup(); await setImmediate(); Object.assign(globalThis, original); dom.window.close(); }
});
