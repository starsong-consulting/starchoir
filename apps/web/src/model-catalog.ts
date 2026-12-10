import React from 'react';

export type CatalogRequest = (path: string, body?: unknown, signal?: AbortSignal) => Promise<any>;
export interface ModelCatalog { session: string; models: string[]; complete: boolean; available: boolean; omitted: number }

/**
 * The full model catalog of a session, polled while active. Session summaries carry a shortened list;
 * the catalog has every model the harness reported.
 */
export function useModelCatalog(session: string | undefined, active: boolean, request: CatalogRequest) {
  const [catalog, setCatalog] = React.useState<ModelCatalog>();
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    if (!active || !session) return;
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let delay = 30_000;
      try {
        const result = await request(`models?session=${encodeURIComponent(session)}`, undefined, controller.signal);
        if (!controller.signal.aborted) { setCatalog({ session, models: result.models ?? [], complete: !!result.complete, available: !!result.available, omitted: result.omitted ?? 0 }); setError(''); }
        if (result.available && !result.complete) delay = 500;
      } catch { if (!controller.signal.aborted) setError('Full model list unavailable. Check the session connection.'); }
      finally { if (!controller.signal.aborted) timer = setTimeout(poll, delay); }
    };
    void poll(); return () => { controller.abort(); clearTimeout(timer); };
  }, [session, active, request]);
  return { catalog: catalog?.session === session ? catalog : undefined, error };
}
