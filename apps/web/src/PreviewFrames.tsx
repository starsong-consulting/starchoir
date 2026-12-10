import React from 'react';
import { CommandButton, IconButton, Popover, Segmented, Select, toast } from './CommandControls.tsx';
import { FileContext, FileLink } from './FileAttachment.tsx';
import { FilePreviewDialog, PreviewFitContext, PreviewInfoContext, PreviewToolbarContext, PreviewTools, useFilePreviewHost } from './FilePreviewDialog.tsx';
import { FileTypeIcon } from './FileTiles.tsx';
import { FolderLink, parentFolder } from './FolderBrowser.tsx';
import { FrameFile } from './FrameFile.tsx';
import type { MediaEvents } from './MediaPlayer.tsx';
import { VisualModeToggle, type VisualLink } from './AudioVisual.tsx';
import { SafeMarkdown } from './SafeMarkdown.tsx';
import { serverNow } from './server-clock.ts';
import { FileAccessError, fileApi } from './files.ts';
import { canDragFiles, hasFileDrag, readFileDrag, setFileDrag } from './file-drag.ts';
import { imageUrl } from './image-versions.ts';
import { loadArrangement, layoutFileText, saveArrangement, storePopout } from './preview-store.ts';
import { PRESETS, applyPreset, baseName, distinctNames, framePaths, equalizeSplit, fileKind, findFrame, folderOf, frameAt, frameLabel, frameParent, hasParent, insertFrame, isSplit, minimumScale, layoutIdentity, layoutSource, leaves, neighborFrame, nextFrameId, openPath, placeFrame, removeFrame, resizeSplit, resolvePath, rotateFrame, routeTarget, serializeLayout, swapFrames, tileLayout, updateFrame, zoneAt, zoneRect,
  type CompareFrame, type ComparePlayback, type CompareView, type Direction, type Divider, type Edge, type FileFrame, type FileView, type FolderFrame, type Frame, type LeafFrame, type ListFrame, type Preset, type PreviewLayout, type Rect, type Tiling, type LayoutChoices, type Zone } from './preview-layout.ts';

type Session = NonNullable<React.ContextType<typeof FileContext>>;
type Edit = (root: Frame) => Frame;
interface Drop { target: string; zone: Zone; rect: Rect }
interface Composite {
  /** Names of the files in the layout: the file name, or more of the path where files share one. */
  names: ReadonlyMap<string, string>;
  context: Session; root: Frame; base: string; narrow: boolean; tiling: Tiling; active?: string; maximized?: string;
  /** Applies an edit to the tree. `tag` joins the steps of one gesture into a single undo step; `record: false` keeps it out of undo. */
  change: (edit: Edit, options?: { tag?: string; record?: boolean }) => void;
  /** Shows a file in the frame that fits it (or the named one). */
  open: (path: string, target?: string) => void;
  /** Adds a file to the layout: media joins a comparison when there is one, anything else gets a new frame. */
  add: (path: string, beside: string) => void;
  activate: (frame: string, focus?: boolean) => void;
  /** Brings a frame that is about to change into view. */
  reveal: (frame: string) => void;
  maximize: (frame: string) => void;
  grab: (frame: string, event: React.PointerEvent) => void;
  box: () => DOMRect | undefined;
  /** The layout's choice buttons and what was picked so far, keyed by frame id or frame id and take index. */
  choices?: LayoutChoices; picks: ReadonlyMap<string, string>; pick: (key: string, label: string, option: string) => void;
}
const CompositeContext = React.createContext<Composite>(null!);
const join = (folder: string, name: string) => folder.endsWith('/') ? folder + name : `${folder}/${name}`;
const shows = (root: Frame, path: string) => leaves(root).some(frame => frame.type === 'file' ? frame.path === path : frame.type === 'compare' && frame.items.some(item => item.path === path));
const percent = (value: number) => `${Math.round(value * 100000) / 1000}%`;
const place = (rect: Rect): React.CSSProperties => ({ left: percent(rect.x), top: percent(rect.y), width: percent(rect.w), height: percent(rect.h) });
const whole: Rect = { x: 0, y: 0, w: 1, h: 1 };
const typing = (target: EventTarget | null) => !!(target as HTMLElement | null)?.closest?.('input,textarea,select,[contenteditable="true"],.command-popover');

// Frames become tabs when the window itself is narrow, which a docked pane can be on a wide screen.
function useBox(element: React.RefObject<HTMLElement | null>) {
  const [box, setBox] = React.useState(() => ({ width: 0, height: 0, narrow: window.matchMedia?.('(max-width:700px)').matches ?? false }));
  React.useLayoutEffect(() => {
    const node = element.current; if (!node || typeof ResizeObserver !== 'function') return;
    const measure = () => { const width = node.clientWidth, height = node.clientHeight; if (width) setBox(current => current.width === width && current.height === height ? current : { width, height, narrow: width < 560 }); };
    measure(); const observer = new ResizeObserver(measure); observer.observe(node); return () => observer.disconnect();
  }, [element]);
  return box;
}

interface History { root: Frame; past: Frame[]; future: Frame[]; tag?: string }
export function CompositePreview({ context, layout, base, file, close, identity, source, popout }: { context: Session; layout: PreviewLayout; base?: string; /** The layout file's path, when it came from one. */ file?: string; close?: () => void; identity?: string; source?: string; /** Already a browser window of its own. */ popout?: boolean }) {
  const key = identity ?? layoutIdentity(layout, file); const origin = source ?? layoutSource(layout);
  const [stored] = React.useState(() => loadArrangement(context.session, key, origin));
  const [history, setHistory] = React.useState<History>(() => ({ root: stored?.root ?? layout.root, past: [], future: [] }));
  const [maximized, setMaximized] = React.useState(stored ? stored.maximized : layout.maximized);
  const [chosen, setActive] = React.useState<string>(); const [drop, setDrop] = React.useState<Drop>(); const [dragging, setDragging] = React.useState(false);
  const root = history.root; const frames = leaves(root);
  const surface = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { if (surface.current && !surface.current.contains(document.activeElement)) surface.current.focus({ preventScroll: true }); }, []);
  const tiles = React.useRef<HTMLDivElement>(null); const scroller = React.useRef<HTMLDivElement>(null); const box = useBox(scroller); const narrow = box.narrow;
  const tiling = React.useMemo(() => tileLayout(root, box.width || undefined, box.height || undefined), [root, box.width, box.height]);
  // Too many frames for the box: the layout grows past it and scrolls, so no frame shrinks below a usable size.
  const scale = React.useMemo(() => minimumScale(root, tiling, box.width, box.height), [root, tiling, box.width, box.height]);
  const single = frames.some(frame => frame.id === maximized) ? maximized : undefined;
  const active = frames.some(frame => frame.id === chosen) ? chosen! : single ?? frames[0].id;
  const folder = base ?? (folderOf(leaves(layout.root).map(frame => frame.type === 'file' || frame.type === 'folder' ? frame.path : frame.type === 'compare' ? frame.items[0].path : undefined).find(Boolean) || '/') || '/');
  // Frames render in the order they first appeared, never the tree's: reordering DOM nodes would reload embedded pages and reset scrolling.
  const order = React.useRef<string[]>([]);
  order.current = [...order.current.filter(id => frames.some(frame => frame.id === id)), ...frames.map(frame => frame.id).filter(id => !order.current.includes(id))];
  const nodes = React.useRef(new Map<string, HTMLElement>());
  const latest = React.useRef({ root, tiling, narrow, single, active }); latest.current = { root, tiling, narrow, single, active };

  const change = React.useCallback<Composite['change']>((edit, options) => setHistory(current => {
    const next = edit(current.root); if (next === current.root) return current;
    if (options?.record === false) return { ...current, root: next };
    return { root: next, past: options?.tag && options.tag === current.tag ? current.past : [...current.past.slice(-49), current.root], future: [], tag: options?.tag };
  }), []);
  const undo = () => setHistory(current => current.past.length ? { root: current.past.at(-1)!, past: current.past.slice(0, -1), future: [current.root, ...current.future] } : current);
  const redo = () => setHistory(current => current.future.length ? { root: current.future[0], past: [...current.past, current.root], future: current.future.slice(1) } : current);
  const activate = React.useCallback((frame: string, focus?: boolean) => { setActive(frame); if (focus) nodes.current.get(frame)?.focus({ preventScroll: true }); }, []);
  // A hidden frame that is about to change comes forward: the tab on a narrow window, everything when one frame was maximized.
  const reveal = (frame: string) => { setActive(frame); setMaximized(current => current && current !== frame ? undefined : current); };
  const changed = root !== layout.root || single !== layout.maximized;
  React.useEffect(() => { saveArrangement(context.session, key, origin, changed ? { root, maximized: single } : undefined); }, [context.session, key, origin, root, single, changed]);

  const measure = () => { const rect = tiles.current?.getBoundingClientRect(); return rect?.width && rect.height ? rect : undefined; };
  /** The drop zone under a point: a frame's edge or center, or an edge of the whole layout near the border. */
  function dropAt(clientX: number, clientY: number, fallback: EventTarget | null, moving?: string): Drop | undefined {
    const { root: tree, tiling: current, narrow: tabbed, single: only, active: front } = latest.current; const rect = measure();
    // With one frame showing, that frame is the only target.
    if (tabbed || only) return { target: only ?? front, zone: 'center', rect: whole };
    if (!rect) { const target = (fallback as HTMLElement | null)?.closest?.<HTMLElement>('[data-frame-id]')?.dataset.frameId; return target && target !== moving ? { target, zone: 'center', rect: current.frames.get(target) ?? whole } : undefined; }
    const x = (clientX - rect.left) / rect.width, y = (clientY - rect.top) / rect.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    const near = 16; const edge: Edge | undefined = clientX - rect.left < near ? 'left' : rect.right - clientX < near ? 'right' : clientY - rect.top < near ? 'top' : rect.bottom - clientY < near ? 'bottom' : undefined;
    if (edge && isSplit(tree)) { const side = zoneRect(whole, edge); return { target: tree.id, zone: edge, rect: edge === 'left' || edge === 'top' ? { ...side, w: edge === 'left' ? .25 : 1, h: edge === 'top' ? .25 : 1 } : edge === 'right' ? { x: .75, y: 0, w: .25, h: 1 } : { x: 0, y: .75, w: 1, h: .25 } }; }
    const target = frameAt(current, x, y); const frame = target && current.frames.get(target); if (!target || !frame || target === moving) return;
    const zone = zoneAt((x - frame.x) / frame.w, (y - frame.y) / frame.h);
    return { target, zone, rect: zoneRect(frame, zone) };
  }
  /** Starts dragging a frame by its header once the pointer has moved; a plain click still reaches the header's buttons. */
  const grab = React.useCallback((frame: string, event: React.PointerEvent) => {
    const now = latest.current;
    if (now.narrow || now.single || event.button !== 0 || event.pointerType === 'touch' || leaves(now.root).length < 2 || typing(event.target) || (event.target as HTMLElement).closest('.command-segmented,.command-select-trigger')) return;
    const start = { x: event.clientX, y: event.clientY }; let moving = false;
    const move = (next: PointerEvent) => {
      if (!moving) { if (Math.hypot(next.clientX - start.x, next.clientY - start.y) < 6) return; moving = true; setDragging(true); }
      next.preventDefault(); setDrop(dropAt(next.clientX, next.clientY, null, frame));
    };
    const finish = (apply: boolean, next?: PointerEvent) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel); window.removeEventListener('keydown', escape, true);
      if (!moving) return;
      const target = apply && next ? dropAt(next.clientX, next.clientY, null, frame) : undefined;
      setDragging(false); setDrop(undefined);
      if (target) { change(tree => placeFrame(tree, frame, target.target, target.zone)); setActive(frame); }
      // The release would otherwise click whatever the header shows under the pointer.
      const swallow = (click: MouseEvent) => { click.stopPropagation(); click.preventDefault(); };
      window.addEventListener('click', swallow, true); window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    };
    const up = (next: PointerEvent) => finish(true, next); const cancel = () => finish(false);
    const escape = (key: KeyboardEvent) => { if (key.key === 'Escape') { key.preventDefault(); key.stopPropagation(); finish(false); } };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', cancel); window.addEventListener('keydown', escape, true);
  }, [change]);

  // A file dragged from a link, list or folder: embedded pages must not swallow the drag while it is over the layout.
  React.useEffect(() => {
    // A frame's header cancels the drag of its title link: the header drags the frame instead.
    const start = (event: DragEvent) => { if (!event.defaultPrevented && hasFileDrag(event.dataTransfer)) setDragging(true); };
    const end = () => { setDragging(false); setDrop(undefined); };
    document.addEventListener('dragstart', start); document.addEventListener('dragend', end); document.addEventListener('drop', end);
    return () => { document.removeEventListener('dragstart', start); document.removeEventListener('dragend', end); document.removeEventListener('drop', end); };
  }, []);
  function dragOver(event: React.DragEvent) {
    if (!hasFileDrag(event.dataTransfer)) return;
    event.preventDefault(); event.dataTransfer.dropEffect = 'copy';
    const next = dropAt(event.clientX, event.clientY, event.target);
    setDrop(current => current?.target === next?.target && current?.zone === next?.zone ? current : next);
  }
  function dropFile(event: React.DragEvent) {
    const dragged = readFileDrag(event.dataTransfer); if (!dragged) return;
    event.preventDefault(); const target = dropAt(event.clientX, event.clientY, event.target); setDrop(undefined); setDragging(false);
    if (dragged.session !== context.session) { toast('That file belongs to another session.', { tone: 'danger' }); return; }
    if (!target) return;
    const path = dragged.path; const frame = findFrame(root, target.target); const id = nextFrameId(root);
    const fresh: FileFrame = { type: 'file', id, path };
    if (target.zone === 'center' && frame?.type === 'file') { change(tree => openPath(tree, frame.id, path)); reveal(frame.id); return; }
    if (target.zone === 'center' && frame?.type === 'compare' && fileKind(path) !== 'document' && frame.items.length < 16) {
      change(tree => updateFrame(tree, frame.id, current => current.type === 'compare' && !current.items.some(item => item.path === path) ? { ...current, items: [...current.items, { path }] } : current)); reveal(frame.id); return;
    }
    change(tree => insertFrame(tree, target.target, target.zone === 'center' ? 'right' : target.zone, fresh)); reveal(id);
  }

  const names = React.useMemo(() => distinctNames(framePaths(root)), [root]);
  const [picks, setPicks] = React.useState<Map<string, { label: string; option: string }>>(new Map());
  const [sending, setSending] = React.useState(false); const [sent, setSent] = React.useState('');
  const pickMap = React.useMemo(() => new Map([...picks].map(([key, value]) => [key, value.option])), [picks]);
  async function sendPicks() {
    const lines = [...picks.values()].map(({ label, option }) => `- ${label}: ${option}`);
    const text = `${layout.choices?.prompt ?? `Choices from the preview layout${layout.title ? ` "${layout.title}"` : ''}:`}\n${lines.join('\n')}`;
    setSending(true); setSent('');
    try {
      for (const kind of ['prompt', 'follow_up'] as const) {
        const response = await fetch('/api/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: crypto.randomUUID(), session: context.session, requestedAt: serverNow(), control: { kind, text } }) });
        const result = await response.json().catch(() => ({})) as { status?: string };
        if (result.status === 'accepted' || result.status === 'invoked') { setSent(`Sent ${lines.length} choices.`); return; }
        if (result.status !== 'rejected_busy') { setSent(`Not sent (${result.status ?? response.status}).`); return; }
      }
      setSent('The session is busy; try again when it is idle.');
    } catch { setSent('Not sent. Check the connection.'); }
    finally { setSending(false); }
  }
  const value: Composite = {
    choices: layout.choices, picks: pickMap,
    pick: (key, label, option) => setPicks(current => { const next = new Map(current); if (next.get(key)?.option === option) next.delete(key); else next.set(key, { label, option }); return next; }),
    names, context, root, narrow, tiling, base: folder, change, activate, reveal, grab, active, maximized: single, box: measure,
    maximize: frame => { setActive(frame); setMaximized(current => current === frame ? undefined : frame); },
    open: (path, target) => {
      const frame = routeTarget(root, path, target), id = nextFrameId(root);
      change(current => frame ? openPath(current, frame, path) : insertFrame(current, leaves(current).at(-1)!.id, 'right', { type: 'file', id, path }));
      reveal(frame ?? id);
    },
    add: (path, beside) => {
      const comparison = fileKind(path) !== 'document' && frames.find((frame): frame is CompareFrame => frame.type === 'compare' && frame.items.length < 16 && (frame.items.every(item => fileKind(item.path) === 'image') === (fileKind(path) === 'image')));
      const id = nextFrameId(root);
      if (comparison) change(current => updateFrame(current, comparison.id, frame => frame.type === 'compare' && !frame.items.some(item => item.path === path) ? { ...frame, items: [...frame.items, { path }] } : frame));
      else change(current => insertFrame(current, beside, 'right', { type: 'file', id, path }));
      reveal(comparison ? comparison.id : id);
    },
  };

  const step = (delta: number) => { const next = frames[(frames.findIndex(frame => frame.id === active) + delta + frames.length) % frames.length].id; setActive(next); if (single) setMaximized(next); nodes.current.get(next)?.focus({ preventScroll: true }); };
  const addBeside = (direction: 'row' | 'column') => { const id = nextFrameId(root); change(tree => insertFrame(tree, active, direction === 'row' ? 'right' : 'bottom', { type: 'file', id })); setActive(id); };
  function keys(event: React.KeyboardEvent) {
    if (typing(event.target)) return;
    const command = event.ctrlKey || event.metaKey;
    if (command && !event.altKey && event.code === 'KeyZ') { event.preventDefault(); event.stopPropagation(); if (event.shiftKey) redo(); else undo(); return; }
    if (!event.altKey && !command && !event.shiftKey) {
      const key = event.key.toLowerCase();
      // E shows the active frame alone, G all frames again, and Left and Right move between frames.
      if (key === 'e' || key === 'g') { event.preventDefault(); event.stopPropagation(); if (key === 'e') value.maximize(active); else setMaximized(undefined); return; }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const delta = event.key === 'ArrowLeft' ? -1 : 1;
        if (narrow || single) { event.preventDefault(); event.stopPropagation(); step(delta); return; }
        const other = neighborFrame(tiling, active, delta < 0 ? 'left' : 'right'); if (other) { event.preventDefault(); event.stopPropagation(); activate(other, true); }
        return;
      }
    }
    if (!event.altKey || command) return;
    const direction = ({ ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as Record<string, Direction>)[event.key];
    const done = () => { event.preventDefault(); event.stopPropagation(); };
    if (direction) {
      done();
      if (narrow || single) { step(direction === 'left' || direction === 'up' ? -1 : 1); return; }
      const other = neighborFrame(tiling, active, direction); if (!other) return;
      if (event.shiftKey) { change(tree => swapFrames(tree, active, other)); nodes.current.get(active)?.focus({ preventScroll: true }); } else activate(other, true);
    } else if (event.code === 'Enter') { done(); value.maximize(active); }
    else if (event.code === 'Backslash') { done(); addBeside('row'); }
    else if (event.code === 'Minus') { done(); addBeside('column'); }
    else if (event.code === 'KeyW' && frames.length > 1) { done(); change(tree => removeFrame(tree, active)); }
  }
  const swipe = React.useRef<{ x: number; y: number; id: number } | undefined>(undefined);
  function swipeStart(event: React.PointerEvent) {
    if (!narrow || event.pointerType !== 'touch' || frames.length < 2 || (event.target as HTMLElement).closest('button,a,input,textarea,select,audio,video,iframe,canvas,[role=slider],[role=button],.audio-visual,.image-zoom-viewport,.compare-overlay,.pdf-viewer-wrap,.format-preview')) return;
    swipe.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
  }
  function swipeEnd(event: React.PointerEvent) {
    const start = swipe.current; swipe.current = undefined; if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
  }

  const current = (): PreviewLayout => ({ title: layout.title, root, maximized: single, ...(layout.choices ? { choices: layout.choices } : {}) });
  async function copy() {
    try { if (!navigator.clipboard?.writeText) throw new Error(); await navigator.clipboard.writeText(serializeLayout(current())); toast('Layout copied. Save it as a .starchoir-preview.json file to reopen it.', { tone: 'success', timeout: 5000 }); }
    catch { toast('Unable to copy the layout.', { tone: 'danger' }); }
  }
  function download() {
    const name = file ? baseName(file) : `${(layout.title ?? 'layout').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'layout'}.starchoir-preview.json`;
    const url = URL.createObjectURL(new Blob([layoutFileText(current())], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = name; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`Saved as ${name}. Put it next to the files it shows, or anywhere: its paths are absolute.`, { tone: 'success', timeout: 6000 });
  }
  function popOut() {
    const address = storePopout({ session: context.session, title: layout.title, root, maximized: single, base: folder, file, identity: key, source: origin, flags: { folderApproval: context.folderApproval, sessionGrant: context.sessionGrant, largeFileReads: context.largeFileReads } });
    const opened = address && window.open(address, '_blank', 'popup,width=1400,height=900');
    if (!opened) { toast('Could not open a browser window. Allow popups for this page and try again.', { tone: 'danger' }); return; }
    close?.();
  }
  function preset(id: Preset) {
    if (id === 'single') { setMaximized(active); return; }
    setMaximized(undefined); change(tree => applyPreset(tree, id, folder));
  }
  const reset = () => { setMaximized(layout.maximized); change(() => layout.root); };
  const choiceTools = layout.choices && <span className="preview-controls preview-choice-send">
    <CommandButton size="sm" variant="primary" disabled={!picks.size || sending || !context.available} onClick={() => void sendPicks()}>{sending ? 'Sending…' : `Send choices${picks.size ? ` (${picks.size})` : ''}`}</CommandButton>
    {sent && <small role="status">{sent}</small>}
  </span>;
  const tools = <div className="preview-controls" role="group" aria-label="Layout">{choiceTools}
    {!narrow && <Popover label="Arrange frames" trigger={props => <IconButton {...props} icon="grid" size="sm" label="Arrange frames" title="Arrange the frames in a preset layout" />}>
      {done => <div className="preview-presets">{PRESETS.map(item => <button key={item.id} type="button" className="preview-preset" title={item.hint} aria-pressed={item.id === 'single' && !!single} onClick={() => { done(); preset(item.id); }}><PresetGlyph id={item.id} /><span>{item.label}</span></button>)}</div>}
    </Popover>}
    <IconButton icon="rewind" size="sm" label="Undo layout change" title="Undo the last layout change (Ctrl+Z)" disabled={!history.past.length} onClick={undo} />
    {single && <CommandButton variant="ghost" size="sm" title="Show all frames again (Alt+Enter)" onClick={() => setMaximized(undefined)}>Show all frames</CommandButton>}
    <Popover label="Save layout" trigger={props => <IconButton {...props} icon="download" size="sm" label="Save layout" title="Save or copy this layout" />}>
      {done => <div className="preview-copy-menu">
        <CommandButton variant="ghost" size="sm" onClick={() => { done(); download(); }}>Download as a .starchoir-preview.json file</CommandButton>
        <CommandButton variant="ghost" size="sm" onClick={() => { done(); void copy(); }}>Copy layout as JSON</CommandButton>
        <CommandButton variant="ghost" size="sm" disabled={!changed} onClick={() => { done(); reset(); }}>Reset to the original layout</CommandButton>
      </div>}
    </Popover>
    {!popout && !narrow && <IconButton icon="open" size="sm" label="Open in a browser window" title="Move this layout to a browser window of its own" onClick={popOut} />}
  </div>;
  const byId = new Map(frames.map(frame => [frame.id, frame]));
  const hidden = (frame: string) => narrow ? frame !== active : !!single && frame !== single;
  // Several viewers share this window, so none of them reports its file's details to the header.
  return <FileContext.Provider value={context}><PreviewInfoContext.Provider value={undefined}><CompositeContext.Provider value={value}>
    <PreviewTools>{tools}</PreviewTools>
    <div ref={surface} tabIndex={-1} className="preview-composite" data-narrow={narrow || undefined} data-single={single ? '' : undefined} data-dragging={dragging || undefined} onKeyDown={keys}>
      {narrow && frames.length > 1 && <div className="preview-frame-tabs" role="tablist" aria-label="Frames">{frames.map(frame => <button key={frame.id} type="button" role="tab" aria-selected={frame.id === active} title={frameLabel(frame, names)} onClick={() => activate(frame.id)}><FileTypeIcon name={frame.type === 'folder' ? `${frame.path}/` : frame.type === 'file' && frame.path ? frame.path : frameLabel(frame)} /><span>{frameLabel(frame, names)}</span></button>)}</div>}
      <div ref={scroller} className="preview-tiles-scroll" data-scrolls={!narrow && (scale.x > 1 || scale.y > 1) || undefined}>
      <div ref={tiles} className="preview-tiles" style={!narrow && !single && (scale.x > 1 || scale.y > 1) ? { width: `${scale.x * 100}%`, height: `${scale.y * 100}%`, flex: 'none' } : undefined} onDragOver={dragOver} onDrop={dropFile} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(undefined); }} onPointerDown={swipeStart} onPointerUp={swipeEnd} onPointerCancel={() => { swipe.current = undefined; }}>
        {order.current.map(id => { const frame = byId.get(id)!; const full = narrow || single === id; return <FrameSlot key={id} frame={frame} rect={full ? whole : tiling.frames.get(id) ?? whole} hidden={hidden(id)} register={nodes.current} />; })}
        {!narrow && !single && tiling.dividers.map(divider => <DividerView key={`${divider.split}:${divider.index}`} divider={divider} />)}
        {drop && <div className="preview-drop-zone" data-zone={drop.zone} style={place(drop.rect)} />}
      </div>
      </div>
    </div>
  </CompositeContext.Provider></PreviewInfoContext.Provider></FileContext.Provider>;
}

const glyphs: Record<Preset, [number, number, number, number][]> = {
  'single': [[1, 1, 18, 12]], 'columns-2': [[1, 1, 8.5, 12], [10.5, 1, 8.5, 12]], 'rows-2': [[1, 1, 18, 5.5], [1, 7.5, 18, 5.5]],
  'columns-3': [[1, 1, 5.3, 12], [7.3, 1, 5.4, 12], [13.7, 1, 5.3, 12]], 'grid-4': [[1, 1, 8.5, 5.5], [10.5, 1, 8.5, 5.5], [1, 7.5, 8.5, 5.5], [10.5, 7.5, 8.5, 5.5]],
  'media-text': [[1, 1, 11, 12], [13, 1, 6, 12]], 'list-viewer': [[1, 1, 5, 12], [7, 1, 12, 12]],
};
function PresetGlyph({ id }: { id: Preset }) {
  return <svg className="preview-preset-glyph" viewBox="0 0 20 14" aria-hidden="true">{glyphs[id].map(([x, y, width, height], index) => <rect key={index} x={x} y={y} width={width} height={height} rx="1" />)}</svg>;
}

/** Opens a composite preview in a window of its own, for layouts composed in the browser. */
export function CompositeWindow({ context, layout, close }: { context: Session; layout: PreviewLayout; close: () => void }) {
  return <FilePreviewDialog sessionId={context.session} reopen={{ kind: 'layout', path: serializeLayout(layout) }} label={layout.title ?? 'Layout'} busy={false} downloadable={false} download={() => {}} close={close} notice=""><CompositePreview context={context} layout={layout} close={close} /></FilePreviewDialog>;
}
export function openComposite(host: NonNullable<ReturnType<typeof useFilePreviewHost>>, context: Session, layout: PreviewLayout) {
  const owner = {};
  host.present(owner, <CompositeWindow context={context} layout={layout} close={() => host.dismiss(owner)} />, () => {});
}

function DividerView({ divider }: { divider: Divider }) {
  const { change, box } = React.useContext(CompositeContext); const row = divider.direction === 'row';
  const drag = React.useRef<{ id: number; at: number; pixels: number; shares: number[]; tag: string } | undefined>(undefined);
  // A frame keeps room for its header and a few lines, however far a divider is pushed.
  const floor = (pixels: number) => Math.min(.4, (row ? 140 : 90) / Math.max(1, pixels));
  const pixels = () => { const rect = box(); return divider.extent * (rect ? row ? rect.width : rect.height : row ? 1100 : 700); };
  const nudge = (delta: number, tag?: string) => change(tree => resizeSplit(tree, divider.split, divider.index, divider.shares, delta, floor(pixels())), { tag });
  function down(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    drag.current = { id: event.pointerId, at: row ? event.clientX : event.clientY, pixels: pixels(), shares: divider.shares, tag: `resize:${divider.split}:${divider.index}:${event.timeStamp}` };
    event.currentTarget.setPointerCapture?.(event.pointerId); event.preventDefault();
  }
  function move(event: React.PointerEvent<HTMLDivElement>) {
    const start = drag.current; if (!start || start.id !== event.pointerId) return;
    const delta = ((row ? event.clientX : event.clientY) - start.at) / Math.max(1, start.pixels);
    change(tree => resizeSplit(tree, divider.split, divider.index, start.shares, delta, floor(start.pixels)), { tag: start.tag });
  }
  function up(event: React.PointerEvent<HTMLDivElement>) { if (drag.current?.id !== event.pointerId) return; drag.current = undefined; if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }
  function keys(event: React.KeyboardEvent) {
    const amount = event.shiftKey ? .1 : .02; const tag = `resize-keys:${divider.split}:${divider.index}`;
    const delta = event.key === (row ? 'ArrowLeft' : 'ArrowUp') ? -amount : event.key === (row ? 'ArrowRight' : 'ArrowDown') ? amount : event.key === 'Home' ? -1 : event.key === 'End' ? 1 : 0;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (delta) { event.preventDefault(); event.stopPropagation(); nudge(delta, tag); }
    else if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); change(tree => equalizeSplit(tree, divider.split)); }
  }
  const before = divider.shares.slice(0, divider.index + 1).reduce((sum, share) => sum + share, 0);
  return <div className="preview-divider" data-direction={divider.direction} role="separator" tabIndex={0} aria-orientation={row ? 'vertical' : 'horizontal'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(before * 100)}
    aria-label={row ? 'Resize the frames on either side' : 'Resize the frames above and below'} title="Drag to resize. Double-click to make the frames equal."
    style={row ? { left: percent(divider.rect.x), top: percent(divider.rect.y), height: percent(divider.rect.h) } : { left: percent(divider.rect.x), top: percent(divider.rect.y), width: percent(divider.rect.w) }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => change(tree => equalizeSplit(tree, divider.split))} onKeyDown={keys} />;
}

const FrameSlotContext = React.createContext<{ rect: Rect; hidden: boolean; register: Map<string, HTMLElement> }>(null!);
/** One frame's place in the layout. The frame itself never remounts: moving, splitting and resizing only change this placement. */
function FrameSlot({ frame, rect, hidden, register }: { frame: LeafFrame; rect: Rect; hidden: boolean; register: Map<string, HTMLElement> }) {
  const slot = React.useMemo(() => ({ rect, hidden, register }), [rect, hidden, register]);
  return <FrameSlotContext.Provider value={slot}>
    {frame.type === 'file' ? <FileFrameView frame={frame} /> : frame.type === 'compare' ? <CompareFrameView frame={frame} /> : frame.type === 'list' ? <ListFrameView frame={frame} /> : frame.type === 'folder' ? <FolderFrameView frame={frame} />
      : <FrameShell frame={frame} title={frame.title ?? 'Note'}><SafeMarkdown text={frame.text} /></FrameShell>}
  </FrameSlotContext.Provider>;
}

const arrows: [Direction, string][] = [['left', 'Move left'], ['right', 'Move right'], ['up', 'Move up'], ['down', 'Move down']];
function FrameShell({ frame, title, tools, bare, children, onKeyDown }: React.PropsWithChildren<{ frame: LeafFrame; title: React.ReactNode; tools?: React.ReactNode; /** The body brings its own padding and scrolling. */ bare?: boolean; onKeyDown?: React.KeyboardEventHandler }>) {
  const { names, root, change, narrow, tiling, active, maximized, activate, maximize, grab } = React.useContext(CompositeContext);
  const { rect, hidden, register } = React.useContext(FrameSlotContext);
  const [toolbar, setToolbar] = React.useState<HTMLElement | null>(null);
  const several = hasParent(root, frame.id); const parent = frameParent(root, frame.id);
  const empty = (): FileFrame => ({ type: 'file', id: nextFrameId(root) });
  const option = (label: string, run: () => void, enabled = true) => <CommandButton variant="ghost" size="sm" disabled={!enabled} onClick={run}>{label}</CommandButton>;
  const attach = React.useCallback((node: HTMLElement | null) => { if (node) register.set(frame.id, node); else register.delete(frame.id); }, [register, frame.id]);
  const full = maximized === frame.id;
  return <section ref={attach} className="preview-frame" data-frame={frame.type} data-frame-id={frame.id} data-active={active === frame.id || undefined} data-hidden={hidden || undefined} data-flow={parent?.type === 'column' && !narrow && !full ? 'row' : undefined}
    aria-label={frameLabel(frame, names)} tabIndex={-1} style={place(rect)} onFocus={() => activate(frame.id)} onPointerDownCapture={() => activate(frame.id)} onKeyDown={onKeyDown}>
    <header className="preview-frame-header" onPointerDown={event => grab(frame.id, event)} onDragStart={event => event.preventDefault()} onDoubleClick={event => { if (several && !narrow && !(event.target as HTMLElement).closest('button,a,input,select,[role=button],[role=radio]')) maximize(frame.id); }}>
      <span className="preview-frame-title">{title}</span>{tools}
      <span className="preview-controls preview-frame-actions">
        {several && !narrow && <IconButton icon={full ? 'restore' : 'expand'} size="xs" label={full ? 'Restore frame' : 'Maximize frame'} title={full ? 'Show all frames again (Alt+Enter, or double-click the header)' : 'Maximize this frame (Alt+Enter, or double-click the header)'} pressed={full} onClick={() => maximize(frame.id)} />}
        <Popover label="Frame options" align="end" trigger={props => <IconButton {...props} icon="more" size="xs" label="Frame options" />}>
          {done => { const act = (edit: Edit) => () => { done(); change(edit); }; return <div className="preview-copy-menu">
            {option('Add frame beside', act(current => insertFrame(current, frame.id, 'right', empty())))}
            {option('Add frame below', act(current => insertFrame(current, frame.id, 'bottom', empty())))}
            {!narrow && !maximized && arrows.map(([direction, label]) => { const other = neighborFrame(tiling, frame.id, direction); return <React.Fragment key={direction}>{option(label, act(current => other ? swapFrames(current, frame.id, other) : current), !!other)}</React.Fragment>; })}
            {!narrow && option('Switch rows and columns', act(current => rotateFrame(current, frame.id)), several)}
            {option('Remove frame', act(current => removeFrame(current, frame.id)), several)}
          </div>; }}
        </Popover>
        {several && <IconButton icon="close" size="xs" label="Close frame" title="Close this frame (Alt+W). Undo brings it back." onClick={() => change(current => removeFrame(current, frame.id))} />}
      </span>
    </header>
    <div className={`preview-frame-body${bare ? '' : ' file-preview-body'}`}><PreviewFitContext.Provider value={undefined}><PreviewToolbarContext.Provider value={toolbar}>{children}</PreviewToolbarContext.Provider></PreviewFitContext.Provider></div>
    <footer ref={setToolbar} className="preview-frame-tools preview-format-commands" role="group" aria-label="View controls" />
  </section>;
}

function FileFrameView({ frame }: { frame: FileFrame }) {
  const { change, base, names } = React.useContext(CompositeContext); const [typed, setTyped] = React.useState('');
  const path = frame.path; const id = frame.id;
  const setView = React.useCallback((view: FileView) => change(root => updateFrame(root, id, current => current.type === 'file' ? { ...current, view } : current), { record: false }), [change, id]);
  if (path) return <FrameShell frame={frame} title={<FileLink path={path}>{frame.title ?? names.get(path) ?? baseName(path)}</FileLink>}>
    <FrameFile key={path} path={path} view={frame.view} onView={setView} />
    <ItemFooter caption={frame.caption} documentPath={path} pickKey={frame.id} label={frame.title ?? names.get(path) ?? baseName(path)} />
  </FrameShell>;
  const browse = (folder: string) => change(root => updateFrame(root, frame.id, () => ({ type: 'folder', id: frame.id, path: folder })));
  function submit(event: React.FormEvent) {
    event.preventDefault(); const text = typed.trim(); if (!text) return;
    const target = resolvePath(text, base);
    if (/[\\/]$/.test(text)) browse(target || '/'); else change(root => openPath(root, frame.id, target));
  }
  return <FrameShell frame={frame} bare title={frame.title ?? 'Empty frame'}>
    <form className="preview-frame-message" onSubmit={submit}>
      <p>Drop a file here, pick one from a list or folder frame, or type a path. End a folder path with a slash.</p>
      <input className="command-field" aria-label="Path to a file or folder" placeholder="Path to a file or folder" value={typed} onChange={event => setTyped(event.target.value)} />
      <span className="preview-controls"><CommandButton size="sm" type="submit" disabled={!typed.trim()}>Open</CommandButton><CommandButton size="sm" variant="ghost" onClick={() => browse(base || '/')}>Browse files</CommandButton></span>
    </form>
  </FrameShell>;
}

/** Two pictures over each other: a swipe line that reveals one beside the other, or one faded over the other. */
function ImageOverlay({ items, labels, mode }: { items: string[]; labels: string[]; mode: 'swipe' | 'onion' }) {
  const [position, setPosition] = React.useState(50); const stage = React.useRef<HTMLDivElement>(null);
  function drag(event: React.PointerEvent) {
    if (mode !== 'swipe' || event.pointerType === 'mouse' && !(event.buttons & 1)) return;
    const rect = stage.current?.getBoundingClientRect(); if (rect?.width) setPosition(Math.max(0, Math.min(100, (event.clientX - rect.left) / rect.width * 100)));
  }
  return <div className="compare-overlay" data-mode={mode}>
    <div ref={stage} className="compare-overlay-stage" style={{ '--position': `${position}%` } as React.CSSProperties} onPointerDown={event => { event.currentTarget.setPointerCapture?.(event.pointerId); drag(event); }} onPointerMove={drag}>
      <img src={items[0]} alt={labels[0]} draggable={false} />
      <img src={items[1]} alt={labels[1]} draggable={false} style={mode === 'swipe' ? { clipPath: `inset(0 0 0 ${position}%)` } : { opacity: position / 100 }} />
      {mode === 'swipe' && <span className="compare-overlay-line" aria-hidden="true" />}
    </div>
    <label className="compare-overlay-range"><span title={labels[0]}>{labels[0]}</span><input type="range" min={0} max={100} value={position} aria-label={mode === 'swipe' ? 'Swipe position' : 'Opacity of the second picture'} onChange={event => setPosition(Number(event.target.value))} /><span title={labels[1]}>{labels[1]}</span></label>
  </div>;
}

const playbackLabels: Record<ComparePlayback, string> = { solo: 'One at a time', sync: 'Same position', together: 'Play together', free: 'Independent' };
function CompareFrameView({ frame }: { frame: CompareFrame }) {
  const { change, narrow, context, names } = React.useContext(CompositeContext);
  const audio = frame.items.every(item => fileKind(item.path) === 'audio'); const pictures = frame.items.every(item => fileKind(item.path) === 'image');
  const overlay = pictures && frame.items.length === 2;
  const [picked, setView] = React.useState<CompareView>(() => narrow ? 'single' : frame.view ?? (frame.items.length > 4 ? 'single' : 'grid'));
  const view = (picked === 'swipe' || picked === 'onion') && !overlay ? 'grid' : picked;
  const playback = frame.playback ?? (audio ? 'solo' : 'together');
  const [chosen, setChosen] = React.useState(0); const active = Math.min(chosen, frame.items.length - 1);
  const state = React.useRef({ active, playback }); state.current = { active, playback };
  const players = React.useRef(new Map<number, HTMLMediaElement>()); const [, registered] = React.useReducer((count: number) => count + 1, 0);
  // Waveforms share one time scale, the longest take's, so the same moment sits at the same place in each.
  const [durations, setDurations] = React.useState<Record<string, number>>({});
  const span = Math.max(0, ...frame.items.map(item => durations[item.path] ?? 0));
  // Following a seek seeks the others, which report it too; a player moved by us is left alone for a moment.
  const moved = React.useRef(new WeakMap<HTMLMediaElement, number>());
  const edit = (next: Partial<CompareFrame>, record = true) => change(root => updateFrame(root, frame.id, current => ({ ...current, ...next } as Frame)), { record });
  const others = (player: HTMLMediaElement) => [...players.current.values()].filter(other => other !== player);
  const seek = (player: HTMLMediaElement, time: number) => { if (Number.isFinite(time) && Math.abs(player.currentTime - time) > .25) { moved.current.set(player, Date.now()); player.currentTime = time; } };
  const start = (player: HTMLMediaElement) => { void player.play()?.catch(() => {}); };
  React.useEffect(() => { for (const [index, player] of players.current) player.muted = playback === 'together' && index !== active; }, [playback, active, frame.items.length]);
  function register(index: number, player: HTMLMediaElement | null) {
    registered();
    if (!player) { players.current.delete(index); return; }
    players.current.set(index, player); player.muted = state.current.playback === 'together' && index !== state.current.active;
  }
  function select(index: number) {
    const from = players.current.get(state.current.active), to = players.current.get(index);
    state.current.active = index; setChosen(index);
    if (!from || !to || from === to || playback === 'together' || playback === 'free') return;
    const playing = !from.paused;
    if (playback === 'sync') seek(to, from.currentTime);
    from.pause(); if (playing) start(to);
  }
  function events(index: number): MediaEvents {
    return {
      onPlay: event => {
        const player = event.currentTarget; const mode = state.current.playback;
        if (mode === 'together') { for (const other of others(player)) if (other.paused && !other.ended) { seek(other, player.currentTime); start(other); } return; }
        if (mode === 'free') return;
        for (const other of others(player)) if (!other.paused) { if (mode === 'sync') seek(player, other.currentTime); other.pause(); }
        state.current.active = index; setChosen(index);
      },
      onPause: event => { const player = event.currentTarget; if (state.current.playback === 'together' && !player.ended) for (const other of others(player)) if (!other.paused) other.pause(); },
      onSeeked: event => {
        const player = event.currentTarget; if (state.current.playback !== 'together' || Date.now() - (moved.current.get(player) ?? 0) < 1500) return;
        for (const other of others(player)) seek(other, player.currentTime);
      },
    };
  }
  function link(index: number): VisualLink {
    const path = frame.items[index].path; const sync = playback === 'sync';
    return {
      sharedControls: true, span, duration: seconds => setDurations(current => current[path] === seconds ? current : { ...current, [path]: seconds }),
      // With "Same position" every waveform follows the selected take, and a seek on any of them moves all.
      lead: sync ? players.current.get(active) : undefined,
      seek: sync ? time => { for (const player of players.current.values()) player.currentTime = Math.min(time, player.duration || time); } : undefined,
    };
  }
  function keys(event: React.KeyboardEvent) {
    const index = Number(event.key) - 1;
    if (event.altKey || event.ctrlKey || event.metaKey || !Number.isInteger(index) || index < 0 || index >= frame.items.length || typing(event.target)) return;
    event.preventDefault(); event.stopPropagation(); select(index);
  }
  const remove = (index: number) => { if (index < active) setChosen(active - 1); edit({ items: frame.items.filter((_, at) => at !== index) }); };
  const label = (index: number) => frame.items[index].title ?? names.get(frame.items[index].path) ?? baseName(frame.items[index].path);
  const modes: ComparePlayback[] = audio ? ['solo', 'sync', 'free'] : ['together', 'solo', 'sync', 'free'];
  const views: { value: CompareView; label: string; title?: string }[] = [{ value: 'grid', label: 'Side by side' }, { value: 'single', label: 'Single' }, ...(overlay ? [{ value: 'swipe' as const, label: 'Swipe', title: 'One picture over the other, with a line to drag between them' }, { value: 'onion' as const, label: 'Onion skin', title: 'The second picture faded over the first' }] : [])];
  const tools = <span className="preview-controls">
    {audio && <VisualModeToggle />}
    {!pictures && <Select size="sm" variant="ghost" aria-label="Playback" title="How the takes play: one at a time, switching at the same position, together, or independently" value={playback} onChange={event => edit({ playback: event.target.value as ComparePlayback }, false)}>{modes.map(mode => <option key={mode} value={mode}>{playbackLabels[mode]}</option>)}</Select>}
    <Segmented size="sm" label="Comparison view" value={view} onChange={next => { setView(next); edit({ view: next }, false); }} options={views} />
  </span>;
  const take = (index: number) => <button type="button" className="compare-take" aria-pressed={index === active} title={frame.items[index].path} onClick={() => select(index)}><span className="compare-index">{index + 1}</span><span>{label(index)}</span></button>;
  return <FrameShell frame={frame} bare title={frame.title ?? 'Comparison'} tools={tools} onKeyDown={keys}>
    <div className="compare" data-view={view} data-kind={pictures ? 'image' : audio ? 'audio' : 'video'}>
      {view === 'single' && <div className="compare-picker" role="group" aria-label="Takes">{frame.items.map((item, index) => <React.Fragment key={`${index}:${item.path}`}>{take(index)}</React.Fragment>)}</div>}
      {view === 'swipe' || view === 'onion' ? <ImageOverlay mode={view} items={frame.items.map(item => imageUrl(context.session, item.path, null))} labels={frame.items.map((_, index) => label(index))} />
        // Takes show their viewer without its own controls: the comparison's header holds the shared ones.
        : <div className="compare-grid"><PreviewToolbarContext.Provider value={null}>{frame.items.map((item, index) => <div key={`${index}:${item.path}`} className="compare-item" data-active={index === active || undefined}>
          <div className="compare-item-header">{take(index)}{frame.items.length > 1 && <IconButton icon="close" size="xs" label={`Remove ${label(index)} from the comparison`} onClick={() => remove(index)} />}</div>
          <FrameFile path={item.path} element={player => register(index, player)} events={events(index)} link={audio ? link(index) : undefined} />
          <ItemFooter caption={item.caption} documentPath={item.path} pickKey={`${frame.id}#${index}`} label={label(index)} />
        </div>)}</PreviewToolbarContext.Provider></div>}
    </div>
  </FrameShell>;
}

/** A caption and, when the layout asks for choices, the choice buttons under a file or comparison take. */
function ItemFooter({ caption, documentPath, pickKey, label }: { caption?: string; documentPath: string; pickKey: string; label: string }) {
  const { choices, picks, pick } = React.useContext(CompositeContext);
  if (!caption && !choices) return null;
  const current = picks.get(pickKey);
  return <div className="preview-item-footer">
    {caption && <div className="preview-caption"><SafeMarkdown text={caption} documentPath={documentPath} /></div>}
    {choices && <div className="preview-choices" role="group" aria-label={`Choice for ${label}`}>{choices.options.map(option => <button key={option} type="button" className="preview-choice" aria-pressed={current === option} onClick={() => pick(pickKey, label, option)}>{option}</button>)}</div>}
  </div>;
}
function Entries({ children }: React.PropsWithChildren) { return <ul className="preview-frame-entries">{children}</ul>; }
function ListFrameView({ frame }: { frame: ListFrame }) {
  const { root, change, open, reveal, context, names } = React.useContext(CompositeContext);
  const files = new Map(leaves(root).flatMap(item => item.type === 'file' ? [[item.id, item.path] as const] : []));
  return <FrameShell frame={frame} bare title={frame.title ?? 'Files'}><Entries>{frame.items.map((item, index) => {
    const targets = Object.entries(item.open ?? {});
    const current = targets.length ? targets.every(([id, path]) => files.get(id) === path) : !!item.path && shows(root, item.path);
    const name = item.title ?? (item.path && names.get(item.path)) ?? baseName(item.path ?? targets[0]?.[1] ?? `Item ${index + 1}`);
    const load = () => { if (targets.length) { change(now => targets.reduce((next, [id, path]) => openPath(next, id, path), now)); reveal(targets[0][0]); } if (item.path) open(item.path, frame.target); };
    const dragged = item.path ?? targets[0]?.[1];
    return <li key={index} draggable={!!dragged && canDragFiles() || undefined} onDragStart={event => dragged && setFileDrag(event.dataTransfer, context.session, dragged)}><button type="button" aria-current={current || undefined} title={item.path ?? name} onClick={load}><FileTypeIcon name={item.path ?? targets[0]?.[1] ?? name} /><span>{name}</span></button></li>;
  })}</Entries></FrameShell>;
}

type Entry = { name: string; kind: 'file' | 'folder' };
function FolderFrameView({ frame }: { frame: FolderFrame }) {
  const { context, root, change, open, add } = React.useContext(CompositeContext); const { session, available } = context;
  const folder = frame.path; const [revision, refresh] = React.useReducer((count: number) => count + 1, 0);
  const [listing, setListing] = React.useState<{ key: string; entries: Entry[]; busy: boolean; error?: string; denied?: boolean }>();
  const key = JSON.stringify([session, folder, revision, available]);
  React.useEffect(() => {
    if (!available) { setListing({ key, entries: [], busy: false, error: 'The session is not connected.' }); return; }
    const controller = new AbortController(); const signal = controller.signal; setListing({ key, entries: [], busy: true });
    void (async () => {
      let entries: Entry[] = [];
      for (;;) {
        const result = await fileApi(session, { kind: 'list_folder', path: folder, offset: entries.length }, signal); if (signal.aborted) return;
        const page = result.entries ?? []; entries = entries.concat(page); setListing({ key, entries, busy: !!result.more });
        if (!result.more) return; if (!page.length) throw Error('Folder listing did not advance.');
      }
    })().catch(error => { if (!signal.aborted) setListing({ key, entries: [], busy: false, error: (error as Error).message || 'Folder unavailable.', denied: error instanceof FileAccessError && error.code === 'denied' }); });
    return () => controller.abort();
  }, [session, folder, key, available]);
  const go = (path: string) => change(now => updateFrame(now, frame.id, current => current.type === 'folder' ? { ...current, path } : current));
  const shown = listing?.key === key ? listing : undefined; const parent = parentFolder(folder);
  const tools = <span className="preview-controls">
    <IconButton icon="parent-folder" size="xs" label="Up" title={parent ? `Parent folder (${parent})` : 'Already at the top'} disabled={!parent} onClick={() => parent && go(parent)} />
    <IconButton icon="reload" size="xs" label="Refresh folder" onClick={refresh} />
  </span>;
  return <FrameShell frame={frame} bare title={<span title={folder}>{frame.title ?? `${baseName(folder)}/`}</span>} tools={tools}>
    {shown?.error ? <div className="preview-frame-message"><p>{shown.error}</p>{shown.denied && <FolderLink path={folder}>Open {baseName(folder)}/ to approve it</FolderLink>}</div>
      : <Entries>{shown?.entries.map(entry => { const path = join(folder, entry.name); return <li key={entry.name} draggable={entry.kind === 'file' && canDragFiles() || undefined} onDragStart={event => entry.kind === 'file' && setFileDrag(event.dataTransfer, session, path)}>{entry.kind === 'folder'
        ? <button type="button" title={path} onClick={() => go(path)}><FileTypeIcon name={`${entry.name}/`} /><span>{entry.name}</span></button>
        : <><button type="button" aria-current={shows(root, path) || undefined} title={path} onClick={() => open(path, frame.target)}><FileTypeIcon name={entry.name} /><span>{entry.name}</span></button><IconButton icon="new" size="xs" label={`Add ${entry.name} to the layout`} onClick={() => add(path, frame.id)} /></>}</li>; })}</Entries>}
    {(!shown || shown.busy) && <p role="status">Loading folder...</p>}{shown && !shown.busy && !shown.error && !shown.entries.length && <p>This folder is empty.</p>}
  </FrameShell>;
}
