import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';

test('collapsed usage shows a summary with the forecast; swipe, dots and keyboard select pages and pause the slideshow', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url:'https://test.example' });
  const original = { window:globalThis.window, document:globalThis.document, HTMLElement:globalThis.HTMLElement };
  Object.assign(globalThis, { window:dom.window, document:dom.window.document, HTMLElement:dom.window.HTMLElement });
  const React = await import('react'); const { render, fireEvent, cleanup, act } = await import('@testing-library/react'); const { SidebarUsage } = await import('../apps/web/src/SidebarUsage.tsx');
  let tick: (() => void) | undefined, loads = 0; const now = Date.now(), resetsAt = now + 86400000;
  dom.window.setInterval = ((f: () => void) => { tick = f; return 3; }) as typeof dom.window.setInterval; dom.window.clearInterval = () => { tick = undefined; };
  const load = async () => { loads++; return { at:now, accounts:[{ provider:'claude', resetsAt, points:[{ at:now,percent:25 }], activity:[] }, { provider:'openai-codex', resetsAt, points:[{ at:now,percent:40 }], activity:[] }], activity:[] }; };
  try { const ui = render(React.createElement(SidebarUsage,{visible:true,load,busy:1,online:3}));
    await ui.findByText(/Claude 25%/); const summary = ui.getByRole('button',{name:'Show usage'}); assert.match(summary.textContent!, /Claude 25%/); assert.match(summary.textContent!, /Est\. 50–75%/);
    assert.equal(ui.queryByText(/LobbyTV/),null);
    fireEvent.click(ui.getByRole('button',{name:'Expand usage'})); await ui.findByText('1/3 sessions active');
    assert.match(ui.getByRole('group',{ name:'Overview' }).textContent!, /Resets .+ · est\. 50–75%/);
    assert.equal(ui.queryByRole('combobox'),null); assert.equal(ui.queryByRole('checkbox'),null);
    // The overview is a meter per account; only the neighboring curves slide renders a chart.
    const meter = ui.getByRole('meter',{name:'Claude weekly allowance used'});
    assert.equal(meter.getAttribute('aria-valuenow'),'25');
    assert.equal(meter.parentElement!.querySelector('[title="Estimated allowance left at reset"]')?.textContent, '+38%');
    assert.match(meter.getAttribute('aria-valuetext')!, /Rough estimate: 50–75% at reset/);
    assert.equal(ui.container.querySelectorAll('svg[role="img"]').length,1);
    const rail = ui.getByRole('group',{ name:'Overview' }).parentElement!;
    Object.defineProperty(rail,'clientWidth',{value:240}); Array.from(rail.children).forEach((el,i) => Object.defineProperty(el,'offsetLeft',{value:i*240}));
    const current = () => ui.getByRole('button',{current:'page'});
    fireEvent.click(ui.getByRole('button',{name:'Play slideshow'})); act(() => tick!()); assert.equal(rail.scrollLeft,240); assert.equal(current().title,'Account curves');
    assert.match(rail.textContent!, /Claude \+38% 25%/);
    rail.scrollLeft = 480; fireEvent.scroll(rail); assert.equal(current().title,'Claude'); assert.ok(ui.getByRole('img',{name:'Measured usage: 25% to 25%'})); assert.ok(ui.getByRole('img',{name:/uncertainty band/}).querySelector('polygon')); assert.equal(tick,undefined); assert.ok(ui.getByRole('button',{name:'Play slideshow'}));
    fireEvent.keyDown(current(),{key:'ArrowLeft'}); assert.equal(current().title,'Account curves'); assert.equal(dom.window.document.activeElement,current());
    fireEvent.click(ui.getByRole('button',{name:'Show Overview'})); assert.equal(rail.scrollLeft,0);
    const overviewColor = ui.getByRole('meter',{name:'Codex weekly allowance used'}).querySelector<HTMLElement>('.usage-meter-used')!.style.background;
    fireEvent.keyDown(current(),{key:'End'}); assert.equal(rail.scrollLeft,720);
    const detail = ui.getByRole('group',{name:'Codex'});
    assert.equal(detail.querySelector('g[stroke]')!.getAttribute('stroke'),overviewColor);
    assert.equal(detail.querySelector('.usage-observed polyline')!.getAttribute('stroke'),overviewColor);
    fireEvent.click(ui.getByRole('button',{name:'Collapse usage'})); assert.equal(ui.queryByRole('region',{name:'Usage views'}),null);
    fireEvent.click(ui.getByRole('button',{name:'Expand usage'})); assert.equal(current().title,'Codex');
    const beforeHide = loads; ui.rerender(React.createElement(SidebarUsage,{visible:false,load,busy:1,online:3}));
    assert.equal(ui.container.querySelectorAll('.usage-track svg').length,0); assert.equal(loads,beforeHide);
    ui.rerender(React.createElement(SidebarUsage,{visible:true,load,busy:1,online:3}));
    assert.equal(current().title,'Codex'); assert.equal(loads,beforeHide+1);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve,30)); dom.window.close(); Object.assign(globalThis,original); }
});
