import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { visibleWindow } from './dom-safety.ts';

test('Pi exposes Auto, standard and maximum for the current model, only when idle', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://test.example' });
  visibleWindow(dom.window as unknown as Window & typeof globalThis);
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react'); const { render, fireEvent, cleanup } = await import('@testing-library/react');
  const { ContextWindow } = await import('../apps/web/src/ContextWindow.tsx');
  const model = 'openai-codex/gpt-6.2-sol'; const calls: unknown[] = [];
  const view = (requested: number|null, pending = false) => React.createElement(ContextWindow, {
    summary: { localId:'fixture', cwd:'/work', model, state:'idle', pending, context:{tokens:42,contextWindow:requested ?? 500000}, contextSettings:{kind:'pi',standard:500000,maximum:872000,requested,choices:[]} },
    confirmed:true, disabled:false, harness:'Pi', onModel:() => assert.fail(), onBudget:(...args) => calls.push(args),
  });
  try {
    const ui = render(view(null)); fireEvent.click(ui.container.querySelector('summary')!);
    const select = ui.getByRole('combobox', {name:'Context budget'});
    for (const [current, choice] of [[null,/Maximum/],[872000,/Standard/],[500000,/Auto/]] as const) {
      ui.rerender(view(current)); fireEvent.click(select); fireEvent.click(ui.getByRole('option',{name:choice}));
    }
    assert.deepEqual(calls,[[model,872000],[model,500000],[model,null]]);
    ui.rerender(view(null,true)); assert.equal(select.hasAttribute('disabled'),true);
  } finally { cleanup(); Object.assign(globalThis,original); dom.window.close(); }
});
