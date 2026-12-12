import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { randomUUID } from 'node:crypto';
import { formSpec } from '../packages/protocol/src/forms.ts';

const verdicts = [{ value: 'ok', label: 'OK' }, { value: 'change', label: 'Change' }, { value: 'remove', label: 'Remove' }];

test('ask_form renders field types and tables, sets choices per row and in bulk, validates and submits the values', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const old = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { AskForm } = await import('../apps/web/src/AskForm.tsx');
  const { DraftStore } = await import('../apps/web/src/drafts.ts');
  const form = formSpec.parse({
    title: 'Audit review', intro: 'Judge each **finding**.', submitLabel: 'Send verdicts', actions: [{ name: 'later', label: 'Save for later' }],
    fields: [
      { type: 'section', label: 'About you', help: 'Who reviewed this.' },
      { type: 'text', name: 'reviewer', label: 'Reviewer', required: true, pattern: '[a-z]+' },
      { type: 'number', name: 'hours', label: 'Hours', min: 0, max: 10 },
      { type: 'date', name: 'day', label: 'Day' },
      { type: 'select', name: 'area', label: 'Area', options: [{ value: 'web', label: 'Web' }, { value: 'agent', label: 'Agent' }] },
      { type: 'radio', name: 'mood', label: 'Mood', options: [{ value: 'good', label: 'Good' }, { value: 'bad', label: 'Bad' }] },
      { type: 'checkbox', name: 'agree', label: 'I checked the commits' },
      { type: 'toggle', name: 'notify', label: 'Notify me', default: true },
      { type: 'range', name: 'confidence', label: 'Confidence', min: 0, max: 5 },
      { type: 'markdown', content: 'Read the findings _carefully_.' },
      { type: 'table', name: 'findings', label: 'Findings', columns: [
        { name: 'title', type: 'text', readOnly: true }, { name: 'commit', label: 'Commit', type: 'text', readOnly: true },
        { name: 'verdict', label: 'Verdict', type: 'radio', options: verdicts, required: true }, { name: 'note', label: 'Note', type: 'textarea' },
      ], rows: [
        { id: 'f1', cells: { title: 'Header trusted', commit: 'abc123' }, detail: 'The handler trusts **X-Forwarded-For**.' },
        { id: 'f2', cells: { title: 'Missing timeout', commit: 'def456' } },
        { id: 'f3', cells: { title: 'Dead code', commit: '789aaa' } },
      ] },
    ],
  });
  const request = { id: randomUUID(), questions: [{ question: 'Audit review', header: 'Form', multiSelect: false, options: [] }], form };
  const sent: unknown[] = [];
  const drafts = new DraftStore(dom.window.localStorage), scope = { machine: 'm', localId: 'l' };
  const props = { request, session: 's', available: true, questionRef: React.createRef<HTMLElement>(), draftScope: scope, drafts, answer: async (response: unknown) => { sent.push(response); } };
  try {
    const ui = render(React.createElement(AskForm, props));
    assert.ok(ui.getByRole('heading', { name: 'Audit review' }));
    assert.equal(ui.container.querySelector('.ask-form-intro strong')?.textContent, 'finding');
    assert.ok(ui.getByRole('heading', { name: 'About you' }));
    assert.equal((ui.getByLabelText(/^Day/) as HTMLInputElement).type, 'date');
    assert.equal((ui.getByLabelText(/^Hours/) as HTMLInputElement).type, 'number');
    assert.equal((ui.getByRole('switch') as HTMLInputElement).checked, true);
    assert.ok(ui.getByText('Header trusted')); assert.ok(ui.getByText('abc123'));
    assert.equal(ui.queryByText('X-Forwarded-For'), null);
    fireEvent.click(ui.getByRole('button', { name: 'Details for Header trusted' }));
    assert.ok(ui.getByText('X-Forwarded-For'));

    // Submitting with problems shows them and sends nothing.
    fireEvent.click(ui.getByRole('button', { name: 'Send verdicts' }));
    await waitFor(() => assert.match(ui.container.querySelector('p.notice')!.textContent!, /4 fields need attention/));
    assert.ok(ui.getAllByRole('alert').some(alert => /Reviewer: is required/.test(alert.textContent!)));
    assert.equal(sent.length, 0);

    fireEvent.change(ui.getByLabelText(/^Reviewer/), { target: { value: 'Alex' } });
    assert.ok(ui.getAllByRole('alert').some(alert => /does not match/.test(alert.textContent!)));
    fireEvent.change(ui.getByLabelText(/^Reviewer/), { target: { value: 'alex' } });
    fireEvent.change(ui.getByLabelText(/^Hours/), { target: { value: '3' } });
    fireEvent.click(ui.getByRole('combobox', { name: 'Area' })); fireEvent.click(ui.getByRole('option', { name: 'Agent' }));
    fireEvent.click(ui.getByRole('radio', { name: 'Good' }));
    fireEvent.click(ui.getByLabelText('I checked the commits'));

    // Per row: one verdict and a note that opens on demand.
    const verdict = ui.getByRole('radiogroup', { name: 'Verdict for Missing timeout' });
    fireEvent.click(verdict.querySelector('[role=radio]:nth-child(3)')!);
    fireEvent.click(ui.getByRole('button', { name: 'Toggle Note for Missing timeout' }));
    fireEvent.change(ui.getByLabelText('Note for Missing timeout'), { target: { value: 'Duplicate of f1' } });
    assert.match(ui.getByLabelText('Verdict counts').textContent!, /Remove 1.*Unset 2/);

    // Bulk: selected rows first, then every unset row.
    fireEvent.click(ui.getByLabelText('Select Header trusted'));
    fireEvent.click(ui.getByRole('combobox', { name: 'Verdict value to set' })); fireEvent.click(ui.getByRole('option', { name: 'Change' }));
    fireEvent.click(ui.getByRole('combobox', { name: 'Rows to set Verdict for' })); fireEvent.click(ui.getByRole('option', { name: 'Selected rows (1)' }));
    fireEvent.click(ui.getByRole('button', { name: 'Set Verdict' }));
    fireEvent.click(ui.getByRole('combobox', { name: 'Verdict value to set' })); fireEvent.click(ui.getByRole('option', { name: 'OK' }));
    fireEvent.click(ui.getByRole('combobox', { name: 'Rows to set Verdict for' })); fireEvent.click(ui.getByRole('option', { name: /Unset rows/ }));
    fireEvent.click(ui.getByRole('button', { name: 'Set Verdict' }));
    assert.match(ui.getByLabelText('Verdict counts').textContent!, /OK 1.*Change 1.*Remove 1.*Unset 0/);

    // Drafts survive a reload until submitted.
    ui.unmount();
    const again = render(React.createElement(AskForm, { ...props, drafts: new DraftStore(dom.window.localStorage) }));
    assert.equal((again.getByLabelText(/^Reviewer/) as HTMLInputElement).value, 'alex');
    assert.equal((again.getByLabelText('Note for Missing timeout') as HTMLTextAreaElement).value, 'Duplicate of f1');
    fireEvent.click(again.getByRole('button', { name: 'Send verdicts' }));
    await waitFor(() => assert.equal(sent.length, 1));
    assert.deepEqual(sent[0], { id: request.id, cancelled: false, answers: [], form: { action: 'submit', values: {
      reviewer: 'alex', hours: 3, day: '', area: 'agent', mood: 'good', agree: true, notify: true, confidence: null,
      findings: [{ id: 'f1', verdict: 'change', note: '' }, { id: 'f2', verdict: 'remove', note: 'Duplicate of f1' }, { id: 'f3', verdict: 'ok', note: '' }],
    } } });
    await waitFor(() => assert.match(again.container.querySelector('p.notice')!.textContent!, /Sent/));
    assert.equal((again.getByRole('button', { name: 'Send verdicts' }) as HTMLButtonElement).disabled, true);
    again.unmount();

    // Extra actions skip required fields; Decline cancels.
    const fresh = { ...props, request: { ...request, id: randomUUID() } };
    const later = render(React.createElement(AskForm, fresh));
    fireEvent.click(later.getByRole('button', { name: 'Save for later' }));
    await waitFor(() => assert.equal(sent.length, 2));
    assert.equal((sent[1] as { form: { action: string } }).form.action, 'later');
    later.unmount();
    const decline = render(React.createElement(AskForm, { ...props, request: { ...request, id: randomUUID() } }));
    fireEvent.click(decline.getByRole('button', { name: 'Decline' }));
    await waitFor(() => assert.equal(sent.length, 3));
    assert.deepEqual(sent[2], { id: (sent[2] as { id: string }).id, cancelled: true, answers: [] });
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 60)); Object.assign(globalThis, old); dom.window.close(); }
});

test('the Pi questionnaire hands form requests to the form and keeps ordinary questions', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const old = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { Questionnaire } = await import('../apps/web/src/App.tsx');
  const posted: unknown[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => { posted.push([url, JSON.parse(String(init?.body))]); return Response.json({ status: 'sent' }, { status: 202 }); }) as typeof fetch;
  const form = formSpec.parse({ title: 'Pick one', fields: [{ type: 'radio', name: 'v', options: verdicts, required: true }] });
  const request = { id: randomUUID(), questions: [{ question: 'Pick one', header: 'Form', multiSelect: false, options: [] }], form };
  try {
    const ui = render(React.createElement(Questionnaire, { request, session: 's', available: true, questionRef: React.createRef<HTMLElement>() }));
    fireEvent.click(ui.getByRole('radio', { name: 'Remove' }));
    fireEvent.click(ui.getByRole('button', { name: 'Submit' }));
    await waitFor(() => assert.equal(posted.length, 1));
    assert.deepEqual(posted[0], ['/api/question-answer', { session: 's', response: { id: request.id, cancelled: false, answers: [], form: { action: 'submit', values: { v: 'remove' } } } }]);
    ui.unmount();
    const plain = render(React.createElement(Questionnaire, { request: { id: randomUUID(), questions: [{ question: 'Which?', header: 'Q', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] }, session: 's', available: true, questionRef: React.createRef<HTMLElement>() }));
    assert.ok(plain.getByText('Pi is asking you'));
    globalThis.fetch = async () => { posted.push('unconfirmed'); throw new Error('lost response'); };
    fireEvent.click(plain.getByRole('radio', { name: 'A' }));
    const submit = plain.getByRole('button', { name: 'Submit answers' }) as HTMLButtonElement;
    fireEvent.click(submit);
    await plain.findByText('Delivery unconfirmed'); assert.equal(submit.disabled, true);
    dom.window.confirm = () => true;
    fireEvent.click(plain.getByRole('button', { name: 'Unlock submission' }));
    assert.equal(submit.disabled, false); assert.equal(posted.length, 2);
    globalThis.fetch = async () => Response.json({ status: 'sent' }, { status: 202 });
    fireEvent.click(submit); await plain.findByText('Answer sent');
    assert.equal(plain.queryByText('Delivery unconfirmed'), null);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 60)); Object.assign(globalThis, old); dom.window.close(); }
});
