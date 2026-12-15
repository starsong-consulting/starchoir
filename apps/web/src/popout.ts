import React from 'react';
import { parsePreview, seedPreviewWorkspace, type SavedPreview } from './workspace-memory.ts';

// A pane moves to a browser window of its own and back. The new window reads a one-time handoff from this browser's
// storage, so a pasted address can never ask for a file; moving back posts to the window that opened it.
const HANDOFF = 'starchoir-pane-popout:'; const PARAM = 'popout'; const FLAG = 'starchoir.popout'; const MESSAGE = 'starchoir-pop-in';
export type PopIn = { kind: 'session'; session: string } | { kind: 'preview'; preview: SavedPreview };

/** Opens `route` in a new browser window; a preview goes with it. False when the browser blocked the window. */
export function popOut(route: string, preview?: SavedPreview) {
  const id = crypto.randomUUID();
  try {
    for (const key of Object.keys(window.localStorage)) if (key.startsWith(HANDOFF) && Date.now() - (JSON.parse(window.localStorage.getItem(key) ?? '{}').at ?? 0) > 60_000) window.localStorage.removeItem(key);
    window.localStorage.setItem(HANDOFF + id, JSON.stringify({ at: Date.now(), ...(preview ? { preview } : {}) }));
  } catch { if (preview) return false; }
  const url = new URL(route, window.location.origin); url.searchParams.set(PARAM, id);
  const opened = window.open(url.pathname + url.search, '_blank', 'popup=yes,width=1100,height=800');
  if (!opened) { try { window.localStorage.removeItem(HANDOFF + id); } catch { /* nothing stored */ } }
  return !!opened;
}

/** Run before the app renders: takes the handoff, if this window was popped out, and cleans the address. */
export function receivePopout() {
  const url = new URL(window.location.href), id = url.searchParams.get(PARAM);
  if (!id) return;
  url.searchParams.delete(PARAM);
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  let handoff: { at?: number; preview?: unknown } | null = null;
  try { handoff = JSON.parse(window.localStorage.getItem(HANDOFF + id) ?? 'null'); window.localStorage.removeItem(HANDOFF + id); } catch { return; }
  if (!handoff || Date.now() - (handoff.at ?? 0) > 60_000) return;
  try { window.sessionStorage.setItem(FLAG, '1'); } catch { /* Pop in stays unavailable. */ }
  const preview = handoff.preview === undefined ? undefined : parsePreview(handoff.preview);
  if (preview) seedPreviewWorkspace(preview);
}

/** Whether this window was popped out and the window that opened it is still there to take the pane back. */
export function canPopIn() {
  try { return window.sessionStorage.getItem(FLAG) === '1' && !!window.opener && !window.opener.closed && window.opener.location.origin === window.location.origin; }
  catch { return false; }
}
export function popIn(message: PopIn) {
  try { window.opener?.postMessage({ type: MESSAGE, ...message }, window.location.origin); window.opener?.focus(); } catch { /* the opener went away */ }
}

/** Takes panes back from windows this window opened. */
export function usePopIn(kind: PopIn['kind'], handler: (message: PopIn) => void) {
  const current = React.useRef(handler); current.current = handler;
  React.useEffect(() => {
    const receive = (event: MessageEvent) => {
      const source = event.source as Window | null;
      let ours = false; try { ours = !!source && source.opener === window; } catch { ours = false; }
      if (event.origin !== window.location.origin || !ours || event.data?.type !== MESSAGE || event.data.kind !== kind) return;
      if (kind === 'session' && typeof event.data.session === 'string') current.current({ kind, session: event.data.session });
      if (kind === 'preview') { const preview = parsePreview(event.data.preview); if (preview) current.current({ kind, preview }); }
    };
    window.addEventListener('message', receive); return () => window.removeEventListener('message', receive);
  }, [kind]);
}
