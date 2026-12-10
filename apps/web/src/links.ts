import React from 'react';
import { requestFailure } from './network.ts';
import type { Link, LinkMutation, LinksOverview } from '../../../packages/protocol/src/links.ts';

async function request<T>(body?: unknown): Promise<T> {
  const response = await fetch('/api/links', { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', signal: AbortSignal.timeout(20_000) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(requestFailure(response.status, result)), { status: response.status });
  return result as T;
}

export interface LinksState { links: Link[]; loaded: boolean; error: string }
let state: LinksState = { links: [], loaded: false, error: '' };
let pending: Promise<void> | undefined;
const listeners = new Set<() => void>();
function set(next: Partial<LinksState>) { state = { ...state, ...next }; for (const listener of listeners) listener(); }
function accept(overview: LinksOverview) {
  set({ links: [...(overview.links ?? [])].sort((a, b) => a.position - b.position), loaded: true, error: '' });
}

/** Loads the links again. Concurrent calls share one request. */
export function refreshLinks() {
  pending ??= request<LinksOverview>().then(accept, reason => set({ error: reason instanceof Error ? reason.message : 'Links could not be loaded.' })).finally(() => { pending = undefined; });
  return pending;
}
/** Rejects with the server's message. */
export async function mutateLinks(mutation: LinkMutation) { accept(await request<LinksOverview>(mutation)); }

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => state;
export function useLinks() {
  const current = React.useSyncExternalStore(subscribe, snapshot, snapshot);
  React.useEffect(() => { if (!state.loaded && !state.error) void refreshLinks(); }, []);
  return { ...current, refresh: refreshLinks, mutate: mutateLinks };
}

/** Host and path without the scheme, for the second line of a link row. */
export function linkAddress(href: string) {
  let url: URL; try { url = new URL(href); } catch { return href; }
  let path = url.pathname; try { path = decodeURIComponent(path); } catch { /* keep encoded */ }
  return `${url.host.replace(/^www\./, '')}${path.replace(/\/$/, '')}${url.search}${url.hash}`;
}

export interface JumpLink { id: string; name: string; address: string }
/** Links whose name or address contains the query. An empty query matches none. */
export function jumpLinks<T extends Omit<JumpLink, 'id'>>(links: T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return links.filter(link => link.name.toLowerCase().includes(needle) || link.address.toLowerCase().includes(needle));
}
