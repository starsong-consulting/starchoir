export interface InventoryDocument { sessions: { id: string; status: string; lastSeen: number; [key: string]: unknown }[]; serverTime?: number; [key: string]: unknown; }
interface ObjectPatch { set: Record<string, unknown>; removed: string[]; }
interface ListPatch { upsert: Record<string, unknown>[]; removed: string[]; order?: string[]; prepend?: string[]; }
export interface InventoryDelta { base: string; top: Record<string, unknown>; removedTop: string[]; changed: { id: string; set: Record<string, unknown>; removed: string[]; merge?: Record<string, ObjectPatch>; lists?: Record<string, ListPatch> }[]; added: InventoryDocument['sessions']; removed: string[]; lists?: Record<string, ListPatch>; }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function inventoryCompared(key: string, row: InventoryDocument['sessions'][number], compact = false) {
  if (key === 'lastSeen' && row.status === 'online') return Math.floor(row.lastSeen / 60_000);
  if (compact && key === 'subagents' && object(row[key])) { const { receivedAt: _receivedAt, confirmedAt: _confirmedAt, ...meta } = row[key]; return meta; }
  return row[key];
}
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function objectPatch(old: Record<string, unknown>, next: Record<string, unknown>): ObjectPatch {
  return { set: Object.fromEntries(Object.entries(next).filter(([key, value]) => !same(old[key], value))), removed: Object.keys(old).filter(key => !(key in next)) };
}
function listPatch(old: unknown, next: unknown): ListPatch | undefined {
  if (!Array.isArray(old) || !Array.isArray(next) || ![...old, ...next].every(row => object(row) && typeof row.id === 'string')) return;
  const before = new Map(old.map(row => [row.id, row])); const after = new Map(next.map(row => [row.id, row])); if (before.size !== old.length || after.size !== next.length) return;
  const patch: ListPatch = { upsert: next.filter(row => !same(before.get(row.id), row)), removed: old.filter(row => !after.has(row.id)).map(row => row.id) };
  const retained = old.filter(row => after.has(row.id)).map(row => row.id); const order = next.map(row => row.id); const implicit = [...retained, ...patch.upsert.filter(row => !before.has(row.id)).map(row => row.id)];
  if (!same(implicit, order)) { const added = next.filter(row => !before.has(row.id)).map(row => row.id); if (same([...added, ...retained], order)) patch.prepend = added; else patch.order = order; }
  return JSON.stringify(patch).length < JSON.stringify(next).length ? patch : undefined;
}
export function inventoryDelta(base: string, old: InventoryDocument, next: InventoryDocument, compact = false): InventoryDelta {
  const top: Record<string, unknown> = {}; const removedTop: string[] = []; const lists: Record<string, ListPatch> = {};
  for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) {
    if (key === 'sessions' || key === 'serverTime') continue;
    if (!(key in next)) removedTop.push(key); else if (!same(old[key], next[key])) { const patch = compact && key === 'commands' ? listPatch(old[key], next[key]) : undefined; if (patch) lists[key] = patch; else top[key] = next[key]; }
  }
  const before = new Map(old.sessions.map(row => [row.id, row])); const after = new Map(next.sessions.map(row => [row.id, row])); const changed: InventoryDelta['changed'] = []; const added: InventoryDelta['added'] = [];
  for (const row of next.sessions) { const prior = before.get(row.id); if (!prior) { added.push(row); continue; } const set: Record<string, unknown> = {}; const removed: string[] = []; const merge: Record<string, ObjectPatch> = {}; const rowLists: Record<string, ListPatch> = {};
    for (const key of new Set([...Object.keys(prior), ...Object.keys(row)])) {
      if (key === 'id') continue;
      if (!(key in row)) removed.push(key); else if (!same(inventoryCompared(key, prior, compact), inventoryCompared(key, row, compact))) {
        const patch = compact && key === 'activity' ? listPatch(prior[key], row[key]) : undefined;
        if (patch) rowLists[key] = patch;
        else if (compact && ['summary', 'content', 'subagents'].includes(key) && object(prior[key]) && object(row[key])) {
          const nested = objectPatch(prior[key], row[key]);
          if (key === 'subagents') { delete nested.set.receivedAt; delete nested.set.confirmedAt; }
          if (JSON.stringify(nested).length < JSON.stringify(row[key]).length) merge[key] = nested; else set[key] = row[key];
        } else set[key] = row[key];
      }
    }
    if (removed.length || Object.keys(set).length || Object.keys(merge).length || Object.keys(rowLists).length) changed.push({ id: row.id, set, removed, ...(Object.keys(merge).length ? { merge } : {}), ...(Object.keys(rowLists).length ? { lists: rowLists } : {}) });
  }
  return { base, top, removedTop, changed, added, removed: old.sessions.filter(row => !after.has(row.id)).map(row => row.id), ...(Object.keys(lists).length ? { lists } : {}) };
}
function applyList(old: unknown, patch: ListPatch) {
  if (!Array.isArray(old) || !Array.isArray(patch.upsert) || !Array.isArray(patch.removed)) throw new Error('Invalid inventory list');
  const removed = new Set(patch.removed); const rows = new Map(old.filter(row => !removed.has(row.id)).map(row => [row.id, row]));
  for (const row of patch.upsert) { if (typeof row.id !== 'string') throw new Error('Invalid inventory list'); rows.set(row.id, row); }
  const order = patch.order ?? (patch.prepend ? [...patch.prepend, ...[...rows.keys()].filter(id => !patch.prepend!.includes(id))] : undefined);
  if (!order) return [...rows.values()];
  if (order.length !== rows.size || new Set(order).size !== rows.size || order.some(id => !rows.has(id))) throw new Error('Invalid inventory list order');
  return order.map(id => rows.get(id)!);
}
export function applyInventoryDelta<T extends InventoryDocument>(old: T, delta: InventoryDelta, expected: string, serverTime?: number): T {
  if (delta.base !== expected || !delta.top || !Array.isArray(delta.removedTop) || !Array.isArray(delta.changed) || !Array.isArray(delta.added) || !Array.isArray(delta.removed)) throw new Error('Invalid inventory delta');
  const next = { ...old, ...delta.top } as T; for (const key of delta.removedTop) delete next[key];
  for (const [key, patch] of Object.entries(delta.lists ?? {})) { if (key !== 'commands') throw new Error('Invalid inventory list'); Object.assign(next, { [key]: applyList(next[key], patch) }); }
  if (serverTime !== undefined) next.serverTime = serverTime;
  if (!delta.changed.length && !delta.added.length && !delta.removed.length) { next.sessions = old.sessions; return next; }
  const removed = new Set(delta.removed); const rows = new Map(old.sessions.filter(row => !removed.has(row.id)).map(row => [row.id, row]));
  for (const change of delta.changed) {
    const previous = rows.get(change.id); if (!previous || !change.set || !Array.isArray(change.removed)) throw new Error('Invalid inventory delta'); const row = { ...previous, ...change.set }; for (const key of change.removed) delete row[key];
    for (const [key, patch] of Object.entries(change.merge ?? {})) {
      if (!['summary', 'content', 'subagents'].includes(key) || !object(row[key]) || !object(patch.set) || !Array.isArray(patch.removed)) throw new Error('Invalid inventory merge');
      const merged = { ...row[key], ...patch.set }; for (const key of patch.removed) delete merged[key]; row[key] = merged;
    }
    for (const [key, patch] of Object.entries(change.lists ?? {})) { if (key !== 'activity') throw new Error('Invalid inventory list'); row[key] = applyList(row[key], patch); }
    rows.set(change.id, row);
  }
  for (const row of delta.added) { if (!row?.id || rows.has(row.id)) throw new Error('Invalid inventory delta'); rows.set(row.id, row); }
  next.sessions = [...rows.values()]; return next;
}
