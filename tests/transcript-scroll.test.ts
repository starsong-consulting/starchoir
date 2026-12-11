import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { attachTranscriptScroll } from '../apps/web/src/transcript-scroll.ts';
import { resizeComposer } from '../apps/web/src/useComposerSize.ts';

// A pane whose rows stack vertically; jsdom has no layout, so the metrics are computed here.
function setup(heights: number[], viewport: number) {
  const dom = new JSDOM('<!doctype html><html><body><div id="pane"><ol id="rows"></ol></div></body></html>');
  const document = dom.window.document;
  const pane = document.getElementById('pane')!; const list = document.getElementById('rows')!;
  const layout = { heights: [...heights], viewport, top: 0 };
  const total = () => layout.heights.reduce((sum, height) => sum + height, 0);
  const limit = () => Math.max(0, total() - layout.viewport);
  const rect = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON() {} });
  Object.defineProperties(pane, {
    scrollHeight: { get: () => Math.max(total(), layout.viewport) },
    clientHeight: { get: () => layout.viewport },
    scrollTop: { get: () => Math.min(layout.top, limit()), set: (value: number) => { layout.top = Math.max(0, Math.min(value, limit())); } },
  });
  pane.getBoundingClientRect = () => rect(100, layout.viewport);
  const row = (index: number) => {
    const node = document.createElement('li'); node.dataset.rowId = `row-${index}`;
    node.getBoundingClientRect = () => { const at = [...list.children].indexOf(node); return rect(100 - pane.scrollTop + layout.heights.slice(0, at).reduce((sum, height) => sum + height, 0), layout.heights[at]); };
    return node;
  };
  heights.forEach((_, index) => list.append(row(index)));
  const observers: { callback: () => void; targets: Element[] }[] = [];
  const original = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { targets: Element[] = []; constructor(public callback: () => void) { observers.push(this); } observe(target: Element) { this.targets.push(target); } unobserve() {} disconnect() { this.targets = []; } } as never;
  const resize = () => { for (const observer of observers) if (observer.targets.length) observer.callback(); };
  const scrollTo = (value: number) => { pane.scrollTop = value; pane.dispatchEvent(new dom.window.Event('scroll')); };
  const offset = (index: number) => list.children[index].getBoundingClientRect().top - 100;
  return { pane, list, layout, row, resize, scrollTo, offset, limit, restore: () => { globalThis.ResizeObserver = original; dom.window.close(); } };
}

test('an attached transcript stays at the bottom when the pane shrinks or grows', () => {
  const t = setup(Array(20).fill(100), 600);
  try {
    const state = { current: true };
    const control = attachTranscriptScroll(t.pane, { state });
    assert.equal(t.pane.scrollTop, 1400);
    t.layout.viewport = 420; t.resize();
    assert.equal(t.pane.scrollTop, 1580);
    t.layout.viewport = 700; t.resize();
    assert.equal(t.pane.scrollTop, 1300);
    assert.equal(state.current, true);
    control.dispose();
  } finally { t.restore(); }
});

test('measuring a draft does not let the transcript clamp its position before the final composer height', () => {
  const t = setup(Array(20).fill(100), 600);
  const document = t.pane.ownerDocument, previousWindow = globalThis.window;
  Object.assign(globalThis, { window: document.defaultView });
  const row = document.createElement('div'), input = document.createElement('textarea');
  row.className = 'composer-input-row'; row.style.minHeight = '36px';
  input.style.cssText = 'height:84px; border-width:0px; padding:0px; line-height:20px;';
  row.append(input); t.pane.after(row);
  const rowHeight = () => Math.max(parseFloat(row.style.minHeight), parseFloat(input.style.height));
  row.getBoundingClientRect = () => new document.defaultView!.DOMRect(0, 0, 600, rowHeight());
  const layout = () => { t.layout.viewport = 684 - rowHeight(); t.layout.top = t.pane.scrollTop; };
  let draftHeight = 84;
  // The synchronous layout forced by scrollHeight clamps scrollTop immediately, even when no resize notification will be delivered.
  Object.defineProperty(input, 'scrollHeight', { get() { layout(); return draftHeight; } });
  const state = { current: true }, control = attachTranscriptScroll(t.pane, { state });
  const type = (height: number) => { draftHeight = height; resizeComposer(input); layout(); t.resize(); };
  try {
    type(84); assert.equal(t.pane.scrollTop, 1400); assert.equal(state.current, true);
    type(104); assert.equal(t.pane.scrollTop, t.limit());
    type(64); assert.equal(t.pane.scrollTop, t.limit());
    const reading = t.limit() - 13; t.scrollTo(reading);
    type(84); assert.equal(t.pane.scrollTop, reading); assert.equal(state.current, false);
    assert.equal(row.style.minHeight, '36px');
  } finally { control.dispose(); Object.assign(globalThis, { window: previousWindow }); t.restore(); }
});

test('an attached transcript stays at the bottom when its content grows or reflows', () => {
  const t = setup(Array(20).fill(100), 600);
  try {
    const seen: boolean[] = [];
    const state = { current: true };
    const control = attachTranscriptScroll(t.pane, { state, onChange: bottom => seen.push(bottom) });
    t.layout.heights.push(250); t.list.append(t.row(20)); t.resize();
    assert.equal(t.pane.scrollTop, 1650);
    // A late image makes an earlier row taller.
    t.layout.heights[3] = 400; t.resize();
    assert.equal(t.pane.scrollTop, 1950);
    // A narrower pane reflows every row and shrinks the viewport in the same pass.
    t.layout.heights = t.layout.heights.map(height => height + 40); t.layout.viewport = 500; t.resize();
    assert.equal(t.pane.scrollTop, t.limit());
    assert.equal(state.current, true);
    assert.equal(seen.at(-1), true);
    control.dispose();
  } finally { t.restore(); }
});

test('a detached transcript keeps its first visible row in place through resizes', () => {
  const t = setup(Array(20).fill(100), 600);
  try {
    const state = { current: true };
    const control = attachTranscriptScroll(t.pane, { state });
    t.scrollTo(730);
    assert.equal(state.current, false);
    assert.equal(t.offset(7), -30);
    // Shrinking from the bottom edge moves nothing.
    t.layout.viewport = 400; t.resize();
    assert.equal(t.pane.scrollTop, 730);
    // A narrower pane makes the rows above the reader taller.
    t.layout.heights = t.layout.heights.map(height => height + 50); t.resize();
    assert.equal(t.offset(7), -30);
    assert.equal(t.pane.scrollTop, 1080);
    // Older rows prepended above keep the same row under the reader.
    const anchor = t.list.children[7];
    t.layout.heights.unshift(300, 300); t.list.prepend(t.row(-2), t.row(-1)); t.resize();
    assert.equal(anchor.getBoundingClientRect().top - 100, -30);
    // New content below does not pull the reader down.
    t.layout.heights.push(500); t.list.append(t.row(99)); t.resize();
    assert.equal(anchor.getBoundingClientRect().top - 100, -30);
    assert.equal(state.current, false);
    control.dispose();
  } finally { t.restore(); }
});

test('a detached transcript keeps the text at the top edge in place when an image above it in the same row loads', () => {
  const t = setup([100, 100, 800, 100, 100], 400);
  try {
    // Row 2 holds an image followed by a paragraph; the image has no height until it loads.
    const row = t.list.children[2] as HTMLElement; const parts = { image: 0, text: 800 };
    const part = (top: () => number, height: () => number) => { const node = row.ownerDocument.createElement('div'); node.getBoundingClientRect = () => { const at = top(); return { top: at, bottom: at + height(), height: height(), left: 0, right: 0, width: 0, x: 0, y: at, toJSON() {} } as DOMRect; }; row.append(node); return node; };
    part(() => row.getBoundingClientRect().top, () => parts.image);
    const text = part(() => row.getBoundingClientRect().top + parts.image, () => parts.text);
    const control = attachTranscriptScroll(t.pane, { state: { current: true } });
    t.scrollTo(500);
    const before = text.getBoundingClientRect().top;
    parts.image = 300; t.layout.heights[2] = 1100; t.resize();
    assert.equal(text.getBoundingClientRect().top, before);
    assert.equal(t.pane.scrollTop, 800);
    control.dispose();
  } finally { t.restore(); }
});

test('scrolling up detaches and returning to the bottom re-attaches', () => {
  const t = setup(Array(20).fill(100), 600);
  try {
    const seen: boolean[] = [];
    const state = { current: true };
    const control = attachTranscriptScroll(t.pane, { state, onChange: bottom => seen.push(bottom) });
    // A small scroll up inside the near-bottom band still detaches.
    t.scrollTo(1370);
    assert.equal(state.current, false);
    assert.equal(seen.at(-1), true);
    t.layout.heights.push(300); t.list.append(t.row(20)); t.resize();
    assert.equal(t.pane.scrollTop, 1370);
    t.scrollTo(900);
    assert.deepEqual([state.current, seen.at(-1)], [false, false]);
    // Scrolling down without reaching the bottom band stays detached.
    t.scrollTo(1200);
    assert.equal(state.current, false);
    t.scrollTo(1690);
    assert.deepEqual([state.current, seen.at(-1)], [true, true]);
    t.layout.heights.push(200); t.list.append(t.row(21)); t.resize();
    assert.equal(t.pane.scrollTop, t.limit());
    // A scroll up that lands together with new content is the reader's, not a layout shift.
    t.pane.scrollTop = 1500; t.layout.heights.push(200); t.list.append(t.row(22)); t.resize();
    assert.equal(state.current, false);
    assert.equal(t.pane.scrollTop, 1500);
    control.follow();
    assert.deepEqual([state.current, t.pane.scrollTop], [true, t.limit()]);
    control.dispose();
    t.layout.heights.push(200); t.resize();
    assert.notEqual(t.pane.scrollTop, t.limit());
  } finally { t.restore(); }
});
