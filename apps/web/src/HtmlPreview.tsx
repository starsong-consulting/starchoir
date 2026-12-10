import React from 'react';
import { createPortal } from 'react-dom';
import { PreviewToolbarContext } from './FilePreviewDialog.tsx';
import { ActionIcon } from './ActionIcon.tsx';
import { CommandButton } from './CommandControls.tsx';
import { HTML_PREVIEW_BYTES } from '../../../packages/protocol/src/html-preview.ts';
export const HTML_PREVIEW_LIMIT = HTML_PREVIEW_BYTES;
async function release(id: string) { try { await fetch('/api/html-preview/delete', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }), keepalive: true }); } catch { /* The coordinator expires previews automatically. */ } }
async function create(html: string, mode: 'static' | 'interactive', signal?: AbortSignal) {
  const response = await fetch('/api/html-preview', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html, ...(mode === 'interactive' ? { mode } : {}) }), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000) });
  if (!response.ok) throw Error('HTML preview unavailable. Use Show source or download the file.');
  const value = await response.json() as { id?: unknown };
  if (typeof value.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(value.id)) throw Error('HTML preview unavailable. Use Show source or download the file.');
  return value.id;
}
export function HtmlPreview({ html, name, interactiveHref, fragment = '', externalInteractive = false }: { html?: string; name: string; interactiveHref?: string; fragment?: string; externalInteractive?: boolean }) {
  const [id, setId] = React.useState(''); const [error, setError] = React.useState(''); const [opening, setOpening] = React.useState(false); const [tabError, setTabError] = React.useState('');
  const toolbar = React.useContext(PreviewToolbarContext); const mounted = React.useRef(false);
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  React.useEffect(() => {
    const controller = new AbortController(); let active = true; let created = '';
    setId(''); setError(''); setTabError('');
    if (html === undefined) return () => { active = false; controller.abort(); };
    void create(html, 'static', controller.signal).then(value => { created = value; if (active) setId(value); else void release(value); }).catch(() => { if (active) setError('HTML preview unavailable. Use Show source or download the file.'); });
    return () => { active = false; controller.abort(); if (created) void release(created); };
  }, [html]);
  async function openInteractive() {
    if (opening) return;
    // Open during the click to avoid popup blocking; only trusted loading text uses this inherited origin.
    const tab = window.open('about:blank', '_blank');
    if (!tab) { setTabError('Allow popups for this dashboard to open an interactive tab.'); return; }
    let created = '';
    try {
      tab.opener = null; tab.document.title = name; tab.document.body.textContent = 'Opening interactive HTML…';
      const referrer = tab.document.createElement('meta'); referrer.name = 'referrer'; referrer.content = 'no-referrer'; tab.document.head.append(referrer);
      setOpening(true); setTabError('');
      if (interactiveHref) { const target = new URL(interactiveHref, window.location.href); target.hash = fragment; tab.location.replace(target.href); return; }
      if (html === undefined) throw new Error('HTML unavailable');
      created = await create(html, 'interactive');
      if (tab.closed) { void release(created); return; }
      const target = new URL(`/api/html-preview?${new URLSearchParams({ id: created })}`, window.location.href); target.hash = fragment; tab.location.replace(target.href);
      // The tab owns this independent temporary copy, not the preview dialog.
    } catch { tab.close(); if (created) void release(created); if (mounted.current) setTabError('Unable to open interactive HTML. Try again or download the file.'); }
    finally { if (mounted.current) setOpening(false); }
  }
  const controls = <><span className="html-preview-mode" title="Static preview: scripts, links, forms and external resources are disabled.">{html === undefined ? 'Large HTML file' : 'Static preview'}</span>{!externalInteractive && <CommandButton variant="ghost" size="sm" disabled={opening} onClick={() => void openInteractive()} title="Open a separate tab with scripts, forms, links and external resources enabled. Browser storage and local companion files are unavailable.">{opening ? 'Opening…' : 'Open interactive'}<ActionIcon name="open" /></CommandButton>}</>;
  // The response's CSP applies the opaque-origin sandbox; this token permits the Strict cookie on navigation.
  return <>{toolbar && createPortal(controls, toolbar)}<section className="html-preview" aria-label="HTML preview">{html === undefined ? <p>This HTML file is too large to preview here. Open it interactively in a separate tab to view the complete file.</p> : error ? <p role="status">{error}</p> : id ? <iframe title={`HTML preview: ${name}`} sandbox="allow-same-origin" referrerPolicy="no-referrer" src={`/api/html-preview?${new URLSearchParams({ id })}${fragment ? `#${fragment}` : ''}`} /> : <p role="status">Preparing HTML preview…</p>}{tabError && <p role="status">{tabError}</p>}{!toolbar && <div className="file-preview-footer">{controls}</div>}</section></>;
}
