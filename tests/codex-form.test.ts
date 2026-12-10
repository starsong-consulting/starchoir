import test from 'node:test';
import assert from 'node:assert/strict';
import { codexForm, codexQuestion } from '../packages/harness-host/question-form.ts';

const options = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Option ${i + 1}`, description: i ? `About ${i + 1}` : '' }));

test('a Codex request with many questions or options becomes a form and returns the real answers', () => {
  const raw = [
    ...Array.from({ length: 5 }, (_, i) => ({ id: `q${i}`, header: i ? '' : 'Setup', question: `Question ${i}?`, isOther: i === 1, isSecret: false, options: i === 4 ? null : options(6) })),
    { id: 'token', header: 'Token', question: 'Paste the deploy token', isOther: false, isSecret: true, options: null },
  ];
  assert.equal(codexQuestion(raw), undefined);
  const large = codexForm(raw)!;
  assert.deepEqual(large.secrets, [{ id: 'token', field: { name: 'codex-input-1', label: 'Token', description: 'Paste the deploy token' } }]);
  const spec = large.form!.request.form!;
  assert.equal(spec.fields[0].type, 'section');
  assert.equal(spec.fields.filter(f => f.type === 'radio').length, 4);
  assert.equal(spec.fields.find(f => f.name === 'q0')!.options!.length, 6);
  assert.equal(spec.fields.find(f => f.name === 'q1')!.required, false);
  const id = large.form!.request.id;
  const values = { q0: '5', q1: null, 'q1-other': ' Mine ', q2: '0', q3: '2', q4: 'free text' };
  assert.deepEqual(large.form!.encode({ id, cancelled: false, answers: [], form: { action: 'submit', values } }), { answers: {
    q0: { answers: ['Option 6'] }, q1: { answers: ['Mine'] }, q2: { answers: ['Option 1'] }, q3: { answers: ['Option 3'] }, q4: { answers: ['free text'] } } });
  assert.equal(large.form!.encode({ id, cancelled: false, answers: [], form: { action: 'submit', values: { ...values, q0: null } } }), undefined);
  assert.deepEqual(large.form!.encode({ id, cancelled: true, answers: [] }), { answers: {}, cancelled: true });
});

test('a Codex request with only secret questions needs no form', () => {
  const large = codexForm([{ id: 'a', header: '', question: 'Password?', isSecret: true }, { id: 'b', header: '', question: 'PIN?', isSecret: true }])!;
  assert.equal(large.form, undefined);
  assert.deepEqual(large.secrets.map(s => [s.id, s.field.name, s.field.label]), [['a', 'codex-input-1', 'Password?'], ['b', 'codex-input-2', 'PIN?']]);
  assert.equal(codexForm([{ id: 'a', question: 'x' }, { id: 'a', question: 'y' }]), undefined);
});
