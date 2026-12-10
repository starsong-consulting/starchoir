// Media queries answered from one MediaQueryList each; matchMedia per call was measurable in long lists.
const queries = new Map<string, MediaQueryList | null>();
export function mediaMatches(query: string) {
  if (typeof window === 'undefined') return false;
  let list = queries.get(query);
  if (list === undefined) { try { list = window.matchMedia?.(query) ?? null; } catch { list = null; } queries.set(query, list); }
  return list?.matches ?? false;
}
export const finePointer = () => mediaMatches('(pointer:fine)');
