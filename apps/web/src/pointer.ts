// Media queries answered from one MediaQueryList each; matchMedia per call was measurable in long lists.
const windows = new WeakMap<Window, Map<string, MediaQueryList | null>>();
export function mediaMatches(query: string) {
  if (typeof window === 'undefined') return false;
  let queries = windows.get(window);
  if (!queries) windows.set(window, queries = new Map());
  let list = queries.get(query);
  if (list === undefined) { try { list = window.matchMedia?.(query) ?? null; } catch { list = null; } queries.set(query, list); }
  return list?.matches ?? false;
}
export const finePointer = () => mediaMatches('(pointer:fine)');
