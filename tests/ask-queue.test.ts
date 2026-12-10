import test from 'node:test';
import assert from 'node:assert/strict';
import { askQueue } from '../packages/harness-host/ask-queue.ts';
import { toolQuestion } from '../packages/harness-host/question-form.ts';

const question = (text: string, extra = 0) => toolQuestion([{ question: text, options: [{ label: 'Yes' }, { label: 'No' }] }, ...Array.from({ length: extra }, (_, i) => ({ question: `${text} ${i}` }))])!;
const pick = (id: string, choices: number[]) => ({ id, cancelled: false, answers: choices.map((c, questionIndex) => ({ questionIndex, selected: [c] })) });

test('questions queue behind the open one, merge while waiting, and settle each call with its own answers', async () => {
  const late: unknown[] = []; let shown = 0;
  const asks = askQueue(() => shown++, (what, value) => late.push([what, value]));
  const results: Promise<unknown>[] = [];
  const ask = (q: ReturnType<typeof question>) => results.push(new Promise(resolve => asks.question(q, q.request, undefined, resolve)));
  const first = question('First?'), second = question('Second?'), third = question('Third?', 1), fourth = question('Fourth?', 1);
  ask(first); ask(second); ask(third); ask(fourth);
  assert.equal(asks.head!.request.id, first.request.id);
  asks.head!.answer(pick(first.request.id, [0]));
  assert.deepEqual(await results[0], { answers: [{ question: 'First?', answers: ['Yes'] }] });
  // Second and third waited together and arrive as one form; fourth did not fit and follows.
  const merged = asks.head!;
  assert.deepEqual(merged.request.questions.map(q => q.question), ['Second?', 'Third?', 'Third? 0']);
  merged.answer({ id: merged.request.id, cancelled: false, globalNote: 'note', answers: [{ questionIndex: 0, selected: [1] }, { questionIndex: 1, selected: [0] }] });
  assert.equal(asks.head, merged, 'an incomplete merged answer keeps the form open');
  merged.answer({ id: merged.request.id, cancelled: false, answers: [{ questionIndex: 0, selected: [1] }, { questionIndex: 1, selected: [0] }, { questionIndex: 2, selected: [], custom: 'free' }] });
  assert.deepEqual(await results[1], { answers: [{ question: 'Second?', answers: ['No'] }] });
  assert.deepEqual(await results[2], { answers: [{ question: 'Third?', answers: ['Yes'] }, { question: 'Third? 0', answers: ['free'] }] });
  assert.equal(asks.head!.request.id, fourth.request.id);
  assert.ok(asks.waiting());
  // At turn end the question stays open; its answer goes to the agent as a new message.
  asks.endTurn();
  assert.equal(asks.head!.request.id, fourth.request.id); assert.equal(asks.waiting(), false);
  asks.head!.answer({ ...pick(fourth.request.id, [1]), answers: [{ questionIndex: 0, selected: [1] }, { questionIndex: 1, selected: [], custom: 'x' }] });
  assert.equal(asks.head, undefined);
  assert.deepEqual(late, [['your ask_question "Fourth?"', { answers: [{ question: 'Fourth?', answers: ['No'] }, { question: 'Fourth? 0', answers: ['x'] }] }]]);
  assert.ok(shown > 0);
});

test('turn end cancels secret requests but keeps forms; dismissing a late form sends nothing', () => {
  const late: unknown[] = []; let cancelled = 0;
  const asks = askQueue(() => {}, (what, value) => late.push([what, value]));
  const secret = { request: { id: crypto.randomUUID(), secret: true as const, questions: [{ question: 'Token', header: 'Secret', multiSelect: false, options: [] }] }, answer() {}, cancel() { cancelled++; asks.drop(secret); } };
  asks.add(secret);
  let resolved: unknown;
  const formRequest = { id: crypto.randomUUID(), questions: [{ question: 'Form', header: 'Form', multiSelect: false, options: [] }] };
  asks.form(formRequest, 'Form', response => response.cancelled ? { cancelled: true } : { action: 'submit', values: {} }, value => { resolved = value; });
  asks.endTurn();
  assert.equal(cancelled, 1); assert.equal(asks.head!.request.id, formRequest.id);
  asks.head!.answer({ id: formRequest.id, cancelled: true, answers: [] });
  assert.equal(asks.head, undefined); assert.equal(resolved, undefined); assert.equal(late.length, 0);
});
