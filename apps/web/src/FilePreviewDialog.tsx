import { FileList } from './FileList.tsx';
import { FilmstripItems, FilmstripCaption } from './FilmstripItems.tsx';
import { CommandMenu } from './CommandMenu.tsx';
import { FolderApproval } from './FolderApproval.tsx';
import React from 'react';
import { usePreviewComments } from './PreviewComments.tsx';
import { workspaceRoute, type SavedPreview, type PreviewLocation } from './workspace-memory.ts';
import { canPopIn, popIn, popOut, usePopIn } from './popout.ts';
import { useMediaMiniBounds } from './media-mini-bounds.ts';
import { createPortal } from 'react-dom';
import { ActionIcon } from './ActionIcon.tsx';
import { Callout, CommandButton, IconButton, Popover, Segmented, toast } from './CommandControls.tsx';
import { FileTypeIcon } from './FileTiles.tsx';
import type { PreviewNavigation } from './PreviewGroup.tsx';
import { fileTime, fileTimeTitle } from './file-time.ts';
import { PreviewStepper } from './PreviewStepper.tsx';
import { PaneHeading } from './PaneHeading.tsx';
import { WorkspaceHeaderContext, WorkspaceTiles, type PaneOrganization, type PreviewPlacement, type WorkspaceView } from './WorkspaceTiles.tsx';
import { clampShares, equalizeDivider, laneColumns, laneLayout, moveDivider, readLaneShares, writeLaneShares, type LaneLayout, type LaneName } from './lanes.ts';
export const PreviewToolbarContext = React.createContext<HTMLElement | null>(null);
export function PreviewTools({children}: {children: React.ReactNode}) {
  const toolbar = React.useContext(PreviewToolbarContext);
  return toolbar ? createPortal(children,toolbar) : <>{children}</>;
}
/** Whether a preview window is the visible one on top, so it owns keyboard shortcuts. */
export function isTopPreview(element: Element | null | undefined): element is HTMLDialogElement {
  if (!(element instanceof HTMLDialogElement) || !element.open || element.matches('.minimized,.tab-hidden,.media-mini')) return false;
  if (element.closest('[hidden],[inert]')) return false;
  const tile = element.closest('.workspace-view');
  const floating = [...document.querySelectorAll<HTMLDialogElement>('.file-preview[open]:not(.minimized,.tab-hidden,.media-mini)')].filter(dialog =>
    !dialog.closest('[hidden],[inert],.workspace-view:not([data-floating-preview])'));
  if (floating.length) return floating.sort((a, b) => Number(b.style.zIndex) - Number(a.style.zIndex))[0] === element;
  return !!tile?.hasAttribute('data-focused');
}
export const PreviewFitContext = React.createContext<((fitted: boolean) => void) | undefined>(undefined);
/** A viewer reports what it knows about the file (format, size, resolution, duration) for the window header. */
export const PreviewInfoContext = React.createContext<((info: string | undefined) => void) | undefined>(undefined);
export function usePreviewInfo(info: string | undefined) {
  const report = React.useContext(PreviewInfoContext);
  React.useEffect(() => { report?.(info || undefined); return () => report?.(undefined); }, [report, info]);
}
type FilesView = 'strip' | 'list' | 'off';
const FILES_VIEW_KEY = 'starchoir.preview-files.v1';
/** How a group's files are shown: the filmstrip below the preview, a list beside it, or hidden. */
function readFilesView(): FilesView {
  try { const value = window.localStorage.getItem(FILES_VIEW_KEY); if (value === 'strip' || value === 'list' || value === 'off') return value; } catch { /* Storage is optional. */ }
  return 'strip';
}
function writeFilesView(value: FilesView) { try { window.localStorage.setItem(FILES_VIEW_KEY, value); } catch { /* The choice still applies to this window. */ } }
type Geometry = { position?: {left:number;top:number}; size?: {width:number;height:number} };
type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const EDGES: Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const MIN_PREVIEW = { width: 280, height: 180 };
type PreviewLayout = { docked: boolean; expanded: boolean };
const floating: PreviewLayout = { docked: false, expanded: false };
const upperPane: PreviewLayout = { docked: true, expanded: false };
const inPane = (layout: PreviewLayout) => layout.docked || layout.expanded;
// Keep in sync with the stacked preview-workspace grid in style.css.
const stackedQuery = '(max-width:1000px)';
const stackedWorkspace = () => window.matchMedia?.(stackedQuery).matches ?? window.innerWidth <= 1000;
type PreviewEntry = { restored?: SavedPreview; location?: PreviewLocation; layout: PreviewLayout; geometry:Geometry; owner: object; key: string; label: string; source?: string; node: React.ReactNode; dispose: () => void; offset: number; zIndex: number; minimized: boolean; mini?: boolean; asTab?: boolean };
type PreviewHost = { present: (owner: object, node: React.ReactNode, dispose: () => void) => void; dismiss: (owner: object) => void; focus: (owner: object) => void; replace: (from: object, to: object) => void; setMinimized: (owner: object, minimized: boolean) => void; setLabel: (owner: object, label: string) => void; setSource: (owner: object, source: string | undefined, location?: PreviewLocation) => void; onOpen: (listener: () => void) => () => void; };
type PreviewWindow = { tiled?: boolean; layout: PreviewLayout; setLayout: (layout: PreviewLayout) => void; canDock: boolean; fixedDock: boolean; hidden: boolean; geometry:Geometry; savePosition: (position: NonNullable<Geometry['position']>, size?: Geometry['size']) => void; zIndex: number; offset: number; minimized: boolean; mini: boolean; toggleMini: () => void; focus: () => void; minimize: () => void; setLabel: (label: string) => void; setSource: (source: string | undefined, location?: PreviewLocation) => void };
export const MediaMiniContext = React.createContext<{ restore: () => void; close: () => void } | null>(null);
const PreviewHostContext = React.createContext<PreviewHost | null>(null);
const PreviewWindowContext = React.createContext<PreviewWindow | null>(null);
type TrayItem = { key: string; label: string; source?: string; restore: () => void; close: () => void };
const PreviewTrayContext = React.createContext<TrayItem[]>([]);
// Narrow screens show a docked preview as a full-height sheet; keep in sync with style.css.
const sheetQuery = '(max-width:700px)';
const sheetLayout = () => window.matchMedia?.(sheetQuery).matches ?? window.innerWidth <= 700;
function useMedia(media: string, initial: () => boolean) {
  const [matches, setMatches] = React.useState(initial);
  React.useEffect(() => {
    const query = window.matchMedia?.(media); if (!query) return;
    const change = () => setMatches(query.matches); change();
    query.addEventListener?.('change', change); return () => query.removeEventListener?.('change', change);
  }, [media]);
  return matches;
}
const useSheetLayout = () => useMedia(sheetQuery, sheetLayout);
type WorkspaceSlot = { target: React.RefObject<HTMLDivElement | null>; mode: 'conversation' | 'split' | 'full'; mini: boolean; sheet: boolean; views?: WorkspaceView[]; notePreviewPlacement?: (placement: PreviewPlacement) => void };
const WorkspaceSlotContext = React.createContext<WorkspaceSlot | null>(null);
const laneName = (element: Element): LaneName | undefined => element.classList.contains('preview-windows') ? 'preview' : element.classList.contains('thread-lane') ? 'thread' : element.classList.contains('lane-divider') ? undefined : 'main';
function LaneDivider({ area, label, value, width, start, move, equalize, reset }: { area: 'thread' | 'preview'; label: string; value: number; width: number; start: () => number[] | undefined; move: (from: number[] | undefined, delta: number, persist: boolean) => void; equalize: () => void; reset: () => void }) {
  const drag = React.useRef<{ id: number; at: number; shares: number[] | undefined; moved: boolean } | undefined>(undefined);
  function down(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    drag.current = { id: event.pointerId, at: event.clientX, shares: start(), moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId); event.preventDefault();
  }
  const delta = (event: React.PointerEvent, at: number) => (event.clientX - at) / Math.max(1, width);
  function drive(event: React.PointerEvent<HTMLDivElement>) {
    const from = drag.current; if (!from || from.id !== event.pointerId || event.clientX === from.at && !from.moved) return;
    from.moved = true; move(from.shares, delta(event, from.at), false);
  }
  function up(event: React.PointerEvent<HTMLDivElement>) {
    const from = drag.current; if (from?.id !== event.pointerId) return;
    drag.current = undefined; if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (from.moved) move(from.shares, delta(event, from.at), true);
  }
  function keys(event: React.KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const amount = event.shiftKey ? .1 : .02;
    const step = event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : event.key === 'Home' ? -1 : event.key === 'End' ? 1 : 0;
    if (step) { event.preventDefault(); event.stopPropagation(); move(start(), step, true); }
    else if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); equalize(); }
  }
  return <div className="lane-divider" data-area={area} role="separator" tabIndex={0} aria-orientation="vertical" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={label} title="Drag to resize. Double-click to reset."
    onPointerDown={down} onPointerMove={drive} onPointerUp={up} onPointerCancel={up} onDoubleClick={reset} onKeyDown={keys} />;
}
/**
 * The lane container: the children are the main lane, `thread` is the child lane and the docked preview pane is the last lane.
 * `prefer` picks the conversation that stays when only one fits; `onLayout` reports each change of the computed layout.
 */
export function FilePreviewWorkspace({ children, thread, prefer, onLayout, onFocusLane }: React.PropsWithChildren<{ thread?: React.ReactNode; prefer?: 'main' | 'thread'; onLayout?: (layout: LaneLayout) => void; onFocusLane?: (lane: LaneName) => void }>) {
  const slot = React.useContext(WorkspaceSlotContext)!;
  const root = React.useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = React.useState(0); const stacked = useMedia(stackedQuery, stackedWorkspace);
  const [stored, setStored] = React.useState(readLaneShares); const [focused, setFocused] = React.useState<LaneName>('main');
  React.useLayoutEffect(() => {
    const element = root.current!; const measure = () => setMeasured(Math.round(element.getBoundingClientRect().width));
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined;
    observer?.observe(element); return () => observer?.disconnect();
  }, []);
  const width = measured || window.innerWidth || 1024;
  const layout = laneLayout({ width, thread: !!thread, preview: slot.mode, stacked, prefer });
  const { lanes, conversation, arrangement, squeezed } = layout;
  const miniLane = slot.mini && (slot.mode === 'conversation' || slot.mode === 'split' && !slot.sheet) ? conversation === 'thread' ? 'thread' : 'main' : undefined;
  useMediaMiniBounds(root, slot.target, miniLane);
  const report = React.useRef(onLayout); report.current = onLayout;
  React.useEffect(() => { report.current?.({ lanes, conversation, arrangement, squeezed }); }, [lanes, conversation, arrangement, squeezed]);
  const active = focused === 'thread' && !thread || focused === 'preview' && slot.mode === 'conversation' ? 'main' : focused;
  React.useLayoutEffect(() => { for (const child of root.current!.children) child.toggleAttribute('data-focused', laneName(child) === active); });
  function focusLane(target: EventTarget) {
    if ((target as Element).closest?.('.media-mini')) return;
    const child = [...root.current!.children].find(element => element.contains(target as Node)); const lane = child && laneName(child);
    // A floating preview is not a lane, though its window is mounted in the pane.
    if (!lane || lane === focused || lane === 'preview' && slot.mode === 'conversation') return;
    setFocused(lane); onFocusLane?.(lane);
  }
  // The conversation and preview pair keeps its stylesheet default (6:5, or 4:7 for a layout of frames) until the user resizes it.
  const shares = arrangement && (stored[arrangement] || arrangement !== 'conversation-preview') ? clampShares(arrangement, stored[arrangement], width) : undefined;
  const current = () => {
    if (shares) return shares;
    const total = root.current!.getBoundingClientRect().width; const pane = slot.target.current?.getBoundingClientRect().width ?? 0;
    return total > 0 && pane > 0 && pane < total ? [total - pane, pane] : undefined;
  };
  const update = (next: number[] | undefined, persist = true) => { setStored(previous => ({ ...previous, [arrangement!]: next })); if (persist) writeLaneShares(arrangement!, next); };
  const divider = (index: number, area: 'thread' | 'preview', label: string) => <LaneDivider area={area} label={label} width={width} start={current}
    value={Math.round((shares ?? clampShares(arrangement!, undefined, width)).slice(0, index + 1).reduce((sum, share) => sum + share, 0) * 100)}
    move={(from, delta, persist) => update(moveDivider(arrangement!, from, index, delta, width), persist)} equalize={() => update(equalizeDivider(arrangement!, current(), index, width))} reset={() => update(undefined)} />;
  return <div ref={root} className="preview-workspace" data-preview-layout={slot.mode} data-lanes={lanes} data-conversation={conversation} data-media-mini-lane={miniLane} style={shares ? { gridTemplateColumns: laneColumns(shares) } : undefined}
    onFocus={event => focusLane(event.target)} onPointerDownCapture={event => focusLane(event.target)}>
    {children}
    {conversation === 'both' && divider(0, 'thread', 'Resize main session and thread')}
    {thread}
    {arrangement && arrangement !== 'main-thread' && divider(lanes - 2, 'preview', conversation === 'main' ? 'Resize main session and previews' : 'Resize thread and previews')}
    <div className="preview-windows" ref={slot.target} />
  </div>;
}
export function TiledFileWorkspace({ views, ...props }: React.ComponentProps<typeof WorkspaceTiles>) {
  const slot = React.useContext(WorkspaceSlotContext)!;
  return <WorkspaceTiles {...props} onPreviewPlacement={slot.notePreviewPlacement} views={[...views, ...(slot.views ?? [])]} />;
}
export type PreviewSourceBadge = { label: string; muted: boolean; title?: string };
/**
 * Which sessions are on screen (`visible`: the main session and the open thread), how to name another one, and how to show it
 * (provided by the app). `badge` names the source conversation of a preview; it returns nothing where no badge belongs.
 */
type PreviewSessions = { selected?: string; visible?: string[]; name: (session: string) => string | undefined; open: (session: string) => void; badge?: (session: string) => PreviewSourceBadge | undefined; organization?: (session: string) => PaneOrganization | undefined };
export const PreviewSessionContext = React.createContext<PreviewSessions | null>(null);
function sourceBadgeInfo(sessions: PreviewSessions | null, session: string | undefined, omitVisibleMain = false): PreviewSourceBadge | undefined {
  if (!session || !sessions) return;
  const visible = (sessions.visible ?? [sessions.selected]).includes(session);
  if (omitVisibleMain && visible && session === sessions.selected) return;
  return sessions.badge?.(session) ?? (visible ? undefined : { label: sessions.name(session) ?? 'Other session', muted: true });
}
function SourceBadge({ session, done, omitVisibleMain }: { session?: string; done?: () => void; omitVisibleMain?: boolean }) {
  const sessions = React.useContext(PreviewSessionContext);
  const badge = sourceBadgeInfo(sessions, session, omitVisibleMain);
  if (!badge) return null;
  return <button type="button" className="command-chip preview-source" data-tone={badge.muted ? 'neutral' : 'accent'} data-muted={badge.muted || undefined} aria-label={`Show ${badge.label}`} title={badge.title ?? `Opened from ${badge.label}. Select to show it.`}
    onClick={() => { done?.(); sessions!.open(session!); }}>{badge.label.length > 12 ? `${badge.label.slice(0, 11).trimEnd()}...` : badge.label}</button>;
}
export function FilePreviewHost({ children, tiled = false, initialPreviews, restorePreview }: { children: React.ReactNode; tiled?: boolean; initialPreviews?: SavedPreview[]; restorePreview?: (preview: SavedPreview, close: () => void) => React.ReactNode }) {
  const target = React.useRef<HTMLDivElement>(null);
  const [windows, setWindows] = React.useState<PreviewEntry[]>(() => (initialPreviews ?? []).map((p, index) => ({
    restored: p, location: p, key: p.id, source: p.session, label: p.kind === 'layout' ? 'Layout' : p.path, layout: { docked: tiled || !p.floating, expanded: p.expanded },
    minimized: p.minimized, mini: p.mini, asTab: p.floating, zIndex: 81 + index, offset: 0, owner: {}, geometry: { position: p.position, size: p.size }, node: null, dispose: () => {},
  })));
  const openListeners = React.useRef(new Set<() => void>());
  const current = React.useRef(windows); current.current = windows; const nextKey = React.useRef(Math.max(0, ...windows.map(entry => Number(entry.key.slice(8)) || 0))); const nextZ = React.useRef(80 + windows.length); const replacements = React.useRef(new Map<object, object>());
  // Back closes the most recent preview, as on a phone: each opened preview adds a history entry (same URL, the
  // router's state kept) that back consumes; closing a preview another way takes its entry back off.
  const historyEntries = React.useRef(window.history.state?.piPreview ? windows.length : 0); const ownPops = React.useRef(0);
  // On phones, full previews are tabs of one docked sheet.
  const sheet = useSheetLayout(); const sheetRef = React.useRef(sheet); sheetRef.current = sheet;
  const defaultPlacement = React.useRef<PreviewPlacement>('split');
  const notePreviewPlacement = React.useCallback((placement: PreviewPlacement) => { defaultPlacement.current = placement; }, []);
  const layoutOf = (entry: PreviewEntry) => sheet && (tiled || target.current) ? upperPane : entry.layout;
  const host = React.useMemo<PreviewHost>(() => ({
    present(owner, node, dispose) {
      const previous = current.current; const replacement = replacements.current.get(owner);
      if (replacement) {
        replacements.current.delete(owner);
        const index = previous.findIndex(entry => entry.owner === replacement);
        if (index >= 0) {
          const next = previous.map((entry, i) => i === index ? { ...entry, restored: undefined, location: undefined, owner, node, dispose, zIndex: ++nextZ.current, minimized: false, mini: false } : entry);
          current.current = next; setWindows(next); return;
        }
      }
      const index = previous.findIndex(entry => entry.owner === owner);
      let next: PreviewEntry[];
      if (index < 0) {
        const pane = previous.filter(entry => !entry.minimized && !entry.mini && (tiled ? entry.layout.docked : inPane(entry.layout))).sort((a, b) => b.zIndex - a.zIndex)[0];
        const placement = sheetRef.current ? 'tab' : defaultPlacement.current;
        const layout = tiled ? (pane || placement !== 'float' ? upperPane : floating) : !target.current ? floating : pane && !sheetRef.current ? pane.layout : upperPane;
        const offset = previous.length % 6 * 26;
        next = tiled ? previous.map(entry => entry.layout.expanded ? { ...entry, layout: { ...entry.layout, expanded: false } } : entry) : [...previous];
        next.push({ layout, asTab: tiled && placement !== 'split', geometry: layout.docked ? {} : { position: initialPreviewPosition(offset) }, owner, label: 'Preview', node, dispose, key: `preview-${++nextKey.current}`, offset, zIndex: ++nextZ.current, minimized: false });
        window.history.pushState({ ...(window.history.state ?? {}), piPreview: true }, '', window.location.href); historyEntries.current++;
        for (const listener of openListeners.current) listener();
      } else {
        next = previous.map((entry, i) => i === index ? { ...entry, restored: undefined, node, dispose } : entry);
      }
      current.current = next; setWindows(next);
    },
    dismiss(owner) { replacements.current.delete(owner); const previous = current.current; const entry = previous.find(item => item.owner === owner); if (!entry) return; entry.dispose(); const next = previous.filter(item => item.owner !== owner); current.current = next; setWindows(next); if (historyEntries.current > next.length && window.history.state?.piPreview) { historyEntries.current--; ownPops.current++; window.history.back(); } },
    focus(owner) { const previous = current.current; if (!previous.some(entry => entry.owner === owner)) return; const next = previous.map(entry => entry.owner === owner ? { ...entry, zIndex: ++nextZ.current, minimized: false } : entry); current.current = next; setWindows(next); },
    setMinimized(owner, minimized) { const previous = current.current; if (!previous.some(entry => entry.owner === owner)) return; const next = previous.map(entry => entry.owner === owner ? { ...entry, minimized, ...(minimized ? {} : { zIndex: ++nextZ.current }) } : entry); current.current = next; setWindows(next); },
    setSource(owner, source, location) {
      const previous = current.current, entry = previous.find(item => item.owner === owner);
      if (!entry || entry.source === source && entry.location?.kind === location?.kind && entry.location?.path === location?.path && entry.location?.fragment === location?.fragment) return;
      const next = previous.map(item => item === entry ? { ...entry, source, location } : item); current.current = next; setWindows(next);
    },
    setLabel(owner, label) { const previous = current.current; if (!previous.some(entry => entry.owner === owner && entry.label !== label)) return; const next = previous.map(entry => entry.owner === owner ? { ...entry, label } : entry); current.current = next; setWindows(next); },
    replace(from, to) {
      if (from === to) return;
      const previous = current.current; const sourceIndex = previous.findIndex(entry => entry.owner === from);
      if (sourceIndex < 0) return;
      if (previous.some(entry => entry.owner === to)) {
        const sourceLayout = previous[sourceIndex].layout;
        const next = previous.filter((_, index) => index !== sourceIndex).map(entry => entry.owner === to ? { ...entry, layout: sourceLayout, zIndex: ++nextZ.current, minimized: false, mini: false } : entry);
        current.current = next; setWindows(next); return;
      }
      replacements.current.set(to, from);
    },
    onOpen(listener) { openListeners.current.add(listener); return () => { openListeners.current.delete(listener); }; },
  }), [tiled]);
  React.useEffect(() => () => { for (const entry of current.current) entry.dispose(); }, []);
  // A preview handed back from a window this one opened returns as a tab.
  usePopIn('preview', message => {
    if (message.kind !== 'preview' || !tiled) return;
    const saved = message.preview, key = `preview-${++nextKey.current}`;
    const entry: PreviewEntry = { restored: { ...saved, id: key, minimized: false, mini: false, floating: undefined }, location: saved, key, source: saved.session, label: saved.kind === 'layout' ? 'Layout' : saved.path,
      layout: { docked: true, expanded: false }, minimized: false, mini: false, asTab: true, zIndex: ++nextZ.current, offset: 0, owner: {}, geometry: {}, node: null, dispose: () => {} };
    const next = [...current.current, entry]; current.current = next; setWindows(next);
  });
  React.useEffect(() => {
    const back = () => {
      if (ownPops.current) { ownPops.current--; return; }
      if (!historyEntries.current) return;
      historyEntries.current--;
      const top = [...current.current].sort((a, b) => Number(a.minimized) - Number(b.minimized) || b.zIndex - a.zIndex)[0];
      if (!top) return;
      const close = (top.node as React.ReactElement<{ close?: () => void }> | null)?.props?.close;
      if (close) close(); else host.dismiss(top.owner);
    };
    window.addEventListener('popstate', back); return () => window.removeEventListener('popstate', back);
  }, [host]);
  const tray = React.useMemo<TrayItem[]>(() => windows.filter(entry => entry.minimized).map(entry => ({
    key: entry.key, label: entry.label, source: entry.source, restore: () => host.setMinimized(entry.owner, false),
    close: () => close(entry),
  })), [windows, host]);
  // One workspace pane holds docked files as tabs; expanding or restoring sizes the whole pane. Floating windows keep their geometry.
  function setLayout(owner: object, layout: PreviewLayout) {
    const next = current.current.map(entry => entry.owner === owner
      ? { ...entry, layout, zIndex: ++nextZ.current }
      : !tiled && !entry.mini && inPane(entry.layout) && inPane(layout) ? { ...entry, layout: { docked: entry.layout.docked, expanded: layout.expanded } } : entry);
    current.current = next; setWindows(next);
  }
  const close = (entry: PreviewEntry) => { const close = (entry.node as React.ReactElement<{ close?: () => void }> | null)?.props?.close; if (close) close(); else host.dismiss(entry.owner); };
  function toggleMini(entry: PreviewEntry) {
    const next = current.current.map(item => item.owner === entry.owner ? { ...item, mini: !entry.mini, zIndex: ++nextZ.current }
      : !entry.mini && item.mini ? { ...item, mini: false, minimized: true } : item);
    current.current = next; setWindows(next);
  }
  const tabs = windows.filter(entry => !entry.minimized && !entry.mini && inPane(layoutOf(entry)));
  const pane = tabs.reduce<PreviewEntry | undefined>((top, entry) => !top || entry.zIndex > top.zIndex ? entry : top, undefined);
  const mode = pane && layoutOf(pane).expanded ? 'full' : pane ? 'split' : 'conversation';
  const sessions = React.useContext(PreviewSessionContext);
  const runs: PreviewEntry[][] = [];
  for (const entry of tabs) {
    const run = runs.at(-1);
    if (run && run[0].source === entry.source) run.push(entry); else runs.push([entry]);
  }
  // Repeated focus changes must not lift floating previews above alerts and menus.
  const layers = new Map([...windows].sort((a, b) => a.zIndex - b.zIndex).map((entry, index) => [entry, 81 + index]));
  function renderWindow(entry: PreviewEntry) {
    const layout = layoutOf(entry);
    return <PreviewWindowContext.Provider key={entry.key} value={{
      tiled: tiled && (inPane(layout) || !!entry.mini), geometry: entry.geometry, zIndex: layers.get(entry)!, offset: entry.offset, minimized: entry.minimized, mini: !!entry.mini, toggleMini: () => toggleMini(entry),
      savePosition: (position, size) => { const next = current.current.map(item => item.owner === entry.owner ? { ...item, geometry: { ...item.geometry, position, ...(size ? { size } : {}) } } : item); current.current = next; setWindows(next); },
      layout, setLayout: layout => setLayout(entry.owner, layout), canDock: tiled || !!target.current, fixedDock: sheet, hidden: !tiled && tabs.includes(entry) && entry !== pane,
      focus: () => host.focus(entry.owner), minimize: () => host.setMinimized(entry.owner, !entry.minimized),
      setLabel: label => host.setLabel(entry.owner, label), setSource: (source, location) => host.setSource(entry.owner, source, location),
    }}>{entry.restored ? restorePreview?.(entry.restored, () => host.dismiss(entry.owner)) : entry.node}</PreviewWindowContext.Provider>;
  }
  const poppedOut = canPopIn();
  const views: WorkspaceView[] | undefined = tiled ? windows.map(entry => {
    const detached = !inPane(layoutOf(entry));
    const preview: SavedPreview = { ...(entry.location ?? { kind: 'attachment', path: entry.label }), id: entry.key, session: entry.source ?? '', expanded: entry.layout.expanded, minimized: entry.minimized, mini: !!entry.mini, floating: !entry.layout.docked || undefined, position: entry.geometry.position, size: entry.geometry.size };
    // Only a preview that can be opened again from its location moves between windows.
    const movable = !!entry.location && !!entry.source;
    return {
      preview,
      popOut: movable ? () => popOut(workspaceRoute(), preview) : undefined,
      popIn: movable && poppedOut ? () => popIn({ kind: 'preview', preview }) : undefined,
      id: entry.key, kind: 'file', title: entry.label.split(' · ')[0], body: renderWindow(entry), organization: entry.source ? sessions?.organization?.(entry.source) : undefined, close: () => close(entry),
      parked: entry.minimized || !!entry.mini || detached, floating: detached && !entry.minimized && !entry.mini, fileAsTab: entry.asTab, mini: entry.mini, expanded: entry.layout.expanded,
      setExpanded: expanded => setLayout(entry.owner, { ...entry.layout, expanded }),
    };
  }) : undefined;
  return <PreviewHostContext.Provider value={host}><PreviewTrayContext.Provider value={tray}>
    <WorkspaceSlotContext.Provider value={{ target, mode, mini: windows.some(entry => entry.mini), sheet, views, notePreviewPlacement }}>{children}</WorkspaceSlotContext.Provider>
    {!tiled && windows.length > 0 && createPortal(<>{tabs.length > 1 && <div className="preview-tabs" role="tablist" aria-label="Open previews">{runs.map(run => {
      const { source, key } = run[0]; const badge = sourceBadgeInfo(sessions, source, mode === 'split');
      return <div key={key} className="preview-tab-run" role={badge ? 'group' : 'presentation'} aria-label={badge?.label}>
        <SourceBadge session={source} omitVisibleMain={mode === 'split'} />
        {run.map(entry => <div key={entry.key} className="preview-tab" data-active={entry === pane || undefined}>
          <button type="button" role="tab" aria-selected={entry === pane} title={entry.label} onClick={() => host.focus(entry.owner)}><FileTypeIcon name={entry.label.split(' · ')[0]} /><span>{entry.label.split(' · ')[0]}</span></button>
          <IconButton icon="close" size="xs" label={`Close ${entry.label}`} onClick={() => close(entry)} />
        </div>)}
      </div>;
    })}</div>}
      {windows.map(renderWindow)}</>, target.current ?? document.body)}
  </PreviewTrayContext.Provider></PreviewHostContext.Provider>;
}
/** Top bar button listing minimized previews; renders nothing while none are minimized. */
export function PreviewTray() {
  const items = React.useContext(PreviewTrayContext);
  if (!items.length) return null;
  return <div className="preview-tray" role="region" aria-label="Minimized previews">
    <Popover label="Minimized previews" align="end" trigger={(props, open) => <IconButton {...props} icon="previews" count={items.length} label={open ? 'Hide minimized previews' : 'Show minimized previews'} title={`${items.length} minimized preview${items.length === 1 ? '' : 's'}`} />}>
      {close => <ul className="preview-tray-list">{items.map(item => <li key={item.key}>
        <SourceBadge session={item.source} done={close} />
        <button type="button" className="preview-tray-restore" title={`Restore ${item.label}`} onClick={() => { close(); item.restore(); }}><FileTypeIcon name={item.label.split(' · ')[0]} /><span>{item.label}</span></button>
        <IconButton icon="close" size="xs" label={`Close ${item.label}`} onClick={item.close} />
      </li>)}</ul>}
    </Popover>
  </div>;
}
export function useFilePreviewHost() { return React.useContext(PreviewHostContext); }
function initialPreviewPosition(offset: number) {
  const width = window.innerWidth || 1024; const height = window.innerHeight || 768;
  const workspace = document.querySelector('.workspace-tiling')?.getBoundingClientRect();
  const titleBarBottom = document.querySelector('.workspace-view[data-focused] > .workspace-pane-header,.top-bar')?.getBoundingClientRect().bottom ?? 0;
  const usable = workspace?.width || width, start = workspace?.width ? workspace.left : 0;
  const left = Math.max(12, Math.min(Math.round(start + (usable - Math.min(768, usable - 24)) / 2 + offset), width - 280));
  const top = Math.max(12, Math.min(Math.ceil(titleBarBottom) + 12 + offset, height - 200));
  return { left, top };
}
// A mobile float is fixed, but its usable bounds are the session cell below the
// header (including its safe-area margins), intersected with the visible viewport.
function useMobileFloatBounds(dialog: React.RefObject<HTMLDialogElement | null>, floating: boolean, position: { left: number; top: number }) {
  React.useLayoutEffect(() => {
    const element = dialog.current;
    const workspace = element?.closest('.preview-workspace');
    if (!floating || !element || !workspace) return;
    const viewport = window.visualViewport;
    const constrain = () => {
      if (!stackedWorkspace()) return;
      const frame = workspace.getBoundingClientRect();
      const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
      const left = Math.max(frame.left, x) + 4, top = Math.max(frame.top, y) + 4;
      const right = Math.min(frame.right, x + (viewport?.width ?? window.innerWidth)) - 4;
      const bottom = Math.min(frame.bottom, y + (viewport?.height ?? window.innerHeight)) - 4;
      element.style.setProperty('--float-width-limit', `${Math.max(0, right - left)}px`);
      element.style.setProperty('--float-height-limit', `${Math.max(0, bottom - top)}px`);
      const size = element.getBoundingClientRect();
      element.style.setProperty('--float-left', `${Math.max(left, Math.min(position.left, right - size.width))}px`);
      element.style.setProperty('--float-top', `${Math.max(top, Math.min(position.top, bottom - size.height))}px`);
    };
    constrain();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(constrain) : undefined;
    observer?.observe(workspace); observer?.observe(element);
    window.addEventListener('resize', constrain);
    viewport?.addEventListener('resize', constrain); viewport?.addEventListener('scroll', constrain);
    return () => {
      observer?.disconnect(); window.removeEventListener('resize', constrain);
      viewport?.removeEventListener('resize', constrain); viewport?.removeEventListener('scroll', constrain);
    };
  }, [dialog, floating, position]);
}
export function PersistentFilePreview({ children, dispose, owner: providedOwner }: { children: React.ReactElement<{ close: () => void }>; dispose: () => void; owner?: object }) {
  const host = React.useContext(PreviewHostContext); const generatedOwner = React.useRef<object>({}); const owner = providedOwner ?? generatedOwner.current;
  React.useEffect(() => {
    if (!host) return;
    const close = () => { children.props.close(); host.dismiss(owner); };
    host.present(owner, React.cloneElement(children, { close }), dispose);
  }, [host, children, dispose, owner]);
  return host ? null : children;
}
export function FilePreviewDialog({ refresh, changed, sessionId, reopen, reference, label, modified, fileName, filePath, busy, downloadable, download, downloadHref, copy, copyLabel = 'Copy file text', viewMode, sessionGrant, approvalTarget, directory, approveFolder, retry, interactiveHref, survey, close, children, notice, restoreFocus, navigation, expandedState, mediaKind }: { /** Load the file again. */ refresh?: () => void; /** The session changed the file since this preview loaded. */ changed?: boolean; reopen?: PreviewLocation; mediaKind?: 'audio' | 'video'; sessionId?: string; reference?: () => string; label: string; modified?: number; fileName?: string; filePath?: string; busy: boolean; downloadable: boolean; download: () => void; downloadHref?: string; copy?: () => void; copyLabel?: string; viewMode?: { label: string; mode: 'source' | 'preview' | 'split'; select: (mode: 'source' | 'preview' | 'split') => void }; sessionGrant?: boolean; approvalTarget?: string; directory?: boolean; approveFolder?: (folder: string) => void; retry?: () => void; interactiveHref?: string; /** Opens the group's files side by side, `count` from this one or all of them. This window closes after it. */ survey?: (count: number | 'all') => void; close: () => void; children: React.ReactNode; notice: string; restoreFocus?: React.RefObject<HTMLElement | null>; navigation?: PreviewNavigation; expandedState?: React.RefObject<boolean> }) {
  const [referenceError,setReferenceError] = React.useState('');
  const [changeDismissed, dismissChange] = React.useState(false);
  React.useEffect(() => { if (!changed) dismissChange(false); }, [changed]);
  const [dismissedNotice, setDismissedNotice] = React.useState('');
  React.useEffect(() => {
    setDismissedNotice('');
    if (!notice || retry || approveFolder || !/approved for all file-sharing sessions|copied to clipboard/i.test(notice)) return;
    const timer = setTimeout(() => setDismissedNotice(notice), 5000);
    return () => clearTimeout(timer);
  }, [notice, retry, approveFolder]);
  const resolvedPath = filePath || approvalTarget;
  // The playing audio or video, else the one paused part way through: its position goes into each comment.
  const mediaTime = () => {
    const media = [...(dialog.current?.querySelectorAll<HTMLMediaElement>('.file-preview-body audio, .file-preview-body video') ?? [])];
    const chosen = media.find(item => !item.paused) ?? media.find(item => item.currentTime > 0) ?? (media.length === 1 ? media[0] : undefined);
    return chosen && Number.isFinite(chosen.currentTime) ? chosen.currentTime : undefined;
  };
  const comments = usePreviewComments(sessionId, directory ? undefined : resolvedPath, mediaTime);
  const resolvedName = fileName || (resolvedPath ? resolvedPath.replace(/\/+$/, '').split('/').at(-1) : undefined);
  async function copyMeta(value: string, what: string) {
    try { if (!navigator.clipboard?.writeText) throw new Error(); await navigator.clipboard.writeText(value); toast(`${what} copied.`, { tone: 'success', timeout: 3500 }); }
    catch { toast(`Unable to copy ${what.toLowerCase()}.`, { tone: 'danger' }); }
  }
  const activeNotice = dismissedNotice === notice ? '' : notice;
  const windowInfo = React.useContext(PreviewWindowContext);
  const tileHeader = React.useContext(WorkspaceHeaderContext);
  const [localMinimized, setLocalMinimized] = React.useState(false);
  const minimized = windowInfo ? windowInfo.minimized : localMinimized;
  const mini = !!windowInfo?.mini && !!mediaKind;
  React.useLayoutEffect(() => { if (windowInfo?.mini && !mediaKind && !busy) windowInfo.toggleMini(); }, [windowInfo, mediaKind, busy]);
  const toggleMinimized = () => { if (windowInfo) windowInfo.minimize(); else setLocalMinimized(value => !value); };
  React.useEffect(() => { windowInfo?.setLabel(label); }, [windowInfo, label]);
  React.useEffect(() => { windowInfo?.setSource(sessionId, reopen ?? (resolvedPath ? { kind: directory ? 'folder' : 'file', path: resolvedPath } : undefined)); }, [windowInfo, sessionId, reopen, resolvedPath, directory]);
  const [position, setPosition] = React.useState(() => windowInfo?.geometry.position ?? initialPreviewPosition(windowInfo?.offset ?? 0));
  const [size, setSize] = React.useState(() => windowInfo?.geometry.size);
  const [toolbar, setToolbar] = React.useState<HTMLElement | null>(null);
  const [info, setInfo] = React.useState<string>();
  const [localExpanded, setLocalExpanded] = React.useState(() => expandedState?.current ?? false);
  const { expanded, docked } = windowInfo?.layout ?? { expanded: localExpanded, docked: false };
  const [files, chooseFiles] = React.useState<FilesView>(readFilesView); const strip = files === 'strip'; const [peek, setPeek] = React.useState<number>(); const filmstrip = React.useRef<HTMLDivElement>(null); const [fitted, setFitted] = React.useState(true); const fittedRef = React.useRef(true);
  const reportFit = React.useCallback((value: boolean) => { fittedRef.current = value; setFitted(value); }, []);
  const swipe = React.useRef<{ x: number; y: number; id: number } | undefined>(undefined);
  function toggleExpanded() {
    if (windowInfo) windowInfo.setLayout({ docked, expanded: !expanded });
    else { if (expandedState) expandedState.current = !expanded; setLocalExpanded(!expanded); }
  }
  const dialog = React.useRef<HTMLDialogElement>(null); const dismiss = React.useRef(close); dismiss.current = close; const navigate = React.useRef(navigation); navigate.current = navigation; const surveyRef = React.useRef(survey); surveyRef.current = survey;
  const wasMini = React.useRef(false);
  React.useLayoutEffect(() => {
    if (wasMini.current !== mini && !minimized) (mini ? dialog.current : tileHeader?.closest('.workspace-pane-header') ?? dialog.current)?.querySelector<HTMLButtonElement>(mini ? '[data-mini-restore]' : '[data-mini-toggle]')?.focus({ preventScroll: true });
    wasMini.current = mini;
  }, [mini, minimized, tileHeader]);
  const drag = React.useRef<{ id: number; x: number; y: number; left: number; top: number; width: number; position?: NonNullable<Geometry['position']> } | undefined>(undefined);
  // The window actions sit at the right end of the title bar; keep that edge on screen so Close stays reachable.
  function clampPosition(left: number, top: number, width = dialog.current?.getBoundingClientRect().width ?? 0) {
    const viewWidth = window.innerWidth || 1024; const viewHeight = window.innerHeight || 768;
    return { left: Math.max(8, Math.min(viewWidth - Math.min(width, viewWidth - 16) - 8, left)), top: Math.max(8, Math.min(viewHeight - 80, top)) };
  }
  function startMove(event: React.PointerEvent<HTMLElement>) {
    if (expanded || docked || event.button !== 0 || (event.target as HTMLElement).closest?.('button,a,input,select,[role="button"]')) return;
    const rect = dialog.current?.getBoundingClientRect(); if (!rect) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, width: rect.width };
    event.currentTarget.setPointerCapture?.(event.pointerId); event.preventDefault();
  }
  function moveWindow(event: React.PointerEvent<HTMLElement>) {
    const start = drag.current; if (!start || start.id !== event.pointerId) return;
    const next = clampPosition(start.left + event.clientX - start.x, start.top + event.clientY - start.y, start.width);
    start.position = next;
    setPosition(next);
  }
  function stopMove(event: React.PointerEvent<HTMLElement>) {
    const start = drag.current; if (start?.id !== event.pointerId) return;
    drag.current = undefined; if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (start.position) windowInfo?.savePosition(start.position);
  }
  const resize = React.useRef<{ id: number; edge: Edge; x: number; y: number; rect: DOMRect; position?: NonNullable<Geometry['position']>; size?: NonNullable<Geometry['size']> } | undefined>(undefined);
  function resized(edge: Edge, rect: DOMRect, dx: number, dy: number) {
    const viewWidth = window.innerWidth || 1024, viewHeight = window.innerHeight || 768;
    const minWidth = Math.min(MIN_PREVIEW.width, viewWidth - 16), minHeight = Math.min(MIN_PREVIEW.height, viewHeight - 16);
    let { left, top, width, height } = rect;
    if (edge.includes('e')) width = Math.max(minWidth, Math.min(rect.width + dx, viewWidth - 8 - rect.left));
    if (edge.includes('w')) { width = Math.max(minWidth, Math.min(rect.width - dx, rect.right - 8)); left = rect.right - width; }
    if (edge.includes('s')) height = Math.max(minHeight, Math.min(rect.height + dy, viewHeight - 8 - rect.top));
    if (edge.includes('n')) { height = Math.max(minHeight, Math.min(rect.height - dy, rect.bottom - 8)); top = rect.bottom - height; }
    return { position: { left, top }, size: { width, height } };
  }
  function startResize(edge: Edge, event: React.PointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    const rect = dialog.current?.getBoundingClientRect(); if (!rect) return;
    resize.current = { id: event.pointerId, edge, x: event.clientX, y: event.clientY, rect };
    event.currentTarget.setPointerCapture?.(event.pointerId); event.preventDefault(); event.stopPropagation();
  }
  function moveResize(event: React.PointerEvent<HTMLElement>) {
    const start = resize.current; if (!start || start.id !== event.pointerId) return;
    const next = resized(start.edge, start.rect, event.clientX - start.x, event.clientY - start.y);
    start.position = next.position; start.size = next.size; setPosition(next.position); setSize(next.size);
  }
  function stopResize(event: React.PointerEvent<HTMLElement>) {
    const start = resize.current; if (start?.id !== event.pointerId) return;
    resize.current = undefined; if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (start.position && start.size) windowInfo?.savePosition(start.position, start.size);
  }
  function resizeByKey(event: React.KeyboardEvent<HTMLElement>) {
    const step = event.shiftKey ? 64 : 16;
    const delta = { ArrowRight: [step, 0], ArrowLeft: [-step, 0], ArrowDown: [0, step], ArrowUp: [0, -step] }[event.key];
    const rect = dialog.current?.getBoundingClientRect(); if (!delta || !rect) return;
    event.preventDefault(); event.stopPropagation();
    const next = resized('se', rect, delta[0], delta[1]); setPosition(next.position); setSize(next.size); windowInfo?.savePosition(next.position, next.size);
  }
  React.useEffect(() => {
    const previous = document.activeElement as HTMLElement | null; const element = dialog.current!;
    if (typeof element.show === 'function') element.show(); else element.setAttribute('open', '');
    const keys = (event: KeyboardEvent) => {
      if (!isTopPreview(element) || (document.fullscreenElement && element.contains(document.fullscreenElement))) return;
      // Open selects and popovers inside the preview handle their own Escape and arrow keys.
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('.command-popover,[aria-expanded="true"],.media-mini,.preview-comments')) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss.current(); return; }
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (target?.closest?.('input,textarea,select,[contenteditable="true"],[role="combobox"],[role="radio"],[role="slider"]')) return;
      // Focus left on the page itself, as after clicking a file, still belongs to the top preview; other controls and dialogs do not.
      if (!element.contains(event.target as Node) && (target?.closest?.('dialog[open],[role="dialog"]') || target !== document.body && target !== document.documentElement)) return;
      const step = event.key === 'ArrowRight' || event.key === '>' ? navigate.current?.next : event.key === 'ArrowLeft' || event.key === '<' ? navigate.current?.previous : undefined;
      if (step) { event.preventDefault(); event.stopPropagation(); step(); return; }
      // Like a photo browser: 2 to 9 show that many files side by side, G shows them all.
      const count = /^[2-9]$/.test(event.key) ? Number(event.key) : event.key.toLowerCase() === 'g' ? 'all' as const : undefined;
      if (count && surveyRef.current && navigate.current?.items?.length) { event.preventDefault(); event.stopPropagation(); surveyRef.current(count); dismiss.current(); }
    };
    document.addEventListener('keydown', keys, true);
    return () => { document.removeEventListener('keydown', keys, true); if (element.open && typeof element.close === 'function') element.close(); const target = restoreFocus?.current ?? previous; if (target?.isConnected) target.focus({ preventScroll: true }); };
  }, []);
  React.useEffect(() => {
    if (docked || expanded) return;
    const fit = () => setPosition(previous => { const next = clampPosition(previous.left, previous.top); return next.left === previous.left && next.top === previous.top ? previous : next; });
    fit(); window.addEventListener('resize', fit); return () => window.removeEventListener('resize', fit);
  }, [docked, expanded]);
  React.useEffect(() => {
    const rail = filmstrip.current;
    if (!strip || !rail) return;
    const center = () => {
      const first = rail.firstElementChild;
      const last = rail.lastElementChild;
      const active = rail.querySelector('[aria-current="true"]');
      if (!first || !last || !active || !rail.clientWidth) return;
      const a = first.getBoundingClientRect(); const b = last.getBoundingClientRect();
      const css = window.getComputedStyle(rail);
      const start = Number.parseFloat(css.paddingInlineStart) || 0;
      const end = Number.parseFloat(css.paddingInlineEnd) || 0;
      const overflow = Math.max(a.right, b.right) - Math.min(a.left, b.left) + start + end > rail.clientWidth;
      // Edge room lets the first and last items be centered too, but only on a scrolling strip.
      rail.style.setProperty('--filmstrip-start', `${overflow ? Math.max(0, (rail.clientWidth - a.width) / 2 - start) : 0}px`);
      rail.style.setProperty('--filmstrip-end', `${overflow ? Math.max(0, (rail.clientWidth - b.width) / 2 - end) : 0}px`);
      if (!overflow) return;
      const item = active.getBoundingClientRect(); const frame = rail.getBoundingClientRect();
      rail.scrollLeft += item.left + item.width / 2 - (frame.left + rail.clientLeft + rail.clientWidth / 2);
    };
    center();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(center) : undefined;
    observer?.observe(rail);
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY || event.deltaX || event.ctrlKey || event.shiftKey || !event.cancelable) return;
      const max = rail.scrollWidth - rail.clientWidth;
      if (max <= 0 || (event.deltaY > 0 ? rail.scrollLeft >= max - .5 : rail.scrollLeft <= 0)) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rail.clientWidth : 1;
      event.preventDefault();
      rail.scrollLeft += event.deltaY * unit;
    };
    rail.addEventListener('wheel', wheel, { passive: false });
    return () => { rail.removeEventListener('wheel', wheel); observer?.disconnect(); };
  }, [strip, navigation?.index, navigation?.total, expanded, mini]);
  function pointerDown(event: React.PointerEvent<HTMLDivElement>) { if (event.pointerType !== 'touch' || !fittedRef.current || !navigate.current?.items?.length) return; if ((event.target as HTMLElement).closest?.('button,input,textarea,select,a,[contenteditable="true"],.file-list,.file-filmstrip')) return; swipe.current = { x: event.clientX, y: event.clientY, id: event.pointerId }; event.currentTarget.setPointerCapture?.(event.pointerId); }
  function pointerUp(event: React.PointerEvent<HTMLDivElement>) { const start = swipe.current; swipe.current = undefined; if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); if (!start || start.id !== event.pointerId || !fittedRef.current) return; const dx = event.clientX - start.x; const dy = event.clientY - start.y; if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.2) return; if (dx < 0) navigate.current?.next?.(); else navigate.current?.previous?.(); }
  function replyToFile() {
    const error = reference!();
    setReferenceError(error);
    // A successful reply focuses the composer. Make it visible before focus moves.
    if (!error && windowInfo?.canDock && docked && !expanded && sheetLayout()) toggleMinimized();
    else if (!error && expanded && windowInfo?.canDock) toggleExpanded();
  }
  const actions = <div className="preview-controls preview-file-commands" role="group" aria-label="File actions">
    {(resolvedName || resolvedPath) && <Popover label="Copy name or path" align="end" trigger={props => <IconButton {...props} icon="copy-path" size="sm" label="Copy name or path" />}>
      {done => <div className="preview-copy-menu">
        {resolvedName && <CommandButton variant="ghost" size="sm" aria-label="Copy filename" title={resolvedName} onClick={() => { done(); void copyMeta(resolvedName, 'Filename'); }}><span>Filename</span><small>{resolvedName}</small></CommandButton>}
        {resolvedPath && <CommandButton variant="ghost" size="sm" aria-label="Copy full path" title={resolvedPath} onClick={() => { done(); void copyMeta(resolvedPath, 'Path'); }}><span>Full path</span><small>{resolvedPath}</small></CommandButton>}
      </div>}
    </Popover>}
    {refresh && <IconButton icon="refresh-preview" size="sm" label="Refresh preview" title="Load the file again" disabled={busy} onClick={refresh} />}
    {copy && <IconButton icon="copy" size="sm" label={copyLabel} disabled={busy || !downloadable} onClick={copy} />}
    {!directory && (downloadHref && downloadable && !busy ? <a className="command-icon-button" data-variant="ghost" data-size="sm" href={downloadHref} download aria-label="Download file" title="Download file"><ActionIcon name="download" /></a> : <IconButton icon="download" size="sm" label="Download file" disabled={busy || !downloadable} onClick={download} />)}
    {comments?.button ?? (reference && <IconButton icon="reply" size="sm" label="Reply" title="Reply to this file in your draft" onClick={replyToFile} />)}
  </div>;
  const hasStrip = !!(navigation?.items && navigation.items.length > 1);
  const list = !mini && hasStrip && files === 'list';
  // Format viewers portal their controls here (PreviewTools, PreviewToolbarContext): bottom-left, file actions bottom-right.
  const formatControls = <div className="preview-format-commands" ref={setToolbar} role="group" aria-label="View controls">
    {interactiveHref && <a role="button" className="command-button" data-variant="ghost" data-size="sm" href={interactiveHref} target="_blank" rel="noopener noreferrer" title="Open the complete HTML in a separate sandboxed tab"><span>Open interactive</span><ActionIcon name="open" /></a>}
    {viewMode && <Segmented size="sm" label={viewMode.label} value={viewMode.mode} onChange={viewMode.select} options={[{ value: 'source', label: 'Source' }, { value: 'preview', label: 'Preview' }, { value: 'split', label: 'Side by side' }]} />}
  </div>;
  const windowActions = <>
    {windowInfo?.canDock && !windowInfo.fixedDock && !windowInfo.tiled && !expanded && <IconButton icon={docked ? 'undock' : 'dock'} size="sm" label={docked ? 'Undock preview' : 'Dock preview'} pressed={docked} onClick={() => windowInfo.setLayout({ docked: !docked, expanded: false })} />}
    {mediaKind && windowInfo?.canDock && <IconButton data-mini-toggle icon="miniplayer" size="sm" label="Open miniplayer" onClick={windowInfo.toggleMini} />}
    <IconButton icon="minimize" size="sm" label="Minimize preview" onClick={toggleMinimized} />
    {!windowInfo?.tiled && <IconButton data-action="expand" icon={expanded ? 'restore' : 'expand'} size="sm" label={expanded ? 'Restore preview size' : 'Expand preview'} title={expanded ? 'Restore preview size' : 'Expand preview to full content area'} pressed={expanded} onClick={toggleExpanded} />}
    {!windowInfo?.tiled && <IconButton icon="close" size="sm" label="Close preview" onClick={close} />}
  </>;
  const approval = approveFolder && approvalTarget && <FolderApproval sessionGrant={sessionGrant} target={approvalTarget} directory={directory} busy={busy} approve={approveFolder} />;
  const paned = windowInfo?.canDock && (docked || expanded);
  useMobileFloatBounds(dialog, !!windowInfo?.canDock && !paned && !minimized && !mini, position);
  const header = !mini && <PaneHeading className="file-preview-header" name={label} inlineActions={!windowInfo?.tiled} onDoubleClick={event => { if (!(event.target as HTMLElement).closest('button,a,input,select,[role="button"]')) toggleExpanded(); }} onPointerDown={startMove} onPointerMove={moveWindow} onPointerUp={stopMove} onPointerCancel={stopMove}
    icon={<FileTypeIcon name={directory ? `${resolvedName ?? label}/` : resolvedName ?? label} />}
    meta={<><SourceBadge session={sessionId} omitVisibleMain={paned && docked && !expanded} />
      {info && <span className="file-preview-info" title={info}>{info}</span>}
      {modified !== undefined && <time className="file-preview-modified" dateTime={new Date(modified).toISOString()} title={fileTimeTitle(modified)}>{fileTime(modified)}</time>}
    </>} actions={<>{navigation && <PreviewStepper label="Message files" item="file" {...navigation} />}{windowActions}</>} />;
  const node = <><dialog ref={dialog} className={`file-preview${list ? ' has-list' : ''}${mini ? ' media-mini' : `${docked ? ' docked' : ''}${expanded ? ' expanded' : ''}`}${minimized ? ' minimized' : ''}${windowInfo?.hidden ? ' tab-hidden' : ''}`} data-media={mediaKind} style={{ left: paned || mini ? undefined : expanded ? 12 : position.left, top: paned || mini ? undefined : position.top, ...(size && !paned && !mini ? { width: size.width, height: size.height } : {}), zIndex: windowInfo?.zIndex ?? 80, '--preview-top': `${position.top}px`, '--preview-left': `${position.left}px` } as React.CSSProperties} onPointerDownCapture={() => windowInfo?.focus()} aria-label={mini ? `Miniplayer: ${resolvedName ?? label}` : 'File preview'} onKeyDown={event => { if (mini && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }} onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}>
    {windowInfo?.tiled ? tileHeader && createPortal(header, tileHeader) : header}
    {!paned && !mini && !minimized && windowInfo?.canDock && EDGES.map(edge => <span key={edge} className="file-preview-resize" data-edge={edge} aria-hidden={edge === 'se' ? undefined : true} {...(edge === 'se' ? { role: 'button', tabIndex: 0, 'aria-label': 'Resize preview', 'aria-description': 'Arrow keys resize; hold Shift for larger steps', onKeyDown: resizeByKey } : {})} onPointerDown={event => startResize(edge, event)} onPointerMove={moveResize} onPointerUp={stopResize} onPointerCancel={stopResize} />)}
    <div className={`file-preview-body${fitted ? ' swipe-ready' : ''}`} onPointerDown={mini ? undefined : pointerDown} onPointerUp={mini ? undefined : pointerUp} onPointerCancel={mini ? undefined : pointerUp}>
      <MediaMiniContext.Provider value={mini ? { restore: windowInfo!.toggleMini, close } : null}><PreviewInfoContext.Provider value={setInfo}><PreviewFitContext.Provider value={reportFit}><PreviewToolbarContext.Provider value={toolbar}>{children}</PreviewToolbarContext.Provider></PreviewFitContext.Provider></PreviewInfoContext.Provider></MediaMiniContext.Provider>
      {changed && !changeDismissed && refresh && <div className="file-preview-callout"><Callout tone="info" action={<><CommandButton size="sm" disabled={busy} onClick={refresh}>Refresh</CommandButton><IconButton icon="close" size="xs" label="Dismiss change notice" onClick={() => dismissChange(true)} /></>}>{resolvedName ?? 'This file'} has changed since you opened it.</Callout></div>}
      {referenceError && <div className="file-preview-callout"><Callout tone="danger">{referenceError}</Callout></div>}
      {retry ? <div className="file-preview-callout"><Callout tone="warn" action={<CommandButton size="sm" disabled={busy} onClick={retry}>Try again</CommandButton>}>{notice || 'The preview could not be loaded.'}{approval}</Callout></div>
        : <>{activeNotice && <div className="file-preview-callout"><Callout tone="info" action={<IconButton icon="close" size="xs" label="Dismiss notice" onClick={() => setDismissedNotice(notice)} />}>{activeNotice}</Callout></div>}{approval && <div className="file-preview-callout"><Callout tone="warn">{approval}</Callout></div>}</>}
    </div>
   {list && <FileList items={navigation!.items!} />}
    {!mini && hasStrip && strip && <div className="filmstrip-area"><FilmstripCaption item={navigation!.items![peek ?? navigation!.index - 1]} /><div ref={filmstrip} className="file-filmstrip" role="list" aria-label="Message files"><FilmstripItems items={navigation!.items!} index={navigation!.index} rail={filmstrip} peek={setPeek} /></div></div>}
    {!mini && <footer className="file-preview-footer" aria-label="Preview controls">
      {hasStrip && <CommandMenu placement="icon" size="sm" side="above" label="Files of this group" title="Show the files below, beside the preview, or not at all" triggerContent={<ActionIcon name="list" />} groups={[{ label: 'Files', entries: ([['strip', 'Filmstrip below'], ['list', 'List beside'], ['off', 'Hidden']] as const).map(([value, label]) => ({ id: value, label, checked: files === value, run: () => { chooseFiles(value); writeFilesView(value); } })) }]} />}
      {comments?.editor}
      {formatControls}{actions}
    </footer>}
  </dialog>
  {!windowInfo && minimized && <div className="preview-tray preview-tray-standalone" role="region" aria-label="Minimized previews"><ul className="preview-tray-list"><li><button type="button" className="preview-tray-restore" title={`Restore ${label}`} onClick={toggleMinimized}><FileTypeIcon name={resolvedName ?? label} /><span>{label}</span></button><IconButton icon="close" size="xs" label={`Close ${label}`} onClick={close} /></li></ul></div>}</>;
  return windowInfo ? node : createPortal(node, document.body);
}
