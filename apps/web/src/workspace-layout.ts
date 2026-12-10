export type Axis = 'horizontal' | 'vertical';
export type Placement = 'tab' | 'left' | 'right' | 'above' | 'below';
export type Tile = { type: 'tabs'; id: string; views: string[]; active: string };
export type Split = { type: 'split'; id: string; axis: Axis; ratio: number; first: WorkspaceLayout; second: WorkspaceLayout };
export type WorkspaceLayout = Tile | Split;
export type Bounds = { x: number; y: number; width: number; height: number };
export const tile = (view: string): Tile => ({ type: 'tabs', id: `tabs:${view}`, views: [view], active: view });
export function tiles(root: WorkspaceLayout): Tile[] {
  return root.type === 'tabs' ? [root] : [...tiles(root.first), ...tiles(root.second)];
}
function ids(root: WorkspaceLayout): string[] { return root.type === 'tabs' ? [root.id] : [root.id, ...ids(root.first), ...ids(root.second)]; }
export function tileFor(root: WorkspaceLayout, view: string) { return tiles(root).find(item => item.views.includes(view)); }
export function activeView(root: WorkspaceLayout): string { return root.type === 'tabs' ? root.active : activeView(root.first); }
function changeTile(root: WorkspaceLayout, id: string, change: (item: Tile) => WorkspaceLayout): WorkspaceLayout {
  if (root.type === 'tabs') return root.id === id ? change(root) : root;
  const first = changeTile(root.first, id, change), second = changeTile(root.second, id, change);
  return first === root.first && second === root.second ? root : { ...root, first, second };
}
export function activateView(root: WorkspaceLayout, view: string): WorkspaceLayout {
  const target = tileFor(root, view);
  return !target || target.active === view ? root : changeTile(root, target.id, current => ({ ...current, active: view }));
}
export function removeView(root: WorkspaceLayout, view: string): WorkspaceLayout | undefined {
  if (root.type === 'tabs') {
    const index = root.views.indexOf(view);
    if (index < 0) return root;
    const views = root.views.filter(item => item !== view);
    return views.length ? { ...root, views, active: root.active === view ? views[Math.min(index, views.length - 1)] : root.active } : undefined;
  }
  const first = removeView(root.first, view), second = removeView(root.second, view);
  if (!first || !second) return first ?? second;
  return first === root.first && second === root.second ? root : { ...root, first, second };
}
export function placeView(root: WorkspaceLayout, view: string, beside: string, where: Placement): WorkspaceLayout {
  const target = tileFor(root, beside);
  if (!target || beside === view && where === 'tab') return root;
  if (target.views.includes(view)) {
    if (where === 'tab') return activateView(root, view);
    if (target.views.length === 1) return root;
  }
  const without = removeView(root, view);
  if (!without) return root;
  return changeTile(without, target.id, current => {
    if (where === 'tab') return { ...current, views: [...current.views, view], active: view };
    const axis = where === 'left' || where === 'right' ? 'horizontal' : 'vertical';
    const added = tile(view), reverse = where === 'left' || where === 'above';
    const used = new Set(ids(without));
    const base = added.id;
    for (let suffix = 2; used.has(added.id) || used.has(`split:${added.id}`); suffix++) added.id = `${base}:${suffix}`;
    return { type: 'split', id: `split:${added.id}`, axis, ratio: .5, first: reverse ? added : current, second: reverse ? current : added };
  });
}
/** Puts `view` before or after `target` in the target's tab group, taking it out of its own group first when that is another one. */
export function placeTab(root: WorkspaceLayout, view: string, target: string, after: boolean): WorkspaceLayout {
  if (view === target || !tileFor(root, target)) return root;
  const base = tileFor(root, target)!.views.includes(view) ? root : removeView(root, view);
  const into = base && tileFor(base, target); if (!base || !into) return root;
  return changeTile(base, into.id, current => {
    const rest = current.views.filter(id => id !== view), at = rest.indexOf(target) + (after ? 1 : 0);
    return { ...current, views: [...rest.slice(0, at), view, ...rest.slice(at)], active: view };
  });
}
/** Segments a split chain along one axis divides into: nested splits on the same axis count their own segments. */
function segments(node: WorkspaceLayout, axis: Axis): number {
  return node.type === 'split' && node.axis === axis ? segments(node.first, axis) + segments(node.second, axis) : 1;
}
function balance(node: WorkspaceLayout, axis: Axis, nested = false): WorkspaceLayout {
  if (node.type !== 'split' || (!nested && node.axis !== axis)) return node;
  const first = balance(node.first, axis, nested), second = balance(node.second, axis, nested);
  const before = segments(first, axis);
  const ratio = node.axis === axis ? before / (before + segments(second, axis)) : node.ratio;
  return ratio === node.ratio && first === node.first && second === node.second ? node : { ...node, ratio, first, second };
}
/** Balance each run of same-axis splits without opening tab groups or changing the other axis. */
export const equalizeSplits = (root: WorkspaceLayout, axis: Axis) => balance(root, axis, true);
/** Adds `view` along the whole workspace's edge, then evens out the panes on that axis: two columns plus one make three thirds. */
export function placeViewEvenly(root: WorkspaceLayout, view: string, where: Exclude<Placement, 'tab'>): WorkspaceLayout {
  const without = removeView(root, view);
  if (!without) return root;
  const axis: Axis = where === 'left' || where === 'right' ? 'horizontal' : 'vertical';
  const added = tile(view), used = new Set(ids(without)), base = added.id, reverse = where === 'left' || where === 'above';
  for (let suffix = 2; used.has(added.id) || used.has(`split:${added.id}`); suffix++) added.id = `${base}:${suffix}`;
  return balance({ type: 'split', id: `split:${added.id}`, axis, ratio: .5, first: reverse ? added : without, second: reverse ? without : added }, axis);
}
export type PlacementRequest = { beside: string; where: Placement; even?: boolean };
/** An even placement spreads panes across the workspace; any other placement subdivides the pane it names. */
export function applyPlacement(root: WorkspaceLayout, view: string, { beside, where, even }: PlacementRequest): WorkspaceLayout {
  return even && where !== 'tab' ? placeViewEvenly(root, view, where) : placeView(root, view, beside, where);
}
export function replaceViewInSlot(root: WorkspaceLayout, from: string, to: string): WorkspaceLayout {
  const source = tileFor(root, from), target = tileFor(root, to);
  if (!source || source === target) return root;
  const rename = (old: string, next: string) => (group: Tile): Tile => ({
    ...group, views: group.views.map(view => view === old ? next : view), active: group.active === old ? next : group.active,
  });
  const placed = changeTile(root, source.id, rename(from, to));
  return target ? changeTile(placed, target.id, rename(to, from)) : placed;
}
export function resizeSplit(root: WorkspaceLayout, id: string, ratio: number): WorkspaceLayout {
  if (root.type === 'tabs') return root;
  if (root.id === id) return { ...root, ratio: Math.max(.05, Math.min(.95, ratio)) };
  return { ...root, first: resizeSplit(root.first, id, ratio), second: resizeSplit(root.second, id, ratio) };
}
export type VisibleTile = { tile: Tile; bounds: Bounds };
export type Divider = { split: Split; bounds: Bounds; ratio: number };
export const PANE_MIN_WIDTH = 300;
const PANE_MIN_HEIGHT = 190;
function paneMinimum(node: WorkspaceLayout, axis: Axis): number {
  if (node.type === 'tabs') return axis === 'horizontal' ? PANE_MIN_WIDTH : PANE_MIN_HEIGHT;
  const first = paneMinimum(node.first, axis), second = paneMinimum(node.second, axis);
  return node.axis === axis ? first + second : Math.max(first, second);
}
/** Use tabs for any subtree that cannot fit. The authored tree is left intact for the next resize. */
export function projectWorkspace(root: WorkspaceLayout, bounds: Bounds, preferred: string, narrow = false) {
  const groups: VisibleTile[] = [], dividers: Divider[] = [];
  function visit(node: WorkspaceLayout, box: Bounds) {
    if (node.type === 'tabs') { groups.push({ tile: node, bounds: box }); return; }
    const horizontal = node.axis === 'horizontal', extent = horizontal ? box.width : box.height, min = horizontal ? PANE_MIN_WIDTH : PANE_MIN_HEIGHT;
    if (narrow || extent < 2 * min) {
      const views = tiles(node).flatMap(item => item.views);
      groups.push({ tile: { type: 'tabs', id: node.id, views, active: views.includes(preferred) ? preferred : activeView(node) }, bounds: box });
      return;
    }
    const firstMin = paneMinimum(node.first, node.axis), secondMin = paneMinimum(node.second, node.axis);
    const fits = firstMin + secondMin <= extent;
    const ratio = Math.max((fits ? firstMin : min) / extent, Math.min(1 - (fits ? secondMin : min) / extent, node.ratio)), cut = extent * ratio;
    dividers.push({ split: node, bounds: box, ratio });
    if (horizontal) {
      visit(node.first, { ...box, width: cut }); visit(node.second, { ...box, x: box.x + cut, width: box.width - cut });
    } else {
      visit(node.first, { ...box, height: cut }); visit(node.second, { ...box, y: box.y + cut, height: box.height - cut });
    }
  }
  visit(root, bounds);
  return { groups, dividers };
}

export type Arrangement = 'columns' | 'rows' | 'grid' | 'tabs' | 'family-right' | 'family-below';
/** A quick layout for the open views. File previews stay together in one tab group; `family` puts the parent beside its threads. */
export function arrangeViews(views: string[], files: string[], mode: Arrangement, family?: { parent: string; threads: string[] }): WorkspaceLayout {
  let count = 0;
  const even = (nodes: WorkspaceLayout[], axis: Axis): WorkspaceLayout => {
    if (nodes.length === 1) return nodes[0];
    const half = Math.ceil(nodes.length / 2);
    return { type: 'split', id: `split:arranged:${++count}`, axis, ratio: half / nodes.length, first: even(nodes.slice(0, half), axis), second: even(nodes.slice(half), axis) };
  };
  const group = (ids: string[]): Tile => ({ type: 'tabs', id: `tabs:${ids[0]}`, views: ids, active: ids[0] });
  const all = [...views, ...files];
  if (!all.length) return tile('main');
  if (mode === 'tabs') return group(all);
  if (mode === 'family-right' || mode === 'family-below') {
    const threads = family ? family.threads.filter(id => id !== family.parent && views.includes(id)) : [];
    const parent = family && views.includes(family.parent) ? family.parent : views[0] ?? all[0];
    // Panes outside the family wait as tabs behind the parent.
    const lead = group([parent, ...all.filter(id => id !== parent && !threads.includes(id))]);
    if (!threads.length) return lead;
    const [outer, inner]: Axis[] = mode === 'family-right' ? ['horizontal', 'vertical'] : ['vertical', 'horizontal'];
    return { type: 'split', id: `split:arranged:${++count}`, axis: outer, ratio: .5, first: lead, second: even(threads.map(tile), inner) };
  }
  const cells: WorkspaceLayout[] = [...views.map(tile), ...(files.length ? [group(files)] : [])];
  if (mode === 'columns') return even(cells, 'horizontal');
  if (mode === 'rows') return even(cells, 'vertical');
  const columns = Math.ceil(Math.sqrt(cells.length)), rows: WorkspaceLayout[] = [];
  for (let at = 0; at < cells.length; at += columns) rows.push(even(cells.slice(at, at + columns), 'horizontal'));
  return even(rows, 'vertical');
}
