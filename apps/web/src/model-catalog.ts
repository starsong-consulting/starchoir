import React from 'react';
import { nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';
import { sessionIdentity } from './session-link.ts';

export type CatalogRequest = (path: string, body?: unknown, signal?: AbortSignal) => Promise<any>;
export interface ModelCatalog { session: string; models: string[]; complete: boolean; available: boolean; omitted: number }

const remembered = new Map<string, ModelCatalog>();
/** Catalogs are remembered per machine and harness, so another session of the same kind opens with a full list at once. */
const storageKey = (session: string) => { const id = sessionIdentity(session); return id && `starchoir.models/${id.machine}/${nativeIdentity(id.localId)?.harness ?? 'pi'}`; };
export function cachedModels(machine: string, harness: string) {
  return cachedCatalog(`starchoir.models/${machine}/${harness}`, '')?.models;
}
function remembering(session: string | undefined): ModelCatalog | undefined {
  const key = session && storageKey(session); if (!session || !key) return undefined;
  return cachedCatalog(key, session);
}
function cachedCatalog(key: string, session: string): ModelCatalog | undefined {
  const known = remembered.get(key); if (known) return { ...known, session };
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? 'null') as { models?: string[]; omitted?: number } | null;
    return stored?.models?.length ? { session, models: stored.models, complete: true, available: true, omitted: stored.omitted ?? 0 } : undefined;
  } catch { return undefined; }
}
function remember(catalog: ModelCatalog) {
  const key = storageKey(catalog.session); if (!key) return;
  remembered.set(key, catalog);
  try { localStorage.setItem(key, JSON.stringify({ models: catalog.models, omitted: catalog.omitted })); } catch { /* storage full or unavailable: the in-memory copy still serves this tab */ }
}
/**
 * The full model catalog of a session, polled while active. Session summaries carry a shortened list;
 * the catalog has every model the harness reported.
 */
export function useModelCatalog(session: string | undefined, active: boolean, request: CatalogRequest) {
  const [catalog, setCatalog] = React.useState<ModelCatalog | undefined>(() => remembering(session));
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    if (!active || !session) return;
    setCatalog(previous => previous?.session === session ? previous : remembering(session));
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let delay = 30_000;
      try {
        const result = await request(`models?session=${encodeURIComponent(session)}`, undefined, controller.signal);
        if (!controller.signal.aborted) {
          const fresh = { session, models: result.models ?? [], complete: !!result.complete, available: !!result.available, omitted: result.omitted ?? 0 };
          if (fresh.available && fresh.complete) remember(fresh);
          // While the session refreshes its catalog, the remembered full list stays on screen instead of a loading note.
          setCatalog(previous => fresh.available && !fresh.complete && previous?.session === session && previous.available && previous.complete ? previous : fresh);
          setError('');
        }
        if (result.available && !result.complete) delay = 500;
      } catch { if (!controller.signal.aborted) setError('Full model list unavailable. Check the session connection.'); }
      finally { if (!controller.signal.aborted) timer = setTimeout(poll, delay); }
    };
    void poll(); return () => { controller.abort(); clearTimeout(timer); };
  }, [session, active, request]);
  return { catalog: catalog?.session === session ? catalog : undefined, error };
}
