import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';

test('in-page alerts sound for attention and long runs, and show completions for one minute', async t => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example', pretendToBeVisual: true });
  const old = { window: globalThis.window, document: globalThis.document, localStorage: globalThis.localStorage, AudioContext: globalThis.AudioContext };
  let played = 0;
  class Audio {
    state = 'running'; currentTime = 0; destination = {};
    createOscillator() { return { type: '', frequency: { setValueAtTime() {} }, connect() {}, start() { played++; }, stop() {} }; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
  }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, AudioContext: Audio });
  Object.defineProperty(dom.window.document, 'hasFocus', { value: () => true });
  const React = await import('react');
  const { act, render, cleanup } = await import('@testing-library/react');
  const { InPageAlerts } = await import('../apps/web/src/InPageAlerts.tsx');
  const { unlockSound, setSoundEnabled } = await import('../apps/web/src/notification-sound.ts');
  const now = Date.now; let time = now(); Date.now = () => time;
  let sequence = 0;
  const timers = new Map<number, { run: () => void; at: number }>();
  t.mock.method(dom.window, 'setTimeout', (run: () => void, delay = 0) => { const id = ++sequence; timers.set(id, { run, at: time + delay }); return id; });
  t.mock.method(dom.window, 'clearTimeout', (id: number) => { timers.delete(id); });
  function advance(ms: number) {
    time += ms;
    act(() => { for (const [id, timer] of timers) if (timer.at <= time) { timers.delete(id); timer.run(); } });
  }
  const firstPane = dom.window.document.body.appendChild(dom.window.document.createElement('div'));
  const secondPane = dom.window.document.body.appendChild(dom.window.document.createElement('div'));
  const view = (kind: string, shown: string[] = [], target = firstPane) => React.createElement(InPageAlerts, { rows: [{ id: 's', name: 'Session', kind }], shown, target, open() {} });
  try {
    await unlockSound(); const ui = render(view('idle'));
    ui.rerender(view('busy')); time += 5_000;
    ui.rerender(view('idle')); assert.equal(played, 0);
    ui.rerender(view('waiting')); assert.equal(played, 1);
    assert.match(firstPane.textContent!, /Session needs input/);
    ui.rerender(view('waiting', undefined, secondPane)); assert.equal(played, 1);
    assert.equal(firstPane.textContent, '');
    assert.match(secondPane.textContent!, /Session needs input/);
    ui.rerender(view('busy')); time += 120_000;
    ui.rerender(view('idle')); assert.equal(played, 2);
    advance(59_000); assert.match(firstPane.textContent!, /Session finished/);
    advance(1_000); assert.equal(firstPane.textContent, '');
    ui.rerender(view('waiting', ['s'])); assert.equal(played, 2);
    ui.rerender(view('idle'));
    // A thread that reports to the session that started it does not announce finishing.
    const thread = (kind: string) => React.createElement(InPageAlerts, { rows: [{ id: 's', name: 'Session', kind, reportsToParent: true }], shown: [], target: firstPane, open() {} });
    ui.rerender(thread('busy')); time += 120_000;
    ui.rerender(thread('idle')); assert.equal(played, 2); assert.doesNotMatch(firstPane.textContent!, /finished/);
    setSoundEnabled(false); ui.rerender(view('waiting')); assert.equal(played, 2);
  } finally { Date.now = now; cleanup(); dom.window.close(); Object.assign(globalThis, old); }
});

test('in-page alerts stay quiet for the focused conversation, alert for the rest, and keep a standing update notice', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example', pretendToBeVisual: true });
  const old = { window: globalThis.window, document: globalThis.document, localStorage: globalThis.localStorage };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage });
  Object.defineProperty(dom.window.document, 'hasFocus', { value: () => true });
  const React = await import('react');
  const { render, cleanup } = await import('@testing-library/react');
  const { InPageAlerts } = await import('../apps/web/src/InPageAlerts.tsx');
  const { setSoundEnabled } = await import('../apps/web/src/notification-sound.ts');
  setSoundEnabled(false);
  const target = dom.window.document.body.appendChild(dom.window.document.createElement('div'));
  // 'main' and 'pane' are the focused conversation (two runtimes); 'other' is elsewhere.
  const view = (pane: string, other: string, shown: string[]) => React.createElement(InPageAlerts, { rows: [{ id: 'main', name: 'Main', kind: 'idle' }, { id: 'pane', name: 'Beside', kind: pane }, { id: 'other', name: 'Elsewhere', kind: other }], shown, target, open() {} });
  try {
    const ui = render(view('busy', 'busy', ['main', 'pane']));
    ui.rerender(view('waiting', 'busy', ['main', 'pane']));
    assert.equal(target.textContent, '');
    ui.rerender(view('waiting', 'waiting', ['main', 'pane']));
    assert.match(target.textContent!, /Elsewhere needs input/);
    assert.doesNotMatch(target.textContent!, /Beside/);
    let reloads = 0;
    const update = [{ key: 'update', title: 'Starchoir was updated', action: { label: 'Reload', run: () => { reloads++; } } }];
    ui.rerender(React.createElement(InPageAlerts, { rows: [], shown: [], target, open() {}, standing: update }));
    const { within, fireEvent } = await import('@testing-library/react');
    fireEvent.click(within(target).getByRole('button', { name: 'Reload' })); assert.equal(reloads, 1);
    assert.match(target.textContent!, /Starchoir was updated/);
    fireEvent.click(within(target).getByRole('button', { name: 'Dismiss' }));
    assert.doesNotMatch(target.textContent ?? '', /Starchoir was updated/);
    let reviews = 0;
    ui.rerender(React.createElement(InPageAlerts, { rows: [], shown: [], target, open() {}, standing: [{ key:'approvals:1', title:'Cross-workspace access requested', action:{ label:'Review', run:() => { reviews++; } } }] }));
    const { toast } = await import('../apps/web/src/CommandControls.tsx'); const { act } = await import('@testing-library/react');
    act(() => { toast('Copied', { timeout:0 }); });
    assert.equal(target.querySelectorAll('.in-page-alerts > .in-page-alert').length, 2);
    fireEvent.click(within(target).getByRole('button',{name:'Review'})); assert.equal(reviews,1);
    fireEvent.click(within(within(target).getByText('Copied').closest<HTMLElement>('.in-page-alert')!).getByRole('button',{name:'Dismiss'}));
  } finally { cleanup(); dom.window.close(); Object.assign(globalThis, old); }
});

test('on a small screen the alerts show one card and a button cycles through them', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example', pretendToBeVisual: true });
  const listeners = new Set<() => void>(); const media = { matches: true, addEventListener: (_: string, run: () => void) => listeners.add(run), removeEventListener: (_: string, run: () => void) => listeners.delete(run) };
  Object.assign(dom.window, { matchMedia: () => media });
  const old = { window: globalThis.window, document: globalThis.document, localStorage: globalThis.localStorage };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage });
  const React = await import('react');
  const { cleanup, fireEvent, render } = await import('@testing-library/react');
  const { InPageAlerts } = await import('../apps/web/src/InPageAlerts.tsx');
  try {
    const standing = ['one', 'two', 'three'].map(key => ({ key, title: `Notice ${key}`, dismiss: () => {} }));
    const ui = render(React.createElement(InPageAlerts, { rows: [], shown: [], open() {}, standing }));
    const cards = () => [...ui.getByRole('region', { name: 'Session alerts' }).querySelectorAll('.in-page-alert strong')].map(item => item.textContent);
    assert.deepEqual(cards(), ['Notice one']);
    fireEvent.click(ui.getByRole('button', { name: /1 of 3 notifications/ }));
    assert.deepEqual(cards(), ['Notice two']);
    fireEvent.click(ui.getByRole('button', { name: /2 of 3 notifications/ })); fireEvent.click(ui.getByRole('button', { name: /3 of 3 notifications/ }));
    assert.deepEqual(cards(), ['Notice one']);
    ui.rerender(React.createElement(InPageAlerts, { rows: [], shown: [], open() {}, standing: standing.slice(0, 1) }));
    assert.equal(ui.queryAllByRole('button', { name: /notifications/ }).length, 0);
    assert.deepEqual(cards(), ['Notice one']);
  } finally { cleanup(); dom.window.close(); Object.assign(globalThis, old); }
});
