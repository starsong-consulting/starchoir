import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { LAYOUT_FILE, applyPreset, equalizeSplit, insertFrame, layoutFromFiles, nUpLayout, distinctNames, layoutIdentity, layoutSource, leaves, moveFrame, neighborFrame, normalizeSizes, parseLayout, placeFrame, PRESETS, removeFrame, resizeSplit, routeTarget, serializeLayout, splitFrame, swapFrames, tileLayout, zoneAt, type Frame, type PreviewLayout } from '../apps/web/src/preview-layout.ts';
import { loadArrangement, saveArrangement } from '../apps/web/src/preview-store.ts';
import { FILE_DRAG } from '../apps/web/src/file-drag.ts';

const takes = { starchoirPreview: 1, title: 'Taktgeber takes', root: { type: 'row', children: [
  { type: 'compare', playback: 'sync', items: [{ path: 'renders/take-1.mp3', title: 'Take 1' }, { path: '../other/take-2.mp3' }] },
  { type: 'column', children: [{ type: 'file', id: 'lyrics', path: 'lyrics.md' }, { type: 'list', target: 'lyrics', items: [{ path: 'lyrics.md' }, { title: 'Notes', open: { lyrics: '/abs/notes.txt' } }] }] },
] } };

test('a layout file resolves its paths against its folder and names every frame', () => {
  const layout = parseLayout(JSON.stringify(takes), '/home/u/song/takes.starchoir-preview.json');
  assert.equal(layout.title, 'Taktgeber takes');
  const [compare, file, list] = leaves(layout.root);
  assert.deepEqual(compare.type === 'compare' && compare.items.map(item => item.path), ['/home/u/song/renders/take-1.mp3', '/home/u/other/take-2.mp3']);
  assert.deepEqual(file, { type: 'file', id: 'lyrics', path: '/home/u/song/lyrics.md' });
  assert.deepEqual(list.type === 'list' && list.items[1].open, { lyrics: '/abs/notes.txt' });
  assert.equal(new Set(leaves(layout.root).map(frame => frame.id)).size, 3);
});

test('a layout written before the rename to Starchoir still opens', () => {
  const { starchoirPreview: _, ...legacy } = takes;
  assert.equal(parseLayout(JSON.stringify({ pircPreview: 1, ...legacy }), '/s/takes.pirc-preview.json').title, 'Taktgeber takes');
  assert.ok(LAYOUT_FILE.test('/s/takes.pirc-preview.json') && LAYOUT_FILE.test('/s/takes.starchoir-preview.json') && !LAYOUT_FILE.test('/s/takes.json'));
});

test('a layout file is rejected for unsafe paths, unknown targets, wrong media and malformed input', () => {
  const parse = (root: unknown, extra: object = {}) => () => parseLayout(JSON.stringify({ starchoirPreview: 1, root, ...extra }), '/a/x.starchoir-preview.json');
  assert.throws(() => parseLayout('{', '/a/x.starchoir-preview.json'), /not valid JSON/);
  assert.throws(() => parseLayout(JSON.stringify({ root: { type: 'file' } }), '/a/x.starchoir-preview.json'), /Invalid preview layout at starchoirPreview/);
  for (const path of ['https://example.com/a.mp3', 'javascript:alert(1)', '//server/share/a.txt', 'a\u0000.txt', '']) assert.throws(parse({ type: 'file', path }), /Invalid preview layout at root\.path/, path);
  assert.throws(parse({ type: 'compare', items: [{ path: 'notes.txt' }] }), /audio or video/);
  assert.throws(parse({ type: 'row', children: [{ type: 'file', id: 'a' }, { type: 'folder', path: '.', target: 'b' }] }), /"b" is not the id of a file frame/);
  assert.throws(parse({ type: 'row', children: [{ type: 'file', id: 'a' }, { type: 'file', id: 'a' }] }), /used twice/);
  assert.throws(parse({ type: 'iframe', src: 'x' }), /Invalid preview layout at root/);
  let deep: unknown = { type: 'file' }; for (let i = 0; i < 20; i++) deep = { type: i % 2 ? 'row' : 'column', children: [deep, { type: 'file' }] };
  assert.equal(leaves(parseLayout(JSON.stringify({ starchoirPreview: 1, root: deep }), '/a/x.starchoir-preview.json').root).length, 21, 'frames nest and multiply without a cap');
  assert.equal(leaves(parseLayout(JSON.stringify({ starchoirPreview: 1, root: { type: 'row', children: Array.from({ length: 40 }, () => ({ type: 'file' })) } }), '/a/x.starchoir-preview.json').root).length, 40);
  assert.doesNotThrow(parse({ type: 'file', path: 'C:/music/a.mp3' }));
});

test('files opened together become a comparison, a viewer with a list, and a folder for a lone file', () => {
  const mixed = layoutFromFiles(['/s/a.mp3', '/s/b.mp3', '/s/lyrics.md'], '/s/b.mp3').root;
  assert.deepEqual(leaves(mixed).map(frame => frame.type), ['compare', 'file']);
  const many = layoutFromFiles(['/s/a.md', '/s/b.md', '/s/c.png'], '/s/b.md').root;
  assert.deepEqual(leaves(many).map(frame => [frame.type, frame.type === 'file' ? frame.path : undefined]), [['file', '/s/b.md'], ['list', undefined]]);
  assert.deepEqual(leaves(layoutFromFiles(['/s/a.md']).root).map(frame => [frame.type, 'path' in frame && frame.path]), [['file', '/s/a.md'], ['folder', '/s']]);
});

test('a path opens in the frame showing its kind, and frames move, split and collapse', () => {
  const root = parseLayout(JSON.stringify({ starchoirPreview: 1, root: { type: 'row', children: [{ type: 'file', id: 'player', path: 'a.mp3' }, { type: 'file', id: 'text', path: 'a.md' }, { type: 'file', id: 'spare' }] } }), '/s/x.starchoir-preview.json').root;
  assert.equal(routeTarget(root, '/s/b.wav'), 'player');
  assert.equal(routeTarget(root, '/s/b.txt'), 'text');
  assert.equal(routeTarget(root, '/s/b.png'), 'spare');
  assert.equal(routeTarget(root, '/s/b.png', 'text'), 'text');
  const ids = (frame: Frame): unknown => 'children' in frame ? [frame.type, ...frame.children.map(ids)] : frame.id;
  assert.deepEqual(ids(moveFrame(root, 'spare', -1)), ['row', 'player', 'spare', 'text']);
  assert.equal(moveFrame(root, 'player', -1), root);
  const split = splitFrame(root, 'text', 'column', { type: 'file', id: 'new' });
  assert.deepEqual(ids(split), ['row', 'player', ['column', 'text', 'new'], 'spare']);
  assert.deepEqual(ids(removeFrame(split, 'new')), ['row', 'player', 'text', 'spare']);
  assert.deepEqual(ids(splitFrame(root, 'text', 'row', { type: 'file', id: 'new' })), ['row', 'player', 'text', 'new', 'spare']);
  assert.equal(removeFrame({ type: 'file', id: 'only' }, 'only').id, 'only');
});

const pictures = { starchoirPreview: 1, root: { type: 'compare', view: 'swipe', items: [{ path: 'before.png', title: 'Before' }, { path: 'after.png' }] } };

async function setup(width = 1280) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example', pretendToBeVisual: true });
  Object.defineProperty(dom.window, 'innerWidth', { value: width, configurable: true });
  dom.window.matchMedia = ((query: string) => ({ matches: /max-width:(\d+)px/.test(query) && width <= Number(/max-width:(\d+)px/.exec(query)![1]), addEventListener() {}, removeEventListener() {} })) as never;
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, HTMLDialogElement: globalThis.HTMLDialogElement, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLDialogElement: dom.window.HTMLDialogElement });
  Object.assign(dom.window.HTMLMediaElement.prototype, { pause() {}, play: async () => {} });
  const React = await import('react'); const testing = await import('@testing-library/react'); const preview = await import('../apps/web/src/FilePreviewDialog.tsx');
  const { FileLink, FileContext } = await import('../apps/web/src/FileAttachment.tsx');
  const files: Record<string, string> = { '/s/pictures.starchoir-preview.json': JSON.stringify(pictures), '/s/takes.starchoir-preview.json': JSON.stringify(takes), '/s/lyrics.md': 'Tick tock lyrics', '/s/single.starchoir-preview.json': JSON.stringify({ starchoirPreview: 1, root: { type: 'row', children: [{ type: 'file', path: '/s/lyrics.md' }, { type: 'folder', path: '/s' }] } }), '/abs/notes.txt': 'Session notes', '/s/renders/take-1.mp3': 'x', '/other/take-2.mp3': 'x' };
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const { operation } = JSON.parse(String(init?.body)); const text = files[operation.path];
    if (text === undefined) return Response.json({ error: 'denied' });
    return Response.json({ name: String(operation.path).split('/').at(-1), total: text.length, offset: text.length, complete: true, data: btoa(text), version: 'v1', mime: /\.mp3$/.test(operation.path) ? 'application/octet-stream' : 'text/plain' });
  }) as typeof fetch;
  const link = (path: string) => React.createElement(FileContext.Provider, { value: { session: 'a', available: true } }, React.createElement(FileLink, { path, children: 'open it' }));
  const app = (path: string) => React.createElement(preview.FilePreviewHost, null, React.createElement(preview.FilePreviewWorkspace, null, React.createElement('main', null, link(path))));
  const restore = async (ui: { unmount: () => void }) => { ui.unmount(); await new Promise(resolve => dom.window.setTimeout(resolve, 50)); testing.cleanup(); Object.assign(globalThis, original); };
  return { dom, testing, app, restore, React };
}

test('a layout file opens as one window of frames: takes to compare beside the lyrics, with a list that loads other text', async () => {
  const { dom, React, testing: { render, fireEvent, waitFor }, app, restore } = await setup();
  const ui = render(app('/s/takes.starchoir-preview.json'));
  try {
    fireEvent.click(ui.getByText('open it'));
    const players = await waitFor(() => { const found = [...ui.baseElement.querySelectorAll('audio')]; assert.equal(found.length, 2); return found; });
    assert.equal(ui.baseElement.querySelectorAll('.file-preview').length, 1);
    assert.equal(ui.baseElement.querySelector('.file-preview-header .pane-heading-name')!.textContent, 'Taktgeber takes');
    assert.match(players[1].querySelector('source')!.src, /\/api\/playback\?session=a&path=%2Fother%2Ftake-2\.mp3&revision=v1$/);
    await waitFor(() => assert.match(ui.baseElement.querySelector('[data-frame=file]')!.textContent!, /Tick tock lyrics/));
    assert.equal(ui.baseElement.querySelector('.compare')!.getAttribute('data-view'), 'grid');

    // Same position: starting the second take stops the first and continues where it was.
    let paused = false; players[0].currentTime = 42;
    Object.defineProperty(players[0], 'paused', { get: () => paused, configurable: true }); players[0].pause = () => { paused = true; };
    fireEvent.play(players[1]);
    assert.equal(paused, true); assert.equal(players[1].currentTime, 42);
    assert.equal(ui.baseElement.querySelector('.compare-item[data-active] .compare-take')!.textContent, '2take-2.mp3');

    fireEvent.click(ui.getByRole('radio', { name: 'Single' }));
    assert.equal(ui.baseElement.querySelector('.compare')!.getAttribute('data-view'), 'single');
    assert.deepEqual([...ui.baseElement.querySelectorAll('audio')], players);
    fireEvent.click(ui.baseElement.querySelector('.compare-picker .compare-take')!);
    assert.equal(ui.baseElement.querySelector('.compare-item[data-active] .compare-take')!.textContent, '1Take 1');

    fireEvent.click(ui.getByText('Notes'));
    await waitFor(() => assert.match(ui.baseElement.querySelector('[data-frame=file]')!.textContent!, /Session notes/));
    assert.equal(ui.getByText('Notes').closest('button')!.getAttribute('aria-current'), 'true');
    assert.deepEqual([...ui.baseElement.querySelectorAll('audio')], players);

    let popout: string | undefined;
    dom.window.open = path => { popout = String(path); return dom.window as unknown as Window; };
    fireEvent.click(ui.getByRole('button', { name: 'Open in a browser window' }));
    const id = new URL(popout!, dom.window.location.href).searchParams.get('preview-layout')!;
    const { LayoutPopout } = await import('../apps/web/src/LayoutPopout.tsx');
    ui.rerender(React.createElement(LayoutPopout, { id }));
    assert.equal(ui.baseElement.querySelector('.layout-popout > .pane-heading .pane-heading-name')?.textContent, 'Taktgeber takes');
    assert.ok(ui.baseElement.querySelector('.layout-popout > footer[aria-label="Layout controls"]'));
    await waitFor(() => assert.match(ui.baseElement.querySelector('[data-frame=file]')!.textContent!, /Session notes/));
  } finally { await restore(ui); }
});

test('on a phone a layout stacks its frames, compares one take at a time and keeps Close reachable', async () => {
  const { testing: { render, fireEvent, waitFor }, app, restore } = await setup(390);
  const ui = render(app('/s/takes.starchoir-preview.json'));
  try {
    fireEvent.click(ui.getByText('open it'));
    await waitFor(() => assert.equal(ui.baseElement.querySelectorAll('audio').length, 2));
    assert.equal(ui.baseElement.querySelector('.compare')!.getAttribute('data-view'), 'single');
    assert.ok(ui.baseElement.querySelector('.preview-composite[data-narrow]'));
    // One frame shows at a time, each with a tab.
    const tabs = [...ui.baseElement.querySelectorAll<HTMLElement>('.preview-frame-tabs [role=tab]')];
    assert.deepEqual(tabs.map(tab => [tab.textContent, tab.getAttribute('aria-selected')]), [['Comparison', 'true'], ['lyrics.md', 'false'], ['Files', 'false']]);
    const shown = () => [...ui.baseElement.querySelectorAll('.preview-frame:not([data-hidden])')].map(frame => frame.getAttribute('data-frame'));
    assert.deepEqual(shown(), ['compare']);
    assert.equal(ui.baseElement.querySelector('.preview-divider'), null);
    const players = [...ui.baseElement.querySelectorAll('audio')];
    fireEvent.click(tabs[2]); assert.deepEqual(shown(), ['list']);
    // A list item opens its file in another frame, which comes forward.
    fireEvent.click(ui.getByText('Notes'));
    assert.deepEqual(shown(), ['file']);
    assert.deepEqual([...ui.baseElement.querySelectorAll('audio')], players);
    assert.ok(ui.baseElement.querySelector('.file-preview.docked [aria-label="Close preview"]'));
  } finally { await restore(ui); }
});

test('a layout of a file beside its folder can have a frame added and removed', async () => {
  const { testing: { render, fireEvent, waitFor }, app, restore } = await setup();
  const ui = render(app('/s/single.starchoir-preview.json'));
  try {
    fireEvent.click(ui.getByText('open it'));
    await waitFor(() => assert.match(ui.baseElement.querySelector('[data-frame=file]')?.textContent ?? '', /Tick tock lyrics/));
    assert.equal(ui.baseElement.querySelectorAll('.file-preview').length, 1);
    assert.deepEqual([...ui.baseElement.querySelectorAll('.preview-frame')].map(frame => frame.getAttribute('data-frame')), ['file', 'folder']);
    fireEvent.click(ui.baseElement.querySelector('[data-frame=file] [aria-label="Frame options"]')!);
    fireEvent.click(ui.getByText('Add frame below'));
    // Frames keep their DOM order; the new one sits below the file, and the folder keeps its narrow column.
    const added = [...ui.baseElement.querySelectorAll<HTMLElement>('.preview-frame')];
    assert.deepEqual(added.map(frame => frame.getAttribute('data-frame')), ['file', 'folder', 'file']);
    assert.deepEqual(added.map(frame => [frame.style.left, frame.style.top, frame.style.height]), [['0%', '0%', '50%'], ['74.545%', '0%', '100%'], ['0%', '50%', '50%']]);
    fireEvent.change(ui.getByLabelText('Path to a file or folder'), { target: { value: '/abs/notes.txt' } });
    fireEvent.click(ui.getByText('Open'));
    await waitFor(() => assert.match(ui.baseElement.querySelectorAll('[data-frame=file]')[1].textContent!, /Session notes/));
    fireEvent.click(ui.baseElement.querySelectorAll('[data-frame=file] [aria-label="Frame options"]')[0]);
    fireEvent.click(ui.getByText('Remove frame'));
    assert.deepEqual([...ui.baseElement.querySelectorAll('.preview-frame')].map(frame => frame.getAttribute('data-frame')), ['folder', 'file']);
    await waitFor(() => assert.match(ui.baseElement.querySelector('[data-frame=file]')!.textContent!, /Session notes/));
  } finally { await restore(ui); }
});

const ids = (frame: Frame): unknown => 'children' in frame ? [frame.type, ...frame.children.map(ids)] : frame.id;
const leaf = (id: string): Frame => ({ type: 'file', id });
const row = (id: string, children: Frame[], sizes?: number[]): Frame => ({ type: 'row', id, children, ...(sizes ? { sizes } : {}) });
const column = (id: string, children: Frame[], sizes?: number[]): Frame => ({ type: 'column', id, children, ...(sizes ? { sizes } : {}) });
const sizesOf = (frame: Frame) => 'children' in frame ? frame.sizes : undefined;
const near = (actual: number[] | undefined, expected: number[]) => { assert.ok(actual); assert.deepEqual(actual.map(value => Math.round(value)), expected); };

test('frames drop onto edges and centers: an edge moves or docks, the center swaps, and sizes follow', () => {
  const root = row('r', [leaf('a'), column('c', [leaf('b'), leaf('d')]), leaf('e')], [50, 30, 20]);
  // An edge in the direction of the parent joins it; the others give up an equal share.
  const beside = insertFrame(root, 'a', 'right', leaf('n'));
  assert.deepEqual(ids(beside), ['row', 'a', 'n', ['column', 'b', 'd'], 'e']);
  near(sizesOf(beside), [38, 25, 23, 15]);
  // Across it, the target is wrapped and keeps its place and size.
  const above = insertFrame(root, 'a', 'top', leaf('n'));
  assert.deepEqual(ids(above), ['row', ['column', 'n', 'a'], ['column', 'b', 'd'], 'e']);
  near(sizesOf(above), [50, 30, 20]);
  // The root's id docks to a side of the whole layout.
  assert.deepEqual(ids(insertFrame(root, 'r', 'left', leaf('n'))), ['row', 'n', 'a', ['column', 'b', 'd'], 'e']);
  assert.deepEqual(ids(insertFrame(root, 'r', 'bottom', leaf('n'))), ['column', ['row', 'a', ['column', 'b', 'd'], 'e'], 'n']);

  // Moving a frame out of a column of two dissolves the column; its sibling takes the slot.
  const moved = placeFrame(root, 'd', 'a', 'left');
  assert.deepEqual(ids(moved), ['row', 'd', 'a', 'b', 'e']);
  near(sizesOf(moved), [25, 38, 23, 15]);
  assert.deepEqual(ids(placeFrame(root, 'e', 'b', 'bottom')), ['row', 'a', ['column', 'b', 'e', 'd']]);
  near(sizesOf(placeFrame(root, 'e', 'b', 'bottom')), [63, 38]);
  // A frame dropped at the layout's edge when its removal dissolves the root still docks.
  assert.deepEqual(ids(placeFrame(row('r', [leaf('a'), leaf('b')]), 'a', 'r', 'bottom')), ['column', 'b', 'a']);
  const swapped = placeFrame(root, 'a', 'd', 'center');
  assert.deepEqual(ids(swapped), ['row', 'd', ['column', 'b', 'a'], 'e']);
  assert.deepEqual(sizesOf(swapped), [50, 30, 20]);
  assert.equal(swapFrames(root, 'a', 'c'), root);
  assert.equal(placeFrame(root, 'a', 'a', 'left'), root);
  assert.equal(placeFrame(root, 'c', 'a', 'left'), root);

  const removed = removeFrame(root, 'e');
  assert.deepEqual(ids(removed), ['row', 'a', ['column', 'b', 'd']]);
  near(sizesOf(removed), [63, 38]);
  // A column left inside a column joins it, each frame keeping its share.
  const nested = column('c1', [leaf('a'), row('r1', [column('c2', [leaf('b'), leaf('d')], [25, 75]), leaf('x')])], [40, 60]);
  const joined = removeFrame(nested, 'x');
  assert.deepEqual(ids(joined), ['column', 'a', 'b', 'd']);
  near(sizesOf(joined), [40, 15, 45]);

  // Frames keep coming: there is no frame cap.
  let wide: Frame = leaf('f0');
  for (let i = 1; i < 40; i++) wide = insertFrame(wide, 'f0', i % 8 ? 'right' : 'bottom', leaf(`g${i}`));
  assert.equal(leaves(insertFrame(wide, 'f0', 'left', leaf('late'))).length, 41);
});

test('dividers resize two neighbors within a minimum, sizes normalize, and the tiling places frames and finds neighbors', () => {
  assert.deepEqual(normalizeSizes([1, 3], 2), [.25, .75]);
  assert.deepEqual(normalizeSizes([1, 3], 3), [1 / 3, 1 / 3, 1 / 3]);
  assert.deepEqual(normalizeSizes([0, -2], 2), [.5, .5]);
  const root = row('r', [leaf('a'), column('c', [leaf('b'), leaf('d')]), leaf('e')]);
  const third = [1 / 3, 1 / 3, 1 / 3];
  near(sizesOf(resizeSplit(root, 'r', 0, third, .1)), [43, 23, 33]);
  // Neither neighbor shrinks below the minimum, and the others are untouched.
  near(sizesOf(resizeSplit(root, 'r', 0, third, .9, .1)), [57, 10, 33]);
  near(sizesOf(resizeSplit(root, 'r', 1, third, -.9, .1)), [33, 10, 57]);
  assert.equal(resizeSplit(root, 'r', 2, third, .1), root);
  assert.equal(resizeSplit(root, 'a', 0, third, .1), root);
  assert.deepEqual(sizesOf(equalizeSplit(resizeSplit(root, 'r', 0, third, .2), 'r')), [33.33, 33.33, 33.33]);

  const tiling = tileLayout(row('r', [leaf('a'), column('c', [leaf('b'), leaf('d')], [25, 75]), leaf('e')], [50, 30, 20]));
  assert.deepEqual(tiling.frames.get('a'), { x: 0, y: 0, w: .5, h: 1 });
  assert.deepEqual(tiling.frames.get('d'), { x: .5, y: .25, w: .3, h: .75 });
  assert.deepEqual(tiling.dividers.map(divider => [divider.split, divider.index, divider.direction, divider.rect.x, divider.rect.y]), [['r', 0, 'row', .5, 0], ['c', 0, 'column', .5, .25], ['r', 1, 'row', .8, 0]]);
  assert.equal(neighborFrame(tiling, 'a', 'right'), 'd');
  assert.equal(neighborFrame(tiling, 'd', 'up'), 'b');
  assert.equal(neighborFrame(tiling, 'b', 'right'), 'e');
  assert.equal(neighborFrame(tiling, 'e', 'left'), 'd');
  assert.equal(neighborFrame(tiling, 'a', 'left'), undefined);
  // Unsized, a player or a list takes what it needs and the text beside it the rest.
  const natural = tileLayout(column('c', [{ type: 'file', id: 'song', path: '/s/a.mp3' }, { type: 'file', id: 'text', path: '/s/a.md' }]), 1000, 1000);
  assert.deepEqual([natural.frames.get('song')!.h, natural.frames.get('text')!.h], [.22, .78]);
  assert.deepEqual([zoneAt(.1, .5), zoneAt(.9, .5), zoneAt(.5, .1), zoneAt(.5, .95), zoneAt(.5, .5), zoneAt(.3, .7)], ['left', 'right', 'top', 'bottom', 'center', 'center']);
});

test('presets rearrange the frames without losing any, and a layout survives saving and reopening', () => {
  const root = parseLayout(JSON.stringify(takes), '/s/takes.starchoir-preview.json').root;
  const [compare, lyrics, list] = leaves(root).map(frame => frame.id);
  for (const preset of PRESETS) assert.deepEqual(leaves(applyPreset(root, preset.id, '/s')).filter(frame => [compare, lyrics, list].includes(frame.id)).length, 3, preset.id);
  const shape = (frame: Frame): unknown => 'children' in frame ? [frame.type, ...frame.children.map(shape)] : frame.type === 'file' && !frame.path ? 'empty' : frame.id;
  assert.equal(applyPreset(root, 'single'), root);
  assert.deepEqual(shape(applyPreset(root, 'columns-2')), ['row', compare, ['column', lyrics, list]]);
  assert.deepEqual(shape(applyPreset(root, 'rows-2')), ['column', compare, ['row', lyrics, list]]);
  assert.deepEqual(shape(applyPreset(root, 'columns-3')), ['row', compare, lyrics, list]);
  assert.deepEqual(shape(applyPreset(root, 'grid-4')), ['column', ['row', compare, lyrics], ['row', list, 'empty']]);
  assert.deepEqual(shape(applyPreset(root, 'media-text')), ['row', compare, ['column', lyrics, list]]);
  assert.deepEqual(shape(applyPreset(root, 'list-viewer')), ['row', list, ['column', compare, lyrics]]);
  assert.deepEqual(sizesOf(applyPreset(root, 'list-viewer')), [28, 72]);
  // Without a list, a folder at the layout's own folder stands in.
  const browse = applyPreset({ type: 'file', id: 'only', path: '/s/a.md' }, 'list-viewer', '/s');
  assert.deepEqual(leaves(browse).map(frame => [frame.type, 'path' in frame && frame.path]), [['folder', '/s'], ['file', '/s/a.md']]);

  // Rearranged, resized, with a picture comparison and one frame maximized: the saved file opens as the same layout.
  const grid = applyPreset(root, 'grid-4');
  const arranged: PreviewLayout = { title: 'Takes', maximized: lyrics, root: resizeSplit(insertFrame(grid, lyrics, 'right', { type: 'compare', id: 'shots', view: 'swipe', items: [{ path: '/s/a.png' }, { path: '/s/b.png' }] }), grid.id, 0, [.5, .5], .2) };
  near(sizesOf(arranged.root), [70, 30]);
  assert.deepEqual(parseLayout(serializeLayout(arranged), '/elsewhere/takes.starchoir-preview.json'), arranged);
  assert.throws(() => parseLayout(JSON.stringify({ starchoirPreview: 1, maximized: 'nope', root: { type: 'file', id: 'a' } }), '/a/x.starchoir-preview.json'), /"nope" is not the id of a frame/);
  // Two pictures opened together become a comparison.
  assert.deepEqual(leaves(layoutFromFiles(['/s/a.png', '/s/b.png', '/s/notes.md']).root).map(frame => frame.type), ['compare', 'file']);

  // A remembered arrangement belongs to one conversation and one layout, and gives way once the layout file changes.
  const values = new Map<string, string>(); const store = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  const original: PreviewLayout = { root }; const identity = layoutIdentity(original, '/s/takes.starchoir-preview.json'); const source = layoutSource(original);
  saveArrangement('a', identity, source, { root: arranged.root, maximized: lyrics }, store);
  assert.deepEqual(loadArrangement('a', identity, source, store), { root: arranged.root, maximized: lyrics });
  assert.equal(loadArrangement('b', identity, source, store), undefined);
  assert.equal(loadArrangement('a', identity, layoutSource({ root: arranged.root }), store), undefined);
  assert.notEqual(layoutIdentity(original), layoutIdentity({ root: { type: 'file', id: 'x', path: '/s/other.md' } }));
  assert.equal(layoutIdentity(original), layoutIdentity({ root: applyPreset(root, 'columns-3') }));
  saveArrangement('a', identity, source, undefined, store);
  assert.equal(loadArrangement('a', identity, source, store), undefined);
});

test('moving, splitting, maximizing and resizing frames keeps their DOM nodes, and the arrangement is undone and remembered', async () => {
  const { dom, testing: { render, fireEvent, waitFor, act }, app, restore } = await setup();
  const ui = render(app('/s/takes.starchoir-preview.json'));
  try {
    fireEvent.click(ui.getByText('open it'));
    const players = await waitFor(() => { const found = [...ui.baseElement.querySelectorAll('audio')]; assert.equal(found.length, 2); return found; });
    await waitFor(() => assert.match(ui.baseElement.querySelector('[data-frame=file]')!.textContent!, /Tick tock lyrics/));
    const frame = (type: string) => ui.baseElement.querySelector<HTMLElement>(`.preview-frame[data-frame=${type}]`)!;
    const nodes = [frame('compare'), frame('file'), frame('list')]; const text = frame('file').querySelector('.preview-frame-body')!.firstElementChild;
    const places = () => nodes.map(node => [node.style.left, node.style.top, node.style.width, node.style.height].join(' '));
    const same = () => { assert.deepEqual([frame('compare'), frame('file'), frame('list')], nodes); assert.deepEqual([...ui.baseElement.querySelectorAll('audio')], players); assert.equal(frame('file').querySelector('.preview-frame-body')!.firstElementChild, text); };
    const start = places();
    assert.equal(start[0], '0% 0% 50% 100%');
    const key = (target: Element, init: object) => fireEvent.keyDown(target, init);

    // Alt+Shift+Arrow swaps the focused frame with its neighbor; Alt+Arrow moves the focus.
    fireEvent.pointerDown(nodes[0]); assert.equal(nodes[0].getAttribute('data-active'), 'true');
    key(nodes[0], { key: 'ArrowRight', code: 'ArrowRight', altKey: true, shiftKey: true });
    assert.deepEqual([nodes[0].style.left, nodes[1].style.left, nodes[1].style.height], ['50%', '0%', '100%']); same();
    key(nodes[0], { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true });
    assert.equal(nodes[1].getAttribute('data-active'), 'true'); assert.equal(dom.window.document.activeElement, nodes[1]);

    // A divider resizes from the keyboard and Enter makes its frames equal again.
    const divider = ui.baseElement.querySelector<HTMLElement>('.preview-divider[data-direction=row]')!;
    assert.equal(divider.getAttribute('aria-valuenow'), '50');
    key(divider, { key: 'ArrowRight', shiftKey: true });
    assert.equal(nodes[1].style.width, '60%'); assert.equal(ui.baseElement.querySelector('.preview-divider[data-direction=row]')!.getAttribute('aria-valuenow'), '60'); same();
    key(ui.baseElement.querySelector('.preview-divider[data-direction=row]')!, { key: 'Enter' });
    assert.equal(nodes[1].style.width, '50%');

    // A preset rearranges everything in one click.
    fireEvent.click(ui.getByLabelText('Arrange frames')); fireEvent.click(ui.getByText('3 columns'));
    assert.deepEqual(nodes.map(node => node.style.height), ['100%', '100%', '100%']); same();

    // Maximizing hides the others without unmounting them.
    fireEvent.doubleClick(nodes[1].querySelector('.preview-frame-header')!);
    assert.equal(nodes[1].style.width, '100%'); assert.deepEqual(nodes.map(node => node.hasAttribute('data-hidden')), [true, false, true]); same();
    assert.equal(ui.baseElement.querySelector('.preview-divider'), null);
    fireEvent.click(ui.getByLabelText('Restore frame'));
    assert.deepEqual(nodes.map(node => node.hasAttribute('data-hidden')), [false, false, false]);

    // Splitting adds a frame beside the focused one; closing it and undoing bring the layout back.
    key(nodes[1], { key: '\\', code: 'Backslash', altKey: true });
    assert.equal(ui.baseElement.querySelectorAll('.preview-frame').length, 4); same();
    key(ui.baseElement.querySelector('.preview-frame[data-active]')!, { key: 'w', code: 'KeyW', altKey: true });
    assert.equal(ui.baseElement.querySelectorAll('.preview-frame').length, 3); same();
    const arranged = places();
    fireEvent.click(ui.getByLabelText('Undo layout change')); fireEvent.click(ui.getByLabelText('Undo layout change'));
    assert.deepEqual(places(), arranged); same();

    // A file dragged onto a frame opens there; onto an edge it gets a frame of its own on that side.
    const tiles = ui.baseElement.querySelector<HTMLElement>('.preview-tiles')!;
    const transfer = { types: [FILE_DRAG, 'text/plain'], getData: (type: string) => type === FILE_DRAG ? JSON.stringify({ session: 'a', path: '/abs/notes.txt' }) : '', dropEffect: 'none' };
    const dragEvent = (type: string, target: Element, x: number, y: number) => { const event = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }); Object.defineProperty(event, 'dataTransfer', { value: transfer }); act(() => { target.dispatchEvent(event); }); };
    dragEvent('drop', nodes[1], 0, 0);
    await waitFor(() => assert.match(nodes[1].textContent!, /Session notes/));
    assert.deepEqual([frame('compare'), frame('list')], [nodes[0], nodes[2]]); assert.deepEqual([...ui.baseElement.querySelectorAll('audio')], players);
    tiles.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 600, width: 900, height: 600, x: 0, y: 0, toJSON() {} });
    // The comparison is the middle column now (the list keeps a narrow one); its bottom quarter is a drop zone.
    const middle = nodes[0]; assert.equal(middle.style.left, '39.091%');
    dragEvent('dragover', middle, 450, 560);
    const zone = ui.baseElement.querySelector<HTMLElement>('.preview-drop-zone')!;
    assert.deepEqual([zone.getAttribute('data-zone'), zone.style.top, zone.style.height, zone.style.left], ['bottom', '50%', '50%', '39.091%']);
    dragEvent('drop', middle, 450, 560);
    assert.equal(ui.baseElement.querySelector('.preview-drop-zone'), null);
    assert.equal(ui.baseElement.querySelectorAll('.preview-frame').length, 4);
    assert.equal(middle.style.top, '0%'); assert.notEqual(middle.style.height, '100%'); assert.deepEqual([...ui.baseElement.querySelectorAll('audio')], players);

    // Dragging a frame by its header onto another's center swaps the two.
    assert.deepEqual([nodes[1].style.left, nodes[2].style.left], ['0%', '78.182%']);
    fireEvent.pointerDown(nodes[2].querySelector('.preview-frame-header')!, { button: 0, clientX: 800, clientY: 10, pointerType: 'mouse' });
    const pointer = (type: string, x: number, y: number) => act(() => { dom.window.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y })); });
    pointer('pointermove', 150, 300);
    assert.equal(ui.baseElement.querySelector('.preview-drop-zone')!.getAttribute('data-zone'), 'center');
    assert.ok(ui.baseElement.querySelector('.preview-composite[data-dragging]'));
    pointer('pointerup', 150, 300);
    // The click that ends a drag is swallowed; the next one counts again.
    await new Promise(resolve => dom.window.setTimeout(resolve, 5));
    // The list takes the first column, still narrow; the text the last.
    assert.deepEqual([nodes[2].style.left, nodes[1].style.left], ['0%', '60.909%']); assert.equal(ui.baseElement.querySelector('.preview-composite[data-dragging]'), null);
    assert.deepEqual([...ui.baseElement.querySelectorAll('audio')], players);

    // Closed and opened again, the layout comes back as it was arranged.
    const remembered = [...ui.baseElement.querySelectorAll<HTMLElement>('.preview-frame')].map(node => [node.getAttribute('data-frame'), node.style.left, node.style.top].join(' ')).sort();
    fireEvent.click(ui.getByLabelText('Close preview'));
    await waitFor(() => assert.equal(ui.baseElement.querySelectorAll('.preview-frame').length, 0));
    fireEvent.click(ui.getByText('open it'));
    await waitFor(() => assert.equal(ui.baseElement.querySelectorAll('.preview-frame').length, 4));
    assert.deepEqual([...ui.baseElement.querySelectorAll<HTMLElement>('.preview-frame')].map(node => [node.getAttribute('data-frame'), node.style.left, node.style.top].join(' ')).sort(), remembered);
    fireEvent.click(ui.getByLabelText('Save layout')); fireEvent.click(ui.getByText('Reset to the original layout'));
    assert.equal(ui.baseElement.querySelectorAll('.preview-frame').length, 3);
    assert.equal(ui.baseElement.querySelector<HTMLElement>('.preview-frame[data-frame=compare]')!.style.width, '50%');
  } finally { await restore(ui); }
});

test('two pictures compare side by side, by swiping between them or as an onion skin', async () => {
  const { testing: { render, fireEvent, waitFor }, app, restore } = await setup();
  const ui = render(app('/s/pictures.starchoir-preview.json'));
  try {
    fireEvent.click(ui.getByText('open it'));
    const overlay = await waitFor(() => { const found = ui.baseElement.querySelector('.compare-overlay'); assert.ok(found); return found; });
    assert.equal(overlay.getAttribute('data-mode'), 'swipe');
    const images = () => [...ui.baseElement.querySelectorAll<HTMLImageElement>('.compare-overlay-stage img')];
    assert.deepEqual(images().map(image => [image.alt, new URL(image.src).searchParams.get('path')]), [['Before', '/s/before.png'], ['after.png', '/s/after.png']]);
    fireEvent.change(ui.getByLabelText('Swipe position'), { target: { value: '30' } });
    assert.equal(images()[1].style.clipPath, 'inset(0 0 0 30%)');
    fireEvent.click(ui.getByRole('radio', { name: 'Onion skin' }));
    assert.equal(images()[1].style.opacity, '0.3');
    assert.equal(ui.baseElement.querySelector('[aria-label="Playback"]'), null);
    fireEvent.click(ui.getByRole('radio', { name: 'Side by side' }));
    assert.equal(ui.baseElement.querySelectorAll('.compare-item .image-zoom').length, 2);
  } finally { await restore(ui); }
});

test('a text frame loads a large file in chunks: the source view as it scrolls, Markdown on request', async () => {
  const { dom, testing, app, restore } = await setup(); const { render, fireEvent, waitFor } = testing;
  const big = Array.from({ length: 12000 }, (_, i) => `line ${i}`).join('\n');
  const layout = { starchoirPreview: 1, root: { type: 'row', children: [{ type: 'file', id: 'log', path: 'big.log' }, { type: 'file', id: 'md', path: 'big.md' }] } };
  const served = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const { operation } = JSON.parse(String(init?.body));
    if (operation.path === '/s/big.starchoir-preview.json') { const text = JSON.stringify(layout); return Response.json({ name: 'big.starchoir-preview.json', total: text.length, offset: text.length, complete: true, data: btoa(text), version: 'v1', mime: 'text/plain' }); }
    if (!/^\/s\/big\.(?:log|md)$/.test(operation.path)) return served(url as string, init);
    const start = operation.offset, end = Math.min(big.length, start + 16 * 1024);
    return Response.json({ name: operation.path.slice(3), total: big.length, offset: end, complete: end === big.length, data: btoa(big.slice(start, end)), version: 'v1', mime: 'text/plain' });
  }) as typeof fetch;
  // jsdom has no layout: give frame bodies a viewport so the virtualizer renders rows.
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return (this as HTMLElement).classList.contains('preview-frame-body') ? 600 : 0; } });
  Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return (this as HTMLElement).parentElement?.classList.contains('frame-text') ? 22 : 0; } });
  const ui = render(app('/s/big.starchoir-preview.json'));
  try {
    fireEvent.click(ui.getByText('open it'));
    const lines = await waitFor(() => { const found = ui.baseElement.querySelector<HTMLElement>('[data-frame=file] pre.frame-text'); assert.ok(found?.querySelector('span')); return found!; });
    assert.equal(lines.querySelector('span')!.textContent, 'line 0');
    assert.ok(lines.querySelectorAll('span').length < 200, 'only rows near the viewport are rendered');
    assert.doesNotMatch(lines.textContent!, /line 11999/);
    const body = lines.closest<HTMLElement>('.preview-frame-body')!;
    for (let pass = 0; pass < 8 && !/line 11999/.test(lines.textContent!); pass++) {
      Object.defineProperty(body, 'scrollTop', { configurable: true, value: 12000 * 22 }); fireEvent.scroll(body);
      await new Promise(resolve => dom.window.setTimeout(resolve, 30));
    }
    await waitFor(() => assert.match(lines.textContent!, /line 11999/));
    assert.equal(ui.baseElement.querySelector('[data-frame=file] [role=status]'), null);

    const markdown = ui.baseElement.querySelectorAll<HTMLElement>('[data-frame=file]')[1];
    await waitFor(() => assert.match(testing.within(markdown).getByRole('article', { name: 'Markdown preview' }).textContent!, /line 10\s/));
    assert.doesNotMatch(markdown.textContent!, /line 11999/);
    fireEvent.click(testing.within(markdown).getByRole('button', { name: 'Load the whole file' }));
    await waitFor(() => assert.match(markdown.textContent!, /line 11999(?!\d)/));
    assert.equal(testing.within(markdown).queryByRole('button', { name: 'Load the whole file' }), null);
  } finally { await restore(ui); }
});

test('an N-up layout shows N files from the current one in a near-square grid, and all of them on request', () => {
  const files = Array.from({ length: 20 }, (_, i) => `/s/${i + 1}.png`);
  const paths = (layout: ReturnType<typeof nUpLayout>) => leaves(layout.root).map(frame => 'path' in frame ? frame.path : '');
  assert.deepEqual(paths(nUpLayout(files, 2, '/s/5.png')), ['/s/5.png', '/s/6.png']);
  assert.deepEqual(paths(nUpLayout(files, 4, '/s/20.png')), ['/s/17.png', '/s/18.png', '/s/19.png', '/s/20.png']);
  assert.equal(nUpLayout(files, 'all').root.type, 'column'); assert.equal(paths(nUpLayout(files, 'all')).length, 16);
  const shape = (count: number) => { const root = nUpLayout(files, count).root; return 'children' in root ? root.children.map((cell: Frame) => 'children' in cell ? cell.children.length : 1) : []; };
  assert.deepEqual(shape(4), [2, 2]); assert.deepEqual(shape(5), [3, 2]);
  assert.equal(nUpLayout(['/s/a.png', '/s/dir/'], 9).root.type, 'file');
});

test('files of one name show enough of their path to tell them apart, and unique names stay short', () => {
  const names = distinctNames(['/a/foo/file.mp3', '/a/bar/file.mp3', '/a/bar/blah.mp3', '/a/bar/blah.mp3']);
  assert.deepEqual([...names], [['/a/foo/file.mp3', 'foo/file.mp3'], ['/a/bar/file.mp3', 'bar/file.mp3'], ['/a/bar/blah.mp3', 'blah.mp3']]);
  assert.deepEqual([...distinctNames(['/x/a/b/f.png', '/y/a/b/f.png', '/x/c/f.png']).values()], ['x/a/b/f.png', 'y/a/b/f.png', 'c/f.png']);
  assert.deepEqual([...distinctNames(['/one/dir/', '/two/dir/']).values()], ['one/dir', 'two/dir']);
});
