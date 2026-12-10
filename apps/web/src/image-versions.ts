import React from 'react';
import { fileResult, MAX_VERSION_PATHS } from '../../../packages/protocol/src/files.ts';

// Image URLs carry the file's version token, so the browser can cache them as immutable
// and a changed file gets a new URL. Tokens come from folder listings or from one batched
// lookup per session for links in messages. Each mount and each return to the window
// checks again; an unchanged token keeps the decoded thumbnail without any image request.
// A token of null means the host can't report versions: use the revalidating URL.
type Listener = (token: string | null) => void;
const known = new Map<string, string | null>();
const mounted = new Map<string, { session: string; path: string; listeners: Set<Listener> }>();
const queued = new Map<string, Set<string>>();
const running = new Set<string>();
const unsupported = new Set<string>();
const KNOWN = 2000;
const keyOf = (session: string, path: string) => `${session}\0${path}`;

export function imageUrl(session: string, path: string, token: string | null) {
  return `/api/folder-image?${new URLSearchParams({ session, path, ...(token ? { v: token } : {}) })}`;
}
function remember(key: string, token: string | null) {
  known.delete(key); known.set(key, token);
  if (known.size > KNOWN) known.delete(known.keys().next().value!);
}
function publish(session: string, path: string, token: string | null) {
  const key = keyOf(session, path); remember(key, token);
  mounted.get(key)?.listeners.forEach(listener => listener(token));
}
function enqueue(session: string, path: string) {
  if (unsupported.has(session)) { publish(session, path, null); return; }
  let paths = queued.get(session); if (!paths) queued.set(session, paths = new Set()); paths.add(path);
  if (!running.has(session)) { running.add(session); queueMicrotask(() => void drain(session)); }
}
// One request at a time per session, in mount order, so a host without support
// costs a single failed lookup.
async function drain(session: string) {
  try {
    for (let paths = queued.get(session); paths?.size; paths = queued.get(session)) {
      const batch = [...paths].slice(0, MAX_VERSION_PATHS); batch.forEach(path => paths.delete(path));
      if (unsupported.has(session)) { batch.forEach(path => publish(session, path, null)); continue; }
      let versions: (string | null)[] | undefined;
      try {
        const response = await fetch('/api/files', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session, operation: { kind: 'versions', paths: batch } }), signal: AbortSignal.timeout(20_000) });
        const parsed = response.ok ? fileResult.safeParse(await response.json()) : undefined;
        if (parsed?.success && parsed.data.versions?.length === batch.length) versions = parsed.data.versions;
        else unsupported.add(session);
      } catch { unsupported.add(session); }
      batch.forEach((path, index) => publish(session, path, versions?.[index] ?? null));
    }
  } finally { queued.delete(session); running.delete(session); }
}
function recheck() {
  unsupported.clear();
  for (const { session, path } of mounted.values()) enqueue(session, path);
}

/** The current version token for an image: undefined while unknown, null without support. */
export function useFileVersion(session: string | undefined, path: string, listed?: string) {
  const key = session ? keyOf(session, path) : '';
  const [state, setState] = React.useState<{ key: string; listed?: string; token: string | null | undefined }>();
  React.useEffect(() => {
    if (!session) return;
    let entry = mounted.get(key);
    if (!entry) { entry = { session, path, listeners: new Set() }; mounted.set(key, entry); if (mounted.size === 1) window.addEventListener('focus', recheck); }
    const listener: Listener = token => setState({ key, listed, token });
    entry.listeners.add(listener);
    if (listed) remember(key, listed); else enqueue(session, path);
    return () => {
      entry.listeners.delete(listener);
      if (!entry.listeners.size) { mounted.delete(key); if (!mounted.size) window.removeEventListener('focus', recheck); }
    };
  }, [key, listed]);
  if (!session) return undefined;
  return state?.key === key && state.listed === listed ? state.token : listed ?? known.get(key);
}
