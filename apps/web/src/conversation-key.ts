// Inventory rows are reused between polls, so their key is computed once per row object instead of on every render.
const keys = new WeakMap<object, string>();
export function conversationKey(row: { machine: string; localId: string }) {
  let key = keys.get(row);
  if (key === undefined) { key = JSON.stringify([row.machine, row.localId]); keys.set(row, key); }
  return key;
}
