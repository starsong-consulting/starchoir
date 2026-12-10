import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { randomUUID } from 'node:crypto';

test('secret requests use isolated new-password fields, mask values and never store recovery data or submit chat answers', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const old = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { SecretDialog } = await import('../apps/web/src/SecretInput.tsx');
  const value = 'private-test-token'; let sent: any; let cancelled: any;
  const request = { id: randomUUID(), secret: true as const, questions: [{ question: 'Provide API credential', header: 'Secret', multiSelect: false, options: [{ label: 'Yes', description: '' }, { label: 'No', description: '' }] }] };
  globalThis.fetch = async (url, init) => { assert.equal(url, '/api/files'); sent = JSON.parse(String(init?.body)); return Response.json({ complete: true, path: '/private/secrets/random' }); };
  try {
    const props = { session: 'session', request, available: true, questionRef: React.createRef<HTMLElement>(), cancel: async (response: unknown) => { cancelled = response; } };
    const ui = render(React.createElement(SecretDialog, props));
    const input = ui.getByLabelText('Secret value') as HTMLInputElement;
    assert.equal(input.type, 'password'); assert.equal(input.autocomplete, 'new-password');
    assert.equal(input.value, ''); assert.equal(input.id, `private-secret-${request.id}`); assert.equal(input.name, input.id);
    for (const attribute of ['data-1p-ignore', 'data-lpignore', 'data-bwignore']) assert.equal(input.getAttribute(attribute), 'true');
    assert.equal(input.getAttribute('autocapitalize'), 'none'); assert.equal(input.getAttribute('autocorrect'), 'off');
    assert.equal((ui.getByRole('button', { name: 'Provide secret' }) as HTMLButtonElement).disabled, true);
    fireEvent.change(input, { target: { value } }); assert.equal(dom.window.localStorage.length, 0);
    fireEvent.click(ui.getByRole('button', { name: 'Provide secret' }));
    await waitFor(() => assert.equal(input.value, ''));
    assert.deepEqual(sent, { session: 'session', operation: { kind: 'secret', requestId: request.id, value } });
    assert.equal(cancelled, undefined); assert.equal(ui.container.textContent!.includes(value), false); assert.equal(dom.window.localStorage.length, 0);
    ui.unmount();
    const nextRequest = { ...request, id: randomUUID() };
    const decline = render(React.createElement(SecretDialog, { ...props, request: nextRequest }));
    const nextInput = decline.getByLabelText('Secret value') as HTMLInputElement;
    assert.equal(nextInput.value, ''); assert.notEqual(nextInput.id, input.id); assert.notEqual(nextInput.name, input.name);
    fireEvent.change(nextInput, { target: { value } });
    fireEvent.click(decline.getByRole('button', { name: 'Decline' }));
    await waitFor(() => assert.deepEqual(cancelled, { id: nextRequest.id, cancelled: true, answers: [] }));
    assert.equal((decline.getByLabelText('Secret value') as HTMLInputElement).value, '');
    const named = render(React.createElement(SecretDialog, { ...props, request: { ...request, secret: { name: 'api-token', ttlMs: 7_200_000 } } }));
    assert.match(named.container.textContent ?? '', /api-token/); assert.match(named.container.textContent ?? '', /2 hours/);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 60)); Object.assign(globalThis, old); dom.window.close(); }
});

test('secret dialogs render Markdown prompts and submit several fields in one request', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const old = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { SecretDialog } = await import('../apps/web/src/SecretInput.tsx');
  const sent: any[] = []; let cancelled: any;
  globalThis.fetch = async (_url, init) => { sent.push(JSON.parse(String(init?.body))); return Response.json({ complete: true }); };
  const questions = [{ question: 'Fallback text', header: 'Secret', multiSelect: false, options: [] }];
  const props = { session: 'session', available: true, questionRef: React.createRef<HTMLElement>(), cancel: async (response: unknown) => { cancelled = response; } };
  const values = { user: 'ui-user-synthetic', token: 'ui-token-synthetic', key: 'ui-line-one\nui-line-two\n' };
  try {
    const markdown = render(React.createElement(SecretDialog, { ...props, request: { id: randomUUID(), secret: { prompt: 'Create a token at [GitLab settings](https://gitlab.example/tokens) with scope `api`.\n\n<img src=x onerror=alert(1)> [bad](javascript:alert(1))' }, questions } }));
    const link = markdown.container.querySelector('a') as HTMLAnchorElement;
    assert.equal(link.textContent, 'GitLab settings'); assert.equal(link.getAttribute('href'), 'https://gitlab.example/tokens');
    assert.equal(markdown.container.querySelector('code')?.textContent, 'api');
    assert.equal(markdown.container.querySelector('img'), null); assert.equal(markdown.container.querySelectorAll('a').length, 1);
    assert.equal(markdown.container.textContent!.includes('Fallback text'), false);
    assert.equal((markdown.getByLabelText('Secret value') as HTMLInputElement).type, 'password');
    markdown.unmount();
    const plain = render(React.createElement(SecretDialog, { ...props, request: { id: randomUUID(), secret: { name: 'api-token' }, questions: [{ ...questions[0], question: 'Use *this* [as is](https://example.test)' }] } }));
    assert.equal(plain.container.querySelector('a'), null); assert.equal(plain.container.querySelector('h2 + p')?.textContent, 'Use *this* [as is](https://example.test)');
    plain.unmount();

    const request = { id: randomUUID(), questions, secret: { prompt: 'Deploy **credentials**', fields: [
      { name: 'user', label: 'User name', input: 'text' as const },
      { name: 'token', label: 'API token', description: 'Needs `read_repository`', ttlMs: 7_200_000 },
      { name: 'key', label: 'Deploy key', input: 'multiline' as const, optional: true as const },
      { name: 'old', label: 'Registry password', stored: true as const },
    ] } };
    const ui = render(React.createElement(SecretDialog, { ...props, request }));
    assert.equal(ui.container.querySelector('h2')?.textContent, 'Secrets requested'); assert.equal(ui.container.querySelector('strong')?.textContent, 'credentials');
    const user = ui.getByLabelText('User name') as HTMLInputElement; const token = ui.getByLabelText('API token') as HTMLInputElement; const key = ui.getByLabelText('Deploy key (optional)') as HTMLTextAreaElement;
    assert.equal(user.type, 'text'); assert.equal(user.autocomplete, 'off'); assert.equal(token.type, 'password'); assert.equal(token.autocomplete, 'new-password'); assert.equal(key.tagName, 'TEXTAREA');
    assert.equal(new Set([user.id, token.id, key.id]).size, 3); assert.equal(token.id, `private-secret-${request.id}-token`);
    assert.match(ui.container.textContent ?? '', /read_repository/); assert.match(ui.container.textContent ?? '', /removed after 2 hours/);
    assert.match(ui.container.textContent ?? '', /Already stored as “old”\. It will be reused\./);
    assert.equal(ui.container.querySelectorAll('input,textarea').length, 3);
    const submit = ui.getByRole('button', { name: 'Provide secrets' }) as HTMLButtonElement;
    assert.equal(submit.disabled, true);
    fireEvent.change(user, { target: { value: values.user } }); assert.equal(submit.disabled, true);
    fireEvent.change(token, { target: { value: values.token } }); assert.equal(submit.disabled, false);
    // Choosing to replace a stored value makes it required until the choice is undone.
    fireEvent.click(ui.getByRole('button', { name: 'Replace' }));
    assert.equal(ui.container.querySelectorAll('input,textarea').length, 4); assert.equal(submit.disabled, true);
    fireEvent.change(ui.getByLabelText('Registry password'), { target: { value: 'ui-discarded-synthetic' } });
    fireEvent.click(ui.getByRole('button', { name: 'Keep stored value' }));
    assert.equal(ui.container.querySelectorAll('input,textarea').length, 3); assert.equal(submit.disabled, false);
    fireEvent.change(key, { target: { value: values.key } }); assert.equal(dom.window.localStorage.length, 0);
    fireEvent.click(submit);
    await waitFor(() => assert.match(ui.container.textContent ?? '', /Secrets provided privately\./));
    assert.deepEqual(sent, [{ session: 'session', operation: { kind: 'secrets', requestId: request.id, values: [{ name: 'user', value: values.user }, { name: 'token', value: values.token }, { name: 'key', value: values.key }] } }]);
    assert.equal(user.value, ''); assert.equal(token.value, ''); assert.equal(key.value, ''); assert.equal(dom.window.localStorage.length, 0);
    for (const value of [values.user, values.token, 'ui-line-one']) assert.equal(ui.container.innerHTML.includes(value), false);
    ui.unmount();

    const next = { ...request, id: randomUUID() };
    const decline = render(React.createElement(SecretDialog, { ...props, request: next }));
    fireEvent.change(decline.getByLabelText('API token'), { target: { value: values.token } });
    fireEvent.click(decline.getByRole('button', { name: 'Decline' }));
    await waitFor(() => assert.deepEqual(cancelled, { id: next.id, cancelled: true, answers: [] }));
    assert.equal((decline.getByLabelText('API token') as HTMLInputElement).value, ''); assert.equal(sent.length, 1);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 60)); Object.assign(globalThis, old); dom.window.close(); }
});
