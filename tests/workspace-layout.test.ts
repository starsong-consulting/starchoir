import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlacement, arrangeViews, equalizeSplits, placeView, placeViewEvenly, projectWorkspace, removeView, resizeSplit, tile, tileFor, tiles } from '../apps/web/src/workspace-layout.ts';

const viewport = { x: 0, y: 0, width: 1200, height: 600 };

test('short layout keys survive a browser restart and fork when an independent tab edits the layout', async () => {
  const { JSDOM } = await import('jsdom');
  const { readTabWorkspace, writeTabWorkspace } = await import('../apps/web/src/workspace-memory.ts');
  const original = globalThis.window;
  const first = new JSDOM('', { url: 'https://coordinator.example/s/root' });
  Object.assign(globalThis, { window: first.window });
  const value = { route: '/s/root', layout: placeView(tile('main'), 'thread', 'main', 'right'), focus: 'thread', previews: [] };
  try {
    writeTabWorkspace(value);
    const url = first.window.location.href;
    assert.match(first.window.location.hash, /^#layout=[\w-]{12}$/);
    const other = new JSDOM('', { url });
    try {
      Object.assign(globalThis, { window: other.window });
      assert.equal(readTabWorkspace(), undefined);
      Object.defineProperty(other.window, 'localStorage', { value: first.window.localStorage });
      const restored = readTabWorkspace()!;
      assert.equal(restored.focus, 'thread');
      writeTabWorkspace(restored);
      assert.equal(other.window.location.href, url);
      writeTabWorkspace({ ...restored, focus: 'main' });
      assert.notEqual(other.window.location.href, url);
      Object.assign(globalThis, { window: first.window });
      first.window.sessionStorage.clear();
      assert.equal(readTabWorkspace()?.focus, 'thread');
      writeTabWorkspace(undefined);
      assert.equal(first.window.localStorage.length, 0);
    } finally { other.window.close(); }
  } finally { Object.assign(globalThis, { window: original }); first.window.close(); }
});

test('a workspace can mix side-by-side panes, stacked panes and tabs', () => {
  const side = placeView(tile('main'), 'thread', 'main', 'right');
  const stacked = placeView(side, 'preview', 'thread', 'below');
  const tabbed = placeView(stacked, 'other-session', 'main', 'tab');
  const { groups, dividers } = projectWorkspace(tabbed, viewport, 'preview');
  assert.deepEqual(groups.map(({ tile, bounds }) => [tile.views, tile.active, bounds]), [
    [['main', 'other-session'], 'other-session', { x: 0, y: 0, width: 600, height: 600 }],
    [['thread'], 'thread', { x: 600, y: 0, width: 600, height: 300 }],
    [['preview'], 'preview', { x: 600, y: 300, width: 600, height: 300 }],
  ]);
  const resized = resizeSplit(tabbed, dividers[1].split.id, .6);
  assert.equal(projectWorkspace(resized, viewport, 'preview').groups[1].bounds.height, 360);
});

test('moving tabs keeps a single copy and closing the last tab collapses its split', () => {
  const from = placeView(placeView(tile('main'), 'thread', 'main', 'right'), 'preview', 'thread', 'tab');
  const moved = placeView(from, 'thread', 'main', 'tab');
  const split = placeView(moved, 'thread', 'thread', 'below');
  const again = placeView(split, 'preview', 'thread', 'tab');
  assert.deepEqual(tiles(again).map(tile => tile.views), [['main'], ['thread', 'preview']]);
  assert.notEqual(tileFor(again, 'main')?.id, tileFor(again, 'thread')?.id);
  const closed = removeView(removeView(again, 'preview')!, 'thread')!;
  assert.deepEqual(closed, tile('main'));
});

test('a narrow viewport shows tabs without destroying the splits', () => {
  const layout = placeView(placeView(tile('main'), 'thread', 'main', 'right'), 'preview', 'thread', 'right');
  const narrow = projectWorkspace(layout, { ...viewport, width: 390 }, 'thread', true);
  assert.deepEqual(narrow.groups.map(({ tile }) => [tile.views, tile.active]), [[['main', 'thread', 'preview'], 'thread']]);
  assert.equal(narrow.dividers.length, 0);
  const wide = projectWorkspace(layout, viewport, 'thread');
  assert.deepEqual(wide.groups.map(({ tile }) => tile.active), ['main', 'thread', 'preview']);
});

test('an even placement spreads panes across the workspace; a pane split subdivides only that pane', () => {
  const wide = { x: 0, y: 0, width: 1500, height: 600 };
  const two = placeView(tile('main'), 'b', 'main', 'right');
  const resized = resizeSplit(two, two.id, .7);
  const three = placeViewEvenly(resized, 'c', 'right');
  assert.deepEqual(projectWorkspace(three, wide, 'main').groups.map(group => [group.tile.active, Math.round(group.bounds.width)]), [['main', 500], ['b', 500], ['c', 500]]);
  const stacked = applyPlacement(three, 'd', { beside: 'b', where: 'below', even: true });
  assert.deepEqual(projectWorkspace(stacked, { ...wide, height: 800 }, 'main').groups.map(group => [group.tile.active, group.bounds.y, group.bounds.height]), [['main', 0, 400], ['b', 0, 400], ['c', 0, 400], ['d', 400, 400]]);
  const sub = applyPlacement(three, 'e', { beside: 'c', where: 'right' });
  assert.deepEqual(projectWorkspace(sub, { ...wide, width: 2000 }, 'main').groups.map(group => [group.tile.active, Math.round(group.bounds.width)]), [['main', 667], ['b', 667], ['c', 333], ['e', 333]]);
});

test('equalizing three existing columns keeps a stacked column and active tabs intact', () => {
  const two = placeView(tile('main'), 'b', 'main', 'right');
  const three = placeView(two, 'c', 'b', 'right');
  const stack = placeView(placeView(three, 'bottom', 'main', 'below'), 'file', 'bottom', 'tab');
  const before = projectWorkspace(stack, viewport, 'file');
  const vertical = before.dividers.find(divider => divider.split.axis === 'vertical')!;
  const uneven = resizeSplit(stack, vertical.split.id, .6);
  const balanced = equalizeSplits(uneven, 'horizontal');
  const after = projectWorkspace(balanced, viewport, 'file');
  assert.deepEqual(after.groups.map(({ tile, bounds }) => [tile.views, tile.active, bounds.x, bounds.y, bounds.width, bounds.height]), [
    [['main'], 'main', 0, 0, 400, 360], [['bottom', 'file'], 'file', 0, 360, 400, 240],
    [['b'], 'b', 400, 0, 400, 600], [['c'], 'c', 800, 0, 400, 600],
  ]);
  const rows = projectWorkspace(equalizeSplits(balanced, 'vertical'), viewport, 'file');
  assert.equal(rows.groups[0].bounds.height, 300);
  assert.equal(rows.groups[0].bounds.width, 400);
});

test('quick layouts give open views equal columns, rows, a grid, or a parent beside its stacked threads', () => {
  const wide = { x: 0, y: 0, width: 1800, height: 1200 };
  const shape = (layout: ReturnType<typeof arrangeViews>) => projectWorkspace(layout, wide, 'main').groups.map(group => [group.tile.views.join('+'), Math.round(group.bounds.x), Math.round(group.bounds.y), Math.round(group.bounds.width), Math.round(group.bounds.height)]);
  assert.deepEqual(shape(arrangeViews(['main', 'a', 'b'], ['f1', 'f2'], 'columns')), [['main', 0, 0, 450, 1200], ['a', 450, 0, 450, 1200], ['b', 900, 0, 450, 1200], ['f1+f2', 1350, 0, 450, 1200]]);
  assert.deepEqual(shape(arrangeViews(['main', 'a', 'b'], [], 'rows')).map(row => row[4]), [400, 400, 400]);
  assert.deepEqual(shape(arrangeViews(['main', 'a', 'b', 'c'], [], 'grid')), [['main', 0, 0, 900, 600], ['a', 900, 0, 900, 600], ['b', 0, 600, 900, 600], ['c', 900, 600, 900, 600]]);
  assert.deepEqual(shape(arrangeViews(['main', 'other', 't1', 't2'], [], 'family-right', { parent: 'main', threads: ['t1', 't2'] })), [['main+other', 0, 0, 900, 1200], ['t1', 900, 0, 900, 600], ['t2', 900, 600, 900, 600]]);
  assert.deepEqual(arrangeViews(['main', 'a'], ['f'], 'tabs'), { type: 'tabs', id: 'tabs:main', views: ['main', 'a', 'f'], active: 'main' });
});
