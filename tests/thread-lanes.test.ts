import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { clampShares, equalizeDivider, laneLayout, moveDivider, type LanePreview } from '../apps/web/src/lanes.ts';
import { sessionPath, threadParam } from '../apps/web/src/router.tsx';

const layout = (width: number, preview: LanePreview, options: { thread?: boolean; stacked?: boolean; prefer?: 'main' | 'thread' } = {}) => laneLayout({ width, preview, thread: options.thread ?? true, stacked: options.stacked ?? false, prefer: options.prefer });
const near = (actual: number[], expected: number[]) => { assert.equal(actual.length, expected.length); actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-6, `${actual} is not ${expected}`)); };

test('lane count follows the workspace width and the docked preview', () => {
  const both = { lanes: 2, conversation: 'both', arrangement: 'main-thread', squeezed: false };
  const three = { lanes: 3, conversation: 'both', arrangement: 'main-thread-preview', squeezed: false };
  for (const width of [1240, 1620, 1920]) { assert.deepEqual(layout(width, 'conversation'), both); assert.deepEqual(layout(width, 'split'), three); }
  for (const width of [840, 980, 1140, 1239]) {
    assert.deepEqual(layout(width, 'conversation'), both);
    assert.deepEqual(layout(width, 'split'), { lanes: 2, conversation: 'main', arrangement: 'conversation-preview', squeezed: true });
  }
  for (const width of [724, 839]) {
    assert.deepEqual(layout(width, 'conversation'), { lanes: 1, conversation: 'main', arrangement: undefined, squeezed: false });
    assert.deepEqual(layout(width, 'split'), { lanes: 2, conversation: 'main', arrangement: 'conversation-preview', squeezed: false });
  }
  // Common viewports: the sidebar takes 300px off the workspace.
  assert.equal(layout(1440 - 300, 'split').lanes, 2); assert.equal(layout(1440, 'split').lanes, 3);
  assert.equal(layout(1280 - 300, 'split').lanes, 2); assert.equal(layout(1280, 'split').lanes, 3);
  assert.equal(layout(1024 - 300, 'conversation').lanes, 1); assert.equal(layout(1024, 'conversation').lanes, 2);
});

test('a single conversation lane shows the preferred conversation, and nothing changes without a thread', () => {
  assert.equal(layout(1100, 'split', { prefer: 'thread' }).conversation, 'thread');
  assert.equal(layout(700, 'conversation', { prefer: 'thread' }).conversation, 'thread');
  // A stacked viewport and an expanded preview leave one conversation lane and no side by side arrangement.
  assert.deepEqual(layout(1000, 'split', { stacked: true, prefer: 'thread' }), { lanes: 1, conversation: 'thread', arrangement: undefined, squeezed: false });
  assert.deepEqual(layout(1000, 'conversation', { stacked: true }), { lanes: 1, conversation: 'main', arrangement: undefined, squeezed: false });
  assert.deepEqual(layout(1600, 'full', { prefer: 'thread' }), { lanes: 1, conversation: 'thread', arrangement: undefined, squeezed: true });
  for (const width of [600, 1000, 1600]) {
    assert.deepEqual(layout(width, 'conversation', { thread: false }), { lanes: 1, conversation: 'main', arrangement: undefined, squeezed: false });
    assert.deepEqual(layout(width, 'split', { thread: false }), { lanes: 2, conversation: 'main', arrangement: 'conversation-preview', squeezed: false });
    assert.equal(layout(width, 'split', { thread: false, stacked: true }).lanes, 1);
    assert.equal(layout(width, 'full', { thread: false }).lanes, 1);
  }
});

test('shares default per arrangement and are clamped to the lane minimums', () => {
  near(clampShares('main-thread', undefined, 1000), [.5, .5]);
  near(clampShares('main-thread-preview', undefined, 1650), [4 / 11, 4 / 11, 3 / 11]);
  near(clampShares('conversation-preview', undefined, 1100), [6 / 11, 5 / 11]);
  near(clampShares('main-thread', [3, 1], 1200), [.65, .35]);
  near(clampShares('main-thread', [1, 9], 1000), [.42, .58]);
  // Two lanes below their minimum leave the rest to the third.
  near(clampShares('main-thread-preview', [1, 1, 8], 1400), [.3, .3, .4]);
  // At 1240 only the minimums themselves fit, apart from the spare 20px.
  near(clampShares('main-thread-preview', [5, 1, 1], 1240), [440 / 1240, 420 / 1240, 380 / 1240]);
  // A workspace narrower than the minimums scales them down instead of overflowing.
  near(clampShares('conversation-preview', [9, 1], 700), [.525, .475]);
  near(clampShares('main-thread', [1, Number.NaN], 1000), [.5, .5]);
  near(clampShares('main-thread', [1, 1, 1], 1000), [.5, .5]);
});

test('a divider trades width between the two lanes beside it and stops at their minimums', () => {
  near(moveDivider('main-thread', undefined, 0, .02, 1000), [.52, .48]);
  near(moveDivider('main-thread', [.52, .48], 0, -.1, 1000), [.42, .58]);
  near(moveDivider('main-thread', undefined, 0, 1, 1000), [.58, .42]);
  near(moveDivider('main-thread', undefined, 0, -1, 1000), [.42, .58]);
  // The thread and preview divider leaves the main lane alone.
  near(moveDivider('main-thread-preview', [.4, .3, .3], 1, .05, 1600), [.4, .35, .25]);
  near(moveDivider('main-thread-preview', [.4, .3, .3], 1, 1, 1600), [.4, .6 - 380 / 1600, 380 / 1600]);
  near(moveDivider('main-thread-preview', [.4, .3, .3], 0, -1, 1600), [420 / 1600, .7 - 420 / 1600, .3]);
  near(equalizeDivider('main-thread-preview', [.5, .26, .24], 0, 2000), [.38, .38, .24]);
  near(equalizeDivider('conversation-preview', [.7, .3], 0, 1100), [.5, .5]);
  // Equal halves would put the conversation under its minimum here.
  near(equalizeDivider('conversation-preview', [.7, .3], 0, 820), [420 / 820, 400 / 820]);
});

test('the thread parameter rides on the session path', () => {
  assert.equal(sessionPath('', 'root'), '/s/root');
  assert.equal(sessionPath('', 'root', 'child'), '/s/root?thread=child');
  assert.equal(sessionPath('lab', 'root', 'a b/c'), '/m/lab/root?thread=a%20b%2Fc');
  assert.equal(sessionPath('lab', '', 'child'), '/m/lab');
  assert.equal(sessionPath('', '', 'child'), '/');
  assert.equal(threadParam('?thread=a%20b%2Fc'), 'a b/c');
  assert.equal(threadParam(new URL(sessionPath('lab', 'root', 'a&b=c'), 'https://x.example').search), 'a&b=c');
  assert.equal(threadParam('?thread='), undefined);
  assert.equal(threadParam('?preview-layout=1'), undefined);
  assert.equal(threadParam(''), undefined);
});

test('the workspace lays out the thread lane, resizes it from the divider, marks the focused lane and badges preview sources', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example', pretendToBeVisual: true });
  Object.defineProperty(dom.window, 'innerWidth', { value: 1280, configurable: true });
  dom.window.matchMedia = ((query: string) => ({ matches: /max-width:(\d+)px/.test(query) && 1280 <= Number(/max-width:(\d+)px/.exec(query)![1]), addEventListener() {}, removeEventListener() {} })) as never;
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react'); const { render, fireEvent, cleanup } = await import('@testing-library/react');
  const { FilePreviewHost, FilePreviewWorkspace, FilePreviewDialog, PersistentFilePreview, PreviewSessionContext } = await import('../apps/web/src/FilePreviewDialog.tsx');
  const { readLaneShares } = await import('../apps/web/src/lanes.ts');
  try {
    const layouts: unknown[] = []; const opened: string[] = [];
    const sessions = { selected: 'root', visible: ['root', 'child'], name: (id: string) => id === 'elsewhere' ? 'Other work' : undefined, open: (id: string) => { opened.push(id); }, badge: (id: string) => id === 'child' ? { label: 'Flaky upload test', muted: false } : id === 'root' ? { label: 'Main', muted: false } : undefined };
    const file = (label: string, session: string) => React.createElement(PersistentFilePreview, { key: label, dispose() {}, children: React.createElement(FilePreviewDialog, { sessionId: session, label, busy: false, downloadable: false, download() {}, close() {}, notice: '', children: label }) });
    const app = (files: React.ReactNode[], thread = true) => React.createElement(PreviewSessionContext.Provider, { value: sessions }, React.createElement(FilePreviewHost, null,
      React.createElement(FilePreviewWorkspace, { thread: thread && React.createElement('section', { className: 'workspace lane thread-lane' }, React.createElement('button', null, 'In thread')), prefer: 'thread', onLayout: layout => layouts.push(layout) },
        React.createElement('main', { className: 'workspace lane' }, React.createElement('button', null, 'In main'), files))));
    const view = render(app([]));
    const workspace = view.container.querySelector<HTMLElement>('.preview-workspace')!;
    assert.equal(workspace.dataset.lanes, '2'); assert.equal(workspace.dataset.conversation, 'both');
    assert.deepEqual([...workspace.children].map(child => child.className), ['workspace lane', 'lane-divider', 'workspace lane thread-lane', 'preview-windows']);
    assert.ok(workspace.querySelector('main')!.hasAttribute('data-focused'));
    fireEvent.pointerDown(view.getByText('In thread'));
    assert.ok(workspace.querySelector('.thread-lane')!.hasAttribute('data-focused')); assert.ok(!workspace.querySelector('main')!.hasAttribute('data-focused'));
    const divider = view.getByRole('separator', { name: 'Resize main session and thread' });
    assert.equal(divider.getAttribute('aria-valuenow'), '50');
    fireEvent.keyDown(divider, { key: 'ArrowRight', shiftKey: true });
    assert.equal(divider.getAttribute('aria-valuenow'), '60'); assert.equal(workspace.style.gridTemplateColumns, 'minmax(0,60fr) minmax(0,40fr)');
    assert.deepEqual(readLaneShares(), { 'main-thread': [.6, .4] });
    fireEvent.doubleClick(divider);
    assert.equal(divider.getAttribute('aria-valuenow'), '50'); assert.deepEqual(readLaneShares(), {});
    // At 1280 a docked preview makes three lanes. Tabs keep their order and share a tag only within a run.
    const files = [file('plan.md', 'root'), file('notes.md', 'root'), file('log.txt', 'child'), file('errors.txt', 'child'), file('sketch.svg', 'elsewhere'), file('result.txt', 'child')];
    view.rerender(app(files));
    assert.equal(workspace.dataset.lanes, '3'); assert.equal(workspace.style.gridTemplateColumns.split(' ').length, 3);
    assert.ok(view.getByRole('separator', { name: 'Resize thread and previews' }));
    const runs = [...workspace.querySelectorAll<HTMLElement>('.preview-tab-run')];
    assert.deepEqual(runs.map(run => [run.getAttribute('aria-label'), [...run.querySelectorAll('[role=tab]')].map(tab => tab.textContent)]), [
      [null, ['plan.md', 'notes.md']], ['Flaky upload test', ['log.txt', 'errors.txt']], ['Other work', ['sketch.svg']], ['Flaky upload test', ['result.txt']],
    ]);
    const badges = runs.flatMap(run => [...run.querySelectorAll<HTMLElement>('.preview-source')]);
    assert.deepEqual(badges.map(badge => [badge.textContent, badge.dataset.muted]), [['Flaky uploa...', undefined], ['Other work', 'true'], ['Flaky uploa...', undefined]]);
    assert.equal(workspace.querySelector('.file-preview-header > [aria-label="Show Main"]'), null);
    fireEvent.click(badges[0]); assert.deepEqual(opened, ['child']);
    fireEvent.click(workspace.querySelector('.file-preview:not(.tab-hidden) [aria-label="Expand preview"]')!);
    assert.equal(workspace.querySelectorAll('.preview-tab-run > [aria-label="Show Main"]').length, 1);
    fireEvent.click(workspace.querySelector('.file-preview:not(.tab-hidden) [aria-label="Restore preview size"]')!);
    assert.equal(workspace.querySelector('.preview-tab-run > [aria-label="Show Main"]'), null);
    // Without the thread the docked pane keeps its stylesheet columns.
    view.rerender(app(files, false));
    assert.equal(workspace.dataset.lanes, '2'); assert.equal(workspace.dataset.conversation, 'main'); assert.equal(workspace.style.gridTemplateColumns, '');
    assert.ok(view.getByRole('separator', { name: 'Resize main session and previews' }));
    assert.deepEqual(layouts.at(-1), { lanes: 2, conversation: 'main', arrangement: 'conversation-preview', squeezed: false });
  } finally { cleanup(); Object.assign(globalThis, original); }
});
