import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from 'react';

export function useSelectedSearch(query: string, setQuery: Dispatch<SetStateAction<string>>, active: boolean) {
  const timer = useRef<number | undefined>(undefined); const revision = useRef(0);
  const cancel = useCallback(() => { revision.current++; window.clearTimeout(timer.current); timer.current = undefined; }, []);
  useEffect(() => cancel, [query, active, cancel]);
  const edit = useCallback((value: string) => { cancel(); setQuery(value); }, [cancel, setQuery]);
  const select = useCallback(() => {
    cancel(); if (!active || !query.trim()) return;
    const current = revision.current;
    timer.current = window.setTimeout(() => { if (revision.current === current) { timer.current = undefined; setQuery(''); } }, 10_000);
  }, [active, query, cancel, setQuery]);
  return { edit, select };
}
