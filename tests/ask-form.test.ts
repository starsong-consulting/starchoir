import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { harness, until } from '../packages/test-fixtures/fakes.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { FormRequests, registerForms } from '../packages/pi-extension/src/forms.ts';
import { checkFormAnswer, formErrors, formSpec, initialValues, MAX_FORM_FRAME, type FormSpec } from '../packages/protocol/src/forms.ts';
import { formRequest } from '../packages/protocol/src/form-request.ts';
import { starchoirCapabilities } from '../packages/protocol/src/tool-catalog.ts';
import { questionRequest, questionResponse, MAX_FRAME } from '../packages/protocol/src/index.ts';

const verdicts = [{ value: 'ok', label: 'OK' }, { value: 'change', label: 'Change' }, { value: 'remove', label: 'Remove' }];
/** An audit review: read-only title, commit and file, a verdict per row and an optional note. */
function review(rows: number, detail = 'The handler trusts the header. **Fix** by checking the signature first.'): FormSpec {
  return formSpec.parse({
    title: 'Audit findings', intro: 'Judge each finding.', submitLabel: 'Send verdicts', actions: [{ name: 'later', label: 'Save for later' }],
    fields: [
      { type: 'section', label: 'Findings' },
      { type: 'table', name: 'findings', required: true, columns: [
        { name: 'title', type: 'text', readOnly: true }, { name: 'commit', type: 'text', readOnly: true }, { name: 'file', type: 'text', readOnly: true },
        { name: 'verdict', type: 'radio', options: verdicts, required: true }, { name: 'note', type: 'textarea' },
      ], rows: Array.from({ length: rows }, (_, i) => ({ id: `f${i}`, cells: { title: `Finding ${i}`, commit: `abc${i}`, file: `src/file${i}.ts:${i + 1}` }, detail })) },
      { type: 'textarea', name: 'summary', label: 'Overall note' },
    ],
  });
}

test('form specs validate types, options, defaults and table rows, and name the problem', () => {
  assert.equal(formSpec.safeParse(review(3)).success, true);
  const problem = (spec: unknown) => { const parsed = formSpec.safeParse(spec); assert.equal(parsed.success, false); return parsed.error!.issues.map(i => i.message).join('; '); };
  assert.match(problem({ title: 'x', fields: [{ type: 'select', name: 'a' }] }), /needs options/);
  assert.match(problem({ title: 'x', fields: [{ type: 'text', name: 'a' }, { type: 'number', name: 'a' }] }), /distinct/);
  assert.match(problem({ title: 'x', fields: [{ type: 'number', name: 'a', default: 'five' }] }), /default must be a number/);
  assert.match(problem({ title: 'x', fields: [{ type: 'text', name: 'a', pattern: '(' }] }), /pattern/);
  assert.match(problem({ title: 'x', fields: [{ type: 'table', name: 't', columns: [{ name: 'v', type: 'radio', options: verdicts }], rows: [{ id: 'r', cells: { v: 'maybe' } }] }] }), /cell v must be one of the options/);
  assert.match(problem({ title: 'x', fields: [{ type: 'text', name: 'a' }], actions: [{ name: 'submit' }] }), /submit/);
  assert.match(problem({ title: 'x', fields: [{ type: 'table', name: 't', columns: [{ name: 'id', type: 'text' }] }] }), /not "id"/);
});

test('values are checked for required fields, formats, ranges and table rows; extra actions skip required', () => {
  const spec = formSpec.parse({ title: 'Settings', fields: [
    { type: 'text', name: 'name', required: true, pattern: '[a-z]+' }, { type: 'email', name: 'mail' }, { type: 'number', name: 'n', min: 1, max: 5 },
    { type: 'checkboxes', name: 'tags', options: [{ value: 'a' }, { value: 'b' }], max: 1 }, { type: 'toggle', name: 'on', default: true },
    { type: 'date', name: 'day' }, { type: 'table', name: 't', allowAdd: true, columns: [{ name: 'label', type: 'text', readOnly: true }, { name: 'v', type: 'select', options: verdicts, required: true }], rows: [{ id: 'r1', cells: { label: 'One' } }] },
  ], actions: [{ name: 'draft' }] });
  const start = initialValues(spec);
  assert.deepEqual(start, { name: '', mail: '', n: null, tags: [], on: true, day: '', t: [{ id: 'r1', v: null }] });
  assert.deepEqual(formErrors(spec, start), { name: 'is required', 't:r1:v': 'is required' });
  assert.deepEqual(formErrors(spec, start, 'draft'), {});
  const bad = { ...start, name: 'Abc', mail: 'nope', n: 9, tags: ['a', 'b'], day: '2026-1-1', t: [{ id: 'r1', v: 'ok' }, { id: 'new-2', label: 'Added', v: 'remove' }, { id: 'zz', v: 'ok', extra: 1 }] };
  assert.deepEqual(Object.keys(formErrors(spec, bad)).sort(), ['day', 'mail', 'n', 'name', 't', 't:zz:label', 'tags']);
  const good = { ...start, name: 'abc', mail: 'a@b.example', n: 3, tags: ['b'], day: '2026-12-05', t: [{ id: 'new-2', label: 'Added', v: 'remove' }, { id: 'r1', v: 'ok' }] };
  assert.deepEqual(checkFormAnswer(spec, { action: 'submit', values: good }), { action: 'submit', values: good });
  assert.match(checkFormAnswer(spec, { action: 'submit', values: { ...good, t: [{ id: 'new-2', label: 'Added', v: 'remove' }] } }) as string, /row r1 is missing/);
  assert.match(checkFormAnswer(spec, { action: 'nope', values: good }) as string, /unknown action/);
  assert.match(checkFormAnswer(spec, { action: 'submit', values: { ...good, other: 1 } }) as string, /unknown field/);
});

test('ask_form reaches the backend only with a valid spec and reports spec problems to the agent', async () => {
  const seen: FormSpec[] = [];
  const [tool] = starchoirCapabilities({ form: async spec => { seen.push(spec); return { action: 'submit', values: {} }; } }).filter(d => d.name === 'ask_form');
  assert.ok(tool); assert.match(tool.description, /one by one/); assert.match(tool.description, /ask_question/);
  const ask = starchoirCapabilities({ ask: async () => ({}) }).find(d => d.name === 'ask_question')!; assert.match(ask.description, /ask_form/);
  const ctx = { signal: new AbortController().signal } as never;
  const invalid = await tool.execute({ title: 'x', fields: [{ type: 'radio', name: 'v' }] }, ctx);
  assert.match(JSON.stringify(invalid.data), /Invalid form: .*needs options/); assert.equal(seen.length, 0);
  await tool.execute(review(2), ctx); assert.equal(seen[0].title, 'Audit findings');
});

test('form requests fit realistic reviews in one frame, encode answers and refuse only what no frame can carry', () => {
  const spec = review(400, 'Detail paragraph with `code` and a [link](https://example.com). '.repeat(10));
  const f = formRequest(spec); assert.ok(!('error' in f));
  assert.ok(Buffer.byteLength(JSON.stringify(f.request)) > MAX_FRAME);
  assert.equal(questionRequest.safeParse(f.request).success, true);
  assert.equal(f.request.questions[0].question, 'Audit findings');
  const values = { findings: spec.fields[1].rows!.map((row, i) => ({ id: row.id, verdict: i % 2 ? 'ok' : 'change', note: i === 0 ? 'Rename it' : '' })), summary: '' };
  assert.equal(f.encode({ id: f.request.id, cancelled: false, form: { action: 'submit', values: { ...values, findings: values.findings.slice(1) } } }), undefined);
  assert.deepEqual(f.encode({ id: f.request.id, cancelled: false, form: { action: 'submit', values } }), { action: 'submit', values });
  assert.deepEqual(f.encode({ id: f.request.id, cancelled: true }), { cancelled: true });
  const huge = formRequest(review(2, 'x'.repeat(MAX_FORM_FRAME)));
  assert.match((huge as { error: string }).error, /Split it/);
});

test('the coordinator relays a large form, rejects invalid values and delivers the answer on the Pi extension path', async () => {
  const h = await harness(); const config = await h.enroll(); await h.login();
  const answers: unknown[] = []; let forms!: FormRequests; let pending: import('../packages/protocol/src/index.ts').QuestionRequest | undefined;
  const client = new AgentClient({ config, runtime: randomUUID(), summary: () => ({ localId: 'pi-local', cwd: '/work', state: pending ? 'waiting_for_user' : 'idle', pending: false }), execute: () => 'invoked', status: () => {},
    answer: response => { answers.push(response); if (pending?.form) forms.answer(response); } });
  forms = new FormRequests(request => { if (request && !client.supportsForms) return false; pending = request ?? undefined; client.question(request); return true; });
  const tools: { name: string; execute(id: string, params: unknown, signal?: AbortSignal): Promise<{ details: unknown }> }[] = [];
  registerForms({ registerTool: (tool: typeof tools[number]) => tools.push(tool) } as never, forms);
  const tool = tools.find(t => t.name === 'ask_form')!;
  try {
    client.start(); await until(() => client.supportsForms);
    const session = h.app.inventory().sessions[0].id;
    const spec = review(120, 'A long finding detail. '.repeat(30));
    const result = tool.execute('call', spec);
    await until(() => !!h.app.inventory().sessions[0].question?.form);
    const request = h.app.inventory().sessions[0].question!;
    assert.equal(request.form!.fields[1].rows!.length, 120);
    const values = { findings: spec.fields[1].rows!.map(row => ({ id: row.id, verdict: row.id === 'f3' ? 'remove' : 'ok', note: row.id === 'f3' ? 'Duplicate of f2' : '' })), summary: 'Thanks' };
    const post = (response: object) => h.request('/api/question-answer', { session, response: { id: request.id, answers: [], cancelled: false, ...response } });
    assert.equal((await post({ form: { action: 'submit', values: { ...values, findings: values.findings.map(row => ({ ...row, verdict: null })) } } })).status, 400);
    assert.equal((await post({ answers: [{ questionIndex: 0, selected: [0] }] })).status, 400);
    assert.equal(answers.length, 0);
    assert.equal((await post({ form: { action: 'submit', values } })).status, 202);
    assert.deepEqual((await result).details, { action: 'submit', values });
    assert.equal(questionResponse.safeParse(answers[0]).success, true);
    await until(() => !h.app.inventory().sessions[0].question);
    const second = tool.execute('call', review(1));
    await until(() => !!h.app.inventory().sessions[0].question?.form);
    const next = h.app.inventory().sessions[0].question!;
    assert.equal((await h.request('/api/question-answer', { session, response: { id: next.id, answers: [], cancelled: true } })).status, 202);
    assert.deepEqual((await second).details, { cancelled: true });
    const aborted = new AbortController(); const third = tool.execute('call', review(1), aborted.signal);
    await until(() => !!h.app.inventory().sessions[0].question?.form); aborted.abort();
    assert.deepEqual((await third).details, { cancelled: true });
    await until(() => !h.app.inventory().sessions[0].question);
  } finally { client.stop(); await h.close(); }
});
