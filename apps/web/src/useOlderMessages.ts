import React from 'react';
import { historyPage, type ContentEntry, type HistoryPage } from '../../../packages/protocol/src/index.ts';
import type { HistoryCache } from './content-cache.ts';

export function useOlderMessages(scroller: () => HTMLElement | null, enabled: boolean, following: React.RefObject<boolean>, load?: (before: string | null, signal: AbortSignal) => Promise<HistoryPage>, autoFill = false, cache?: HistoryCache, cacheKey?: string, needsMessage = false) {
  const [initial] = React.useState(() => cacheKey ? cache?.get(cacheKey) : undefined);
  const [rows, setRows] = React.useState<ContentEntry[]>(initial?.rows ?? []); const [busy, setBusy] = React.useState(false); const [more, setMore] = React.useState(initial?.more ?? true); const [notice, setNotice] = React.useState('');
  const state = React.useRef({ rows, more, notice, enabled, load }); state.current = { rows, more, notice, enabled, load };
  const cursor = React.useRef<string | null>(initial?.cursor ?? null); const pending = React.useRef<AbortController | undefined>(undefined); const alive = React.useRef(true); const autoPages = React.useRef(0); const autoStopped = React.useRef(false); const latestAutoFill = React.useRef(autoFill); latestAutoFill.current = autoFill;
  const anchor = React.useRef<{ pane: HTMLElement; node?: HTMLElement; offset: number; height: number; top: number } | undefined>(undefined);
  const fetchPage = React.useCallback(async () => {
    const latest = state.current; if (!alive.current || !latest.enabled || !latest.load || !latest.more || pending.current) return;
    const controller = new AbortController(); pending.current = controller; setBusy(true); setNotice('');
    try {
      const page = historyPage.parse(await latest.load(cursor.current, controller.signal)); if (!alive.current || controller.signal.aborted) return;
      if (page.hasMore && (!page.cursor || page.cursor === cursor.current)) throw new Error('History did not advance. Try again.');
      const ids = new Set(state.current.rows.map(entry => entry.row.id)); const additions = page.rows.filter(entry => !ids.has(entry.row.id)).map(entry => ({ ...entry, group: `older:${page.cursor}` }));
      const combined = [...additions, ...state.current.rows];
      const pane = scroller();
      if (pane && !following.current) {
        const rect = pane.getBoundingClientRect(); const node = [...pane.querySelectorAll<HTMLElement>('[data-row-id]')].find(element => element.getBoundingClientRect().bottom > rect.top);
        anchor.current = { pane, node, offset: node ? node.getBoundingClientRect().top - rect.top : 0, height: pane.scrollHeight, top: pane.scrollTop };
      }
      cursor.current = page.cursor; state.current.rows = combined; state.current.more = page.hasMore; state.current.notice = ''; if (cacheKey) cache?.put(cacheKey, { rows: combined, cursor: page.cursor, more: page.hasMore }); setMore(page.hasMore); setRows(combined);
    } catch (error) {
      // A reconnecting session answers 503; stay quiet so the next scroll retries.
      if ((error as { status?: number }).status === 503) return;
      if (alive.current && !controller.signal.aborted) { state.current.notice = (error as Error).message || 'Could not load older messages.'; setNotice(state.current.notice); } }
    finally { if (pending.current === controller) pending.current = undefined; if (alive.current) setBusy(false); }
  }, [scroller, following, cache, cacheKey]);
  React.useLayoutEffect(() => {
    const saved = anchor.current; anchor.current = undefined;
    if (saved && scroller() === saved.pane) {
      const { pane, node } = saved;
      pane.scrollTop = node?.isConnected ? pane.scrollTop + node.getBoundingClientRect().top - pane.getBoundingClientRect().top - saved.offset : saved.top + pane.scrollHeight - saved.height;
    } else if (following.current) { const pane = scroller(); if (pane) pane.scrollTop = pane.scrollHeight; }
  }, [rows, scroller, following]);
  React.useEffect(() => {
    alive.current = true; const pane = scroller();
    const stopAuto = () => { autoStopped.current = true; }; const stopKeys = (event: KeyboardEvent) => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) stopAuto(); };
    const top = () => { const latest = state.current; if (pane && pane.scrollTop <= 2 && pane.scrollHeight > pane.clientHeight + 64 && !following.current && latest.enabled && latest.more && !latest.notice) void fetchPage(); };
    pane?.addEventListener('scroll', top, { passive: true }); pane?.addEventListener('wheel', stopAuto, { passive: true }); pane?.addEventListener('touchmove', stopAuto, { passive: true }); pane?.addEventListener('pointerdown', stopAuto, { passive: true }); pane?.addEventListener('keydown', stopKeys);
    return () => { alive.current = false; pending.current?.abort(); pending.current = undefined; pane?.removeEventListener('scroll', top); pane?.removeEventListener('wheel', stopAuto); pane?.removeEventListener('touchmove', stopAuto); pane?.removeEventListener('pointerdown', stopAuto); pane?.removeEventListener('keydown', stopKeys); };
  }, [scroller, fetchPage, following]);
  React.useEffect(() => {
    if (!autoFill || busy || !enabled || !load || !more || notice || autoStopped.current || autoPages.current >= 10) return;
    const seekMessage = needsMessage && !rows.some(entry => entry.row.kind === 'message');
    const pane = scroller(); if (!pane || !pane.clientHeight || !seekMessage && pane.scrollHeight > pane.clientHeight + 2) return;
    const timer = setTimeout(() => {
      const current = scroller(); const latest = state.current;
      if (!alive.current || !latestAutoFill.current || autoStopped.current || !following.current || !current || !current.clientHeight || !seekMessage && current.scrollHeight > current.clientHeight + 2 || !latest.enabled || !latest.more || latest.notice || pending.current) return;
      autoPages.current++; void fetchPage();
    }, 50);
    return () => clearTimeout(timer);
  }, [autoFill, busy, enabled, load, more, notice, rows, scroller, following, fetchPage, needsMessage]);
  return { rows, busy, more, notice, fetchPage };
}
