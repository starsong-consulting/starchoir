import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { questionRequest, type QuestionResponse } from '../packages/protocol/src/index.ts';

test('Claude question fields start collapsed and submit their contents even when closed', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const old = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  const React = await import('react');
  const { act, render, fireEvent, cleanup } = await import('@testing-library/react');
  const { AgyQuestion } = await import('../apps/web/src/AgyQuestion.tsx');
  const { SessionHarness } = await import('../apps/web/src/SessionHarness.ts');
  const id = randomUUID(), sent: QuestionResponse[] = [];
  const request = questionRequest.parse({ id, native: { kind: 'form', since: 0, notes: true }, questions: ['First?', 'Second?'].map(question => ({ question, header: '', multiSelect: false, options: [{ label: 'Default', description: '' }] })) });
  try {
    const ui = render(React.createElement(SessionHarness.Provider, { value: 'claude' }, React.createElement(AgyQuestion, {
      request, available: true, questionRef: React.createRef<HTMLElement>(), answer: async response => { sent.push(response); },
    })));
    assert.ok(ui.getByRole('region', { name: 'Claude Code question' }));
    assert.equal(ui.queryAllByRole('textbox').length, 0);
    const [first, second] = ui.getAllByRole('radio');
    fireEvent.click(first); fireEvent.click(second);
    for (const [label, field, value] of [
      ['Custom answer for question 1', /^Your own answer/, 'Custom'],
      ['Note for question 1', /^Note for this question/, 'It applies here'],
      ['Global note', /^Global note/, 'It applies everywhere'],
    ] as const) {
      const button = ui.getByRole('button', { name: label });
      assert.equal(button.getAttribute('aria-expanded'), 'false');
      fireEvent.click(button);
      assert.equal(button.getAttribute('aria-expanded'), 'true');
      fireEvent.change(ui.getByRole('textbox', { name: field }), { target: { value } });
      fireEvent.click(button);
      assert.equal(ui.queryByRole('textbox', { name: field }), null);
      assert.equal(button.getAttribute('data-filled'), 'true');
    }
    await act(async () => { fireEvent.click(ui.getByRole('button', { name: 'Submit answers' })); });
    assert.match(ui.getByRole('status').textContent!, /Submitted/);
    assert.deepEqual(sent, [{ id, cancelled: false, answers: [
      { questionIndex: 0, selected: [], custom: 'Custom', notes: 'It applies here' },
      { questionIndex: 1, selected: [0] },
    ], globalNote: 'It applies everywhere' }]);
  } finally { await act(async () => { cleanup(); }); dom.window.close(); Object.assign(globalThis, old); }
});
