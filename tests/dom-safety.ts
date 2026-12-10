// A failing DOM assertion must stay small. Testing Library appends a pretty-printed
// copy of the whole container to lookup errors, and node:assert inspects compared
// values deeply; for a jsdom node that walks the entire window object graph and can
// take tens of gigabytes. Imported by every test that creates a JSDOM.
import { inspect } from 'node:util';
import { JSDOM } from 'jsdom';
import { configure } from '@testing-library/dom';

configure({ getElementError: message => Object.assign(new Error(message ?? 'Element lookup failed'), { name: 'TestingLibraryElementError' }) });

const describe = function (this: { nodeName?: string; id?: string; className?: unknown }) {
  if (!this.nodeName) return '[Window]';
  const id = this.id ? `#${this.id}` : '', cls = typeof this.className === 'string' && this.className ? `.${this.className.trim().split(/\s+/).join('.')}` : '';
  return `[${this.nodeName.toLowerCase()}${id}${cls}]`;
};
const patched = new WeakSet<object>();
const window = Object.getOwnPropertyDescriptor(JSDOM.prototype, 'window')!;
Object.defineProperty(JSDOM.prototype, 'window', {
  ...window,
  get(this: JSDOM) {
    const w = window.get!.call(this);
    if (!patched.has(w)) { patched.add(w); Object.defineProperty(w.EventTarget.prototype, inspect.custom, { value: describe, configurable: true }); }
    return w;
  },
});

/** A jsdom window that behaves like a visible tab: animation frames, a visible document (the inventory polls at its foreground rate) and a sidebar list with a height (the virtual list renders no rows in a 0px viewport). */
export function visibleWindow(w: Window & typeof globalThis, height = 800) {
  const size = (fallback: PropertyDescriptor | undefined, value: number) => ({ configurable: true, get(this: HTMLElement) { return this.classList?.contains('session-list') ? value : fallback?.get?.call(this) ?? 0; } });
  Object.defineProperty(w.document, 'visibilityState', { configurable: true, get: () => 'visible' });
  Object.defineProperty(w.document, 'hidden', { configurable: true, get: () => false });
  w.requestAnimationFrame ??= callback => w.setTimeout(() => callback(w.performance.now()), 16) as unknown as number;
  w.cancelAnimationFrame ??= id => w.clearTimeout(id);
  const proto = w.Element.prototype;
  Object.defineProperty(proto, 'clientHeight', size(Object.getOwnPropertyDescriptor(proto, 'clientHeight'), height));
  Object.defineProperty(proto, 'clientWidth', size(Object.getOwnPropertyDescriptor(proto, 'clientWidth'), 300));
}
