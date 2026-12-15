import React from 'react';
import { observeMiniArea } from './media-mini-bounds.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { FileTypeIcon } from './FileTiles.tsx';
import { CommandMenu, type MenuGroup } from './CommandMenu.tsx';
import { Chip, IconButton, StatusDot, tabId, tabPanelId, Tabs } from './CommandControls.tsx';
import { SESSION_DRAG, hasSessionDrag } from './thread-sidebar.ts';
import { labelVars } from './session-labels.ts';
import { PaneHeading, PaneHeadingActionsTarget } from './PaneHeading.tsx';
import { LabelPill } from './SessionLabels.tsx';
import { workspaceRoute, writeTabWorkspace, type SavedPreview, type TabWorkspace } from './workspace-memory.ts';
import { activateView, activeView, applyPlacement, arrangeViews, equalizeSplits, type Arrangement, placeTab, placeView, projectWorkspace, removeView, replaceViewInSlot, resizeSplit, tile, tileFor, tiles, type Bounds, type Divider, type Placement, type PlacementRequest, type Tile, type WorkspaceLayout } from './workspace-layout.ts';

export const WorkspaceHeaderContext = React.createContext<HTMLElement | null>(null);
export const WorkspaceTabbedHeader = React.createContext(false);
/** A phone-sized pane: its header keeps only the actions menu and Close. */
export const WorkspaceCompact = React.createContext(false);
export const WorkspaceViewVisible = React.createContext(true);
/** What the "open or arrange" menu offers this pane. A phone header has no room for that menu, so its actions menu carries the entries. */
const NO_GROUPS: MenuGroup[] = [];
export const WorkspacePaneMenu = React.createContext<MenuGroup[]>([]);
/** With tabs, the conversation's own button bar takes the session actions; it registers its slot here. */
export const SessionActionsSlot = React.createContext<((node: HTMLElement | null) => void) | undefined>(undefined);
export function SessionActionsHere() { const set = React.useContext(SessionActionsSlot); return set ? <div className="conversation-actions command-bar" ref={set} /> : null; }
export const WorkspacePaneBody = React.createContext<HTMLDivElement | null>(null);
const WorkspaceNoticeTarget = React.createContext<React.Ref<HTMLDivElement> | undefined>(undefined);

/** The path segment each thread tab shows: the root, unless another tab has the same title, then the first segment where their paths part. */
export function threadTabContext(tabs: Pick<WorkspaceView, 'id' | 'title' | 'threadPath'>[]) {
  const shown = new Map<string, string>();
  for (const tab of tabs) {
    const path = tab.threadPath; if (!path?.length) continue;
    const twins = tabs.filter(other => other !== tab && other.title === tab.title);
    const index = twins.length ? path.findIndex((segment, at) => twins.every(other => other.threadPath?.[at] !== segment)) : 0;
    shown.set(tab.id, path[index < 0 ? path.length - 1 : index]);
  }
  return shown;
}

export function WorkspaceNotices() {
  const target = React.useContext(WorkspaceNoticeTarget);
  return target ? <div className="workspace-pane-notices" ref={target} /> : null;
}
const VIEW_DRAG = 'application/x-starchoir-workspace-view';
const MIN_PHONE_WIDTH = 700;
const splitDirections = ['left', 'right', 'above', 'below'] as const;
export const sessionDestinations = [
  { where: 'tab', label: 'New tab in this pane', icon: 'open-tab' }, ...splitDirections.map(where => ({ where, label: `Split ${where}`, icon: `open-split-${where}` as const })),
  { where: 'window', label: 'New browser window', icon: 'open-window' },
] as const;
export type SessionDestination = typeof sessionDestinations[number]['where'];
export type PreviewPlacement = 'tab' | 'split' | 'float';

export interface PaneOrganization {
  project?: { name: string; path: string };
  label?: { name: string; color: string };
}

export interface WorkspaceView {
  id: string;
  title: string;
  rename?: () => void;
  /** The titles above a thread, root first. Its tab shows the root above the title, or the first one that tells it apart from a same-named tab. */
  threadPath?: string[];
  kind: 'session' | 'thread' | 'file' | 'board';
  /** Conversation state, shown as the status dot on the pane tab. */
  activity?: { kind: string; label?: string };
  body: React.ReactNode;
  header?: React.ReactNode;
  organization?: PaneOrganization;
  placement?: PlacementRequest;
  preview?: SavedPreview;
  parked?: boolean;
  floating?: boolean;
  fileAsTab?: boolean;
  mini?: boolean;
  expanded?: boolean;
  setExpanded?: (expanded: boolean) => void;
  close?: () => void;
  /** Open this view in a browser window of its own; false when the browser blocked it. The pane then closes here. */
  popOut?: () => boolean;
  /** In a popped-out window: hand this view back to the window that opened it. */
  popIn?: () => void;
}

export interface WorkspaceArrangement { id: number; mode: Arrangement | 'equalize-columns' | 'equalize-rows'; family?: { parent: string; threads: string[] } }

/** Closes one view as its own Close control would, for a conversation that ended. A new object is a new request. */
export interface WorkspaceCloseRequest { view: string }
export interface WorkspaceFocusRequest {
  view: string;
  placement?: WorkspaceView['placement'];
  slot?: { from: string; to: string };
}

function reconcile(root: WorkspaceLayout, views: WorkspaceView[], focused: string): WorkspaceLayout {
  const known = new Set(views.map(view => view.id));
  let next = root;
  for (const id of tiles(root).flatMap(group => group.views)) if (!known.has(id)) next = removeView(next, id) ?? tile('main');
  let previousFile: string | undefined;
  for (const view of views) {
    if (!tileFor(next, view.id)) {
      const requested = view.placement;
      const placement: PlacementRequest = requested && (requested.even || tileFor(next, requested.beside)) ? requested
        : view.kind === 'file' && view.fileAsTab && tileFor(next, focused) ? { beside: focused, where: 'tab' }
        : view.kind === 'file' && previousFile ? { beside: previousFile, where: 'tab' }
        : { beside: view.kind === 'file' && tileFor(next, focused) ? focused : 'main', where: view.kind === 'file' && view.fileAsTab ? 'tab' : 'right' };
      next = applyPlacement(next, view.id, placement);
    }
    if (view.kind === 'file' && !view.parked) previousFile = view.id;
  }
  return next;
}

function useDimensions(root: React.RefObject<HTMLDivElement | null>) {
  const measure = React.useCallback(() => {
    const node = root.current;
    return { x: 0, y: 0, width: node?.clientWidth || window.innerWidth, height: node?.clientHeight || window.innerHeight };
  }, [root]);
  const [dimensions, setDimensions] = React.useState(measure);
  React.useLayoutEffect(() => {
    const read = () => { const next = measure(); setDimensions(old => old.width === next.width && old.height === next.height ? old : next); };
    read();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(read) : undefined;
    if (root.current) observer?.observe(root.current);
    window.addEventListener('resize', read);
    return () => { observer?.disconnect(); window.removeEventListener('resize', read); };
  }, [root, measure]);
  return dimensions;
}

function WorkspaceDivider({ divider, resize, onDrag }: { divider: Divider; resize: (ratio: number) => void; onDrag: (active: boolean) => void }) {
  const { bounds, split, ratio } = divider;
  const horizontal = split.axis === 'horizontal';
  const grab = React.useRef<{ pointer: number; at: number; ratio: number } | undefined>(undefined);
  const finish = () => { grab.current = undefined; onDrag(false); };
  React.useEffect(() => () => { if (grab.current) onDrag(false); }, [onDrag]);
  const extent = horizontal ? bounds.width : bounds.height;
  const point = (event: React.PointerEvent) => horizontal ? event.clientX : event.clientY;
  return <div className="workspace-splitter" data-axis={split.axis} role="separator" tabIndex={0} aria-label={`Resize ${horizontal ? 'side-by-side' : 'stacked'} panes`} aria-orientation={horizontal ? 'vertical' : 'horizontal'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(100 * ratio)}
    title={`Drag ${horizontal ? 'left or right' : 'up or down'} to resize. Double-click to reset.`}
    style={horizontal ? { left: bounds.x + extent * ratio, top: bounds.y, height: bounds.height } : { left: bounds.x, top: bounds.y + extent * ratio, width: bounds.width }}
    onPointerDown={event => { if (event.button !== 0) return; grab.current = { pointer: event.pointerId, at: point(event), ratio }; onDrag(true); event.currentTarget.setPointerCapture?.(event.pointerId); event.preventDefault(); }}
    onPointerMove={event => { const start = grab.current; if (start?.pointer === event.pointerId) resize(start.ratio + (point(event) - start.at) / extent); }}
    onLostPointerCapture={finish} onPointerUp={finish} onPointerCancel={finish}
    onDoubleClick={() => resize(.5)} onKeyDown={event => {
      const forward = horizontal ? 'ArrowRight' : 'ArrowDown', back = horizontal ? 'ArrowLeft' : 'ArrowUp';
      if (event.key !== forward && event.key !== back && event.key !== 'Enter') return;
      event.preventDefault(); event.stopPropagation(); resize(event.key === 'Enter' ? .5 : ratio + (event.key === forward ? .05 : -.05));
    }} />;
}

function dropPlacement(box: DOMRect, event: React.DragEvent): Placement {
  const x = (event.clientX - box.left) / box.width, y = (event.clientY - box.top) / box.height;
  if (x > .25 && x < .75 && y > .25 && y < .75) return 'tab';
  if (Math.abs(x - .5) >= Math.abs(y - .5)) return x < .5 ? 'left' : 'right';
  return y < .5 ? 'above' : 'below';
}

function WorkspaceSurface({ view, group, bounds, views, groups, focused, miniTarget, navigation, globalTools, noticesRef, closePane, maximized, toggleMaximize, activate, focus, add, move, reorder, dropSession }: {
  view: WorkspaceView; group?: Tile; bounds?: Bounds; views: Map<string, WorkspaceView>; groups: Tile[]; focused: boolean; miniTarget: boolean; navigation?: React.ReactNode; globalTools?: React.ReactNode; noticesRef?: React.Ref<HTMLDivElement>;
  closePane?: () => void; maximized?: boolean; toggleMaximize?: () => void;
  activate: (view: string) => void; focus: (view: string) => void; add: (beside: string, where: SessionDestination) => void; move: (view: string, beside: string, where: Placement) => void; reorder: (view: string, target: string, after: boolean) => void; dropSession?: (id: string, beside: string, where: Placement) => void;
}) {
  const [chrome, setChrome] = React.useState<HTMLElement | null>(null);
  const [body, setBody] = React.useState<HTMLDivElement | null>(null);
  const [actionsTarget, setActionsTarget] = React.useState<HTMLDivElement | null>(null);
  const tabStrip = React.useRef<HTMLDivElement>(null);
  const [drop, setDrop] = React.useState<Placement>();
  const shown = !!group;
  const tabbed = (group?.views.length ?? 0) > 1;
  const compact = !!bounds && (bounds.width < 520 || window.innerWidth <= MIN_PHONE_WIDTH);
  React.useLayoutEffect(() => { (tabStrip.current?.querySelector('[aria-selected=true]')?.closest('.command-tab') ?? tabStrip.current?.querySelector('[aria-selected=true]'))?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }, [tabbed, compact, group?.views.length, view.title]);
  const { project, label } = view.organization ?? {};
  // The header takes the label color only when every tab of the pane shares the label; otherwise each tab shows its own.
  const tabLabels = (group?.views ?? [view.id]).map(id => views.get(id)?.organization?.label);
  const sharedLabel = tabLabels.every(item => item?.name === label?.name && item?.color === label?.color) ? label : undefined;
  const organized = !!(project || sharedLabel);
  // Each view of a pane renders its own copy of the tab row; focus follows to the copy that becomes visible.
  function selectTab(id: string) {
    if (id === view.id && view.rename) { view.rename(); return; }
    const focused = !!tabStrip.current?.contains(document.activeElement);
    activate(id);
    if (focused) window.requestAnimationFrame(() => [...document.querySelectorAll<HTMLElement>('.workspace-tabs [role=tab]')].find(tab => tab.id === tabId('workspace', id) && !tab.closest('[hidden]'))?.focus());
  }
  // Handing back the window's only view closes the window; otherwise just that view leaves.
  function popInView(target: WorkspaceView) {
    target.popIn?.();
    if ([...views.values()].filter(item => !item.parked && item.id !== target.id).length) target.close?.(); else window.close();
  }
  const acceptsDrop = (event: React.DragEvent) => event.dataTransfer.types.includes(VIEW_DRAG) || !!dropSession && hasSessionDrag(event.dataTransfer);
  function dragView(id: string, transfer: DataTransfer) { transfer.effectAllowed = 'move'; transfer.setData(VIEW_DRAG, id); }
  const [tabDrop, setTabDrop] = React.useState<{ target: string; after: boolean }>();
  function tabAt(event: React.DragEvent) {
    const element = (event.target as Element).closest?.('.command-tab, [role=tab]'); const button = element?.matches('[role=tab]') ? element : element?.querySelector('[role=tab]');
    const target = group?.views.find(id => button?.id === tabId('workspace', id)); if (!element || !target) return undefined;
    const box = element.getBoundingClientRect();
    return { target, after: event.clientX > box.left + box.width / 2 };
  }
  const tabContext = threadTabContext(group?.views.map(id => views.get(id)!) ?? []);
  const openGroups: MenuGroup[] = [
{ label: 'Open another session', iconRow: true, entries: sessionDestinations.map(({ where, label, icon }) => ({ label, icon, run: () => add(view.id, where), furtherInput: true })) },
          ...(tabbed ? [{ label: 'Split this tab', iconRow: true, entries: splitDirections.map(where => ({ label: `Move tab ${where}`, icon: `move-tab-${where}` as const, run: () => move(view.id, view.id, where) })) }] : []),
          ...(groups.length > 1 ? [{ label: 'Move to pane as tab', entries: groups.filter(item => item !== group).map(item => ({ label: views.get(item.active)!.title, run: () => move(view.id, item.active, 'tab') })) }] : []),
          ...(view.popOut || view.popIn ? [{ label: 'Window', entries: [
            ...(view.popOut ? [{ label: 'Pop out to window', icon: 'open-window' as const, run: () => { if (view.popOut!()) view.close?.(); } }] : []),
            ...(view.popIn ? [{ label: 'Pop in to the opening window', icon: 'pop-in' as const, run: () => popInView(view) }] : []),
          ] }] : [])
  ];
  // With tabs the session's own actions sit in a row at the top of the tab's content; the header row holds tabs and pane controls.
  const [sessionSlot, setSessionSlot] = React.useState<HTMLElement | null>(null);
  const inContent = tabbed && !compact && (view.kind === 'session' || view.kind === 'thread');
  const chromeBox = <div className="workspace-pane-chrome" ref={setChrome}>{view.header ?? (view.kind !== 'file' ? <PaneHeading name={view.title} /> : null)}</div>;
  // A wheel over the tab row scrolls it sideways.
  React.useEffect(() => {
    const strip = tabStrip.current; if (!strip) return;
    const wheel = (event: WheelEvent) => { if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || strip.scrollWidth <= strip.clientWidth) return; event.preventDefault(); strip.scrollLeft += event.deltaY; };
    strip.addEventListener('wheel', wheel, { passive: false }); return () => strip.removeEventListener('wheel', wheel);
  }, [tabbed]);
  return <WorkspaceViewVisible.Provider value={shown}><WorkspacePaneBody.Provider value={body}><WorkspaceCompact.Provider value={compact}><WorkspacePaneMenu.Provider value={shown ? openGroups : NO_GROUPS}><WorkspaceTabbedHeader.Provider value={tabbed && !compact}><PaneHeadingActionsTarget.Provider value={inContent && sessionSlot ? sessionSlot : actionsTarget}><div className="workspace-view" data-view={view.id} data-kind={view.kind} data-focused={focused || undefined} data-mini-player={view.mini || undefined} data-floating-preview={view.floating || undefined} data-mini-target={miniTarget || undefined} data-tabbed={tabbed || undefined} data-compact={compact || undefined}
    hidden={!shown && !view.mini && !view.floating} style={bounds ? { left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height } : undefined}
    onFocusCapture={() => { if (shown) focus(view.id); }} onPointerDownCapture={() => { if (shown) focus(view.id); }}
    onDragOver={event => { if (!shown || !acceptsDrop(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDrop(dropPlacement(event.currentTarget.getBoundingClientRect(), event)); }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(undefined); }}
    onDrop={event => {
      if (!shown || !acceptsDrop(event)) return;
      event.preventDefault(); setDrop(undefined);
      const where = dropPlacement(event.currentTarget.getBoundingClientRect(), event), source = event.dataTransfer.getData(VIEW_DRAG);
      if (source) move(source, view.id, where);
      else { const session = event.dataTransfer.getData(SESSION_DRAG); if (session) dropSession?.(session, view.id, where); }
    }}>
    <div className="workspace-pane-header" hidden={!!(view.mini || view.floating)} data-organized={!tabbed && organized || undefined} style={!tabbed && sharedLabel ? labelVars(sharedLabel.color) : undefined}>
      {navigation}
      {shown && !tabbed && <span className="workspace-grab" title={`Drag ${view.title} to another pane`} aria-hidden="true" draggable onDragStart={event => dragView(view.id, event.dataTransfer)}><ActionIcon name="drag" /></span>}
      {tabbed && <div className="workspace-tabs" ref={tabStrip} onDragEnd={() => { setDrop(undefined); setTabDrop(undefined); }}
        onDragOver={event => {
          if (!event.dataTransfer.types.includes(VIEW_DRAG)) return;
          const at = tabAt(event); if (!at) return;
          // A tab dragged onto the row goes between tabs instead of into the pane.
          event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; setDrop(undefined);
          if (tabDrop?.target !== at.target || tabDrop.after !== at.after) setTabDrop(at);
        }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTabDrop(undefined); }}
        onDrop={event => {
          const at = tabAt(event), source = event.dataTransfer.getData(VIEW_DRAG); setTabDrop(undefined);
          if (!at || !source) return;
          event.preventDefault(); event.stopPropagation(); reorder(source, at.target, at.after);
        }}>
        <Tabs id="workspace" label="Pane tabs" value={view.id} onChange={selectTab} onDragTab={dragView} tabs={group!.views.map(id => {
          const tab = views.get(id)!;
          const tabLabel = tab.organization?.label;
          return { value: id, title: id === view.id && tab.rename ? `Rename session: ${tab.title}` : tab.title, attention: tab.activity?.kind === 'waiting' && id !== view.id, drop: tabDrop?.target === id ? (tabDrop.after ? 'after' : 'before') : undefined, style: tabLabel ? labelVars(tabLabel.color) : undefined, after: tab.close ? <IconButton size="xs" icon="close" label={`Close tab: ${tab.title}`} onClick={tab.close} /> : null, label: <>{tab.kind === 'file' ? <FileTypeIcon name={tab.title} /> : tab.activity && <StatusDot status={tab.activity.kind} />}{tab.kind === 'board' ? <><ActionIcon name="open-work" /><span className="sr-only">{tab.title}</span></> : <span className="workspace-tab-text">{tabContext.get(id) && <span className="workspace-tab-parent">{tabContext.get(id)}</span>}<span className="workspace-tab-title">{tab.title}</span></span>}</> };
        })} />
      </div>}
      {chromeBox}
      {(project || label && view.kind === 'file') && <div className="workspace-pane-organization" role="group" aria-label="Pane organization">
        {project && <Chip title={`Project: ${project.path}`}><ActionIcon name="projects" /><span className="sr-only">Project: </span>{project.name}</Chip>}
        {label && view.kind === 'file' && <LabelPill label={label} />}
      </div>}
      <div className="workspace-pane-tools" role="group" aria-label="Pane controls">
        <div className="workspace-pane-action-slot" ref={setActionsTarget} />
        {globalTools}
        {shown && <CommandMenu placement="icon" size="sm" align="end" label={`Open or arrange sessions: ${view.title}`} title="Open another session in this pane, split this pane, or open a window" triggerContent={<ActionIcon name="new" />} groups={openGroups} />}
        {shown && toggleMaximize && <IconButton icon={maximized ? 'restore' : 'expand'} size="sm" label={`${maximized ? 'Restore' : 'Maximize'} pane: ${view.title}`} onClick={toggleMaximize} />}
        {shown && closePane && <IconButton icon="close" size="sm" label={tabbed ? `Close pane: ${view.title}` : view.kind === 'file' ? 'Close preview' : `Close tab: ${view.title}`} onClick={closePane} />}
      </div>
    </div>
    <div className="workspace-pane-body" ref={setBody} id={tabPanelId('workspace', view.id)} tabIndex={-1} role={tabbed ? 'tabpanel' : undefined} aria-labelledby={tabbed ? tabId('workspace', view.id) : undefined}>
      <WorkspaceNoticeTarget.Provider value={noticesRef}>
        {view.kind === 'file' && <WorkspaceNotices />}
        <div className="workspace-pane-content"><WorkspaceHeaderContext.Provider value={chrome}><SessionActionsSlot.Provider value={inContent ? setSessionSlot : undefined}>{view.body}</SessionActionsSlot.Provider></WorkspaceHeaderContext.Provider></div>
      </WorkspaceNoticeTarget.Provider>
    </div>
    {shown && drop && <span className="workspace-drop-target" data-placement={drop} aria-hidden="true" />}
  </div></PaneHeadingActionsTarget.Provider></WorkspaceTabbedHeader.Provider></WorkspacePaneMenu.Provider></WorkspaceCompact.Provider></WorkspacePaneBody.Provider></WorkspaceViewVisible.Provider>;
}

export function WorkspaceTiles({ views: incoming, onEmpty, restore, remember, concealed, threadRevision, focusRequest, closeRequest, arrangement, navigation, globalTools, notices, onAdd, onDropSession, onFocus, onVisible, onPreviewPlacement }: {
  views: WorkspaceView[]; onEmpty?: () => void; restore?: TabWorkspace; remember?: boolean; concealed?: boolean; threadRevision?: string; focusRequest?: WorkspaceFocusRequest; closeRequest?: WorkspaceCloseRequest; navigation?: React.ReactNode; globalTools?: React.ReactNode;
  notices?: (target: HTMLDivElement | null) => React.ReactNode;
  onPreviewPlacement?: (placement: PreviewPlacement) => void;
  /** A quick layout to apply once; `id` tells requests apart, and it waits until the family's views exist. */
  arrangement?: WorkspaceArrangement;
  onAdd: (beside: string, where: SessionDestination) => void; onDropSession?: (id: string, beside: string, where: Placement) => void; onFocus?: (view: string) => void; onVisible?: (views: string[], side: 'left' | 'right' | undefined, focused: string) => void;
}) {
  const root = React.useRef<HTMLDivElement>(null);
  const bounds = useDimensions(root);
  const [noticeTarget, setNoticeTarget] = React.useState<HTMLDivElement | null>(null);
  const [saved, setSaved] = React.useState(() => restore?.layout ?? tile('main') as WorkspaceLayout);
  const [focused, setFocused] = React.useState(() => restore?.focus ?? 'main');
  const [maximized, setMaximized] = React.useState<string>();
  const previous = React.useRef(new Set(restore ? tiles(restore.layout).flatMap(group => group.views) : []));
  const lastConversation = React.useRef('main');
  const lastThread = React.useRef(restore ? threadRevision : undefined);
  const lastRequest = React.useRef<typeof focusRequest>(undefined);
  const lastClose = React.useRef<typeof closeRequest>(undefined);
  const mainPath = window.location.pathname;
  const [closedMain, setClosedMain] = React.useState<string | undefined>(() => restore?.mainClosed ? mainPath : undefined);
  const mainRequested = focusRequest?.view === 'main' && focusRequest !== lastRequest.current;
  const mainHidden = closedMain === mainPath && !mainRequested && incoming.some(view => view.id !== 'main' && !view.parked);
  React.useLayoutEffect(() => { if (!mainHidden && closedMain !== undefined) setClosedMain(undefined); }, [mainHidden, closedMain]);
  const views = incoming.map(view => view.id !== 'main' ? view : { ...view, parked: mainHidden, close: incoming.some(other => other.id !== 'main' && !other.parked) ? () => setClosedMain(mainPath) : onEmpty });
  const byId = new Map(views.map(view => [view.id, view]));
  const available = views.filter(view => !view.parked);
  const added = available.findLast(view => !previous.current.has(view.id));
  const request = focusRequest && focusRequest !== lastRequest.current && byId.has(focusRequest.view) && (!focusRequest.slot || byId.has(focusRequest.slot.to)) ? focusRequest : undefined;
  const lastArrangement = React.useRef<number | undefined>(undefined);
  const arrange = arrangement && arrangement.id !== lastArrangement.current && (!arrangement.family || [arrangement.family.parent, ...arrangement.family.threads].every(id => byId.has(id))) ? arrangement : undefined;
  const open = arrange && [...new Set([...tiles(saved).flatMap(group => group.views), ...(arrange.family ? [arrange.family.parent, ...arrange.family.threads] : [])])].filter(id => byId.has(id) && !byId.get(id)!.parked);
  const equalize = arrange?.mode === 'equalize-columns' ? 'horizontal' : arrange?.mode === 'equalize-rows' ? 'vertical' : undefined;
  const base = arrange && open && arrange.mode !== 'equalize-columns' && arrange.mode !== 'equalize-rows' ? arrangeViews(open.filter(id => byId.get(id)!.kind !== 'file'), open.filter(id => byId.get(id)!.kind === 'file'), arrange.mode, arrange.family) : saved;
  const reconciled = reconcile(request?.slot ? replaceViewInSlot(base, request.slot.from, request.slot.to) : base, views, focused);
  const layout = equalize ? equalizeSplits(reconciled, equalize) : reconciled;
  const preferred = request?.view ?? (threadRevision && lastThread.current !== threadRevision ? 'thread' : added?.id ?? (available.some(view => view.id === focused) ? focused : lastConversation.current));
  const place = request?.placement;
  const positioned = activateView(place ? applyPlacement(layout, preferred, place) : layout, preferred);
  const visible = views.filter(view => view.parked).reduce((tree, view) => tree && removeView(tree, view.id), positioned as WorkspaceLayout | undefined) ?? tile('main');
  const authored = tiles(visible), selectedTile = tileFor(visible, preferred);
  const expandedView = selectedTile?.views.map(id => byId.get(id)).find(view => view?.expanded);
  const expanded = selectedTile && (expandedView || selectedTile.id === maximized) ? selectedTile : undefined;
  const narrow = window.innerWidth <= MIN_PHONE_WIDTH;
  // Previews open as a tab in the pane they were opened from, like any other view.
  const previewPlacement: PreviewPlacement = 'tab';
  React.useLayoutEffect(() => { onPreviewPlacement?.(previewPlacement); }, [onPreviewPlacement, previewPlacement]);
  const { groups, dividers } = projectWorkspace(expanded ?? visible, bounds, preferred, narrow);
  const active = groups.some(group => group.tile.active === preferred) ? preferred : groups[0]?.tile.active ?? activeView(visible);
  React.useLayoutEffect(() => {
    previous.current = new Set(available.map(view => view.id)); lastThread.current = threadRevision;
    if (request) lastRequest.current = request;
    if (arrange) lastArrangement.current = arrange.id;
    if (byId.get(active)?.kind !== 'file' && byId.get(active)?.kind !== 'board') lastConversation.current = active;
    if (positioned !== saved) setSaved(positioned);
    if (active !== focused) setFocused(active);
    if (maximized && maximized !== selectedTile?.id) setMaximized(undefined);
  });
  React.useEffect(() => {
    if (!closeRequest || closeRequest === lastClose.current) return;
    lastClose.current = closeRequest; byId.get(closeRequest.view)?.close?.();
  });
  // Replacing history on every pointermove can exhaust Firefox's navigation rate limit.
  const [resizing, setResizing] = React.useState(false);
  const route = workspaceRoute(), previews = JSON.stringify(views.flatMap(view => view.preview ?? []));
  React.useLayoutEffect(() => {
    if (remember && !resizing) writeTabWorkspace({ route, layout: positioned, focus: active, previews: JSON.parse(previews), ...(mainHidden ? { mainClosed: true } : {}) });
  }, [remember, resizing, route, positioned, active, previews, mainHidden]);
  const shown = groups.map(group => group.tile.active);
  const shownKey = JSON.stringify(shown);
  const main = groups.find(group => group.tile.active === 'main')?.bounds, thread = groups.find(group => group.tile.active === 'thread')?.bounds;
  const mainSide = main && thread && main.y === thread.y && main.x !== thread.x ? main.x < thread.x ? 'left' : 'right' : undefined;
  const report = React.useRef(onVisible); report.current = onVisible;
  React.useLayoutEffect(() => { report.current?.(JSON.parse(shownKey), mainSide, active); }, [shownKey, mainSide, active]);
  function focus(id: string) { setFocused(id); onFocus?.(id); }
  function activate(id: string) { setSaved(activateView(layout, id)); focus(id); }
  function move(id: string, beside: string, where: Placement) {
    if (!byId.has(id)) return;
    setSaved(placeView(layout, id, beside, where)); focus(id);
  }
  function reorder(id: string, target: string, after: boolean) {
    if (!byId.has(id)) return;
    setSaved(placeTab(layout, id, target, after)); focus(id);
  }
  const mini = views.find(view => view.mini);
  const conversationTarget = shown.find(id => id === active && byId.get(id)?.kind !== 'file' && byId.get(id)?.kind !== 'board') ?? shown.find(id => byId.get(id)?.kind !== 'file' && byId.get(id)?.kind !== 'board');
  const miniTarget = mini && conversationTarget;
  React.useLayoutEffect(() => {
    if (!miniTarget || !mini || !root.current) return;
    const node = root.current, anchor = node.querySelector<HTMLElement>('[data-mini-target] .media-mini-slot');
    if (!anchor) return;
    return observeMiniArea(node, anchor);
  }, [miniTarget, mini?.id, bounds, shownKey]);
  return <div ref={root} className="workspace-tiling" inert={concealed || undefined} data-workspace-miniplayer={!!miniTarget || undefined}>
    {views.map(view => {
      const group = groups.find(item => item.tile.active === view.id);
      // A phone can project several splits as one tab strip. Close only the authored pane.
      const members = group ? tileFor(visible, view.id)?.views ?? [view.id] : [];
      const closePane = members.length && members.every(id => byId.get(id)?.close) ? () => {
        const last = members.length === available.length;
        for (const id of members) if (id !== 'main') byId.get(id)?.close?.();
        if (members.includes('main')) { if (last) onEmpty?.(); else byId.get('main')?.close?.(); }
      } : undefined;
      const pane = group && tileFor(visible, view.id);
      const toggleMaximize = pane && (authored.length > 1 || expanded) ? () => {
        if (expanded) { expandedView?.setExpanded?.(false); setMaximized(undefined); }
        else if (view.setExpanded) view.setExpanded(true);
        else setMaximized(pane.id);
        focus(view.id);
      } : undefined;
      return <WorkspaceSurface key={view.id} closePane={closePane} maximized={!!expanded} toggleMaximize={toggleMaximize} view={view} group={group?.tile} bounds={group?.bounds} views={byId} groups={groups.map(item => item.tile)} focused={active === view.id} miniTarget={view.id === miniTarget} navigation={active === view.id ? navigation : undefined} globalTools={active === view.id ? globalTools : undefined} noticesRef={notices && view.id === active ? setNoticeTarget : undefined} activate={activate} focus={focus} add={onAdd} move={move} reorder={reorder} dropSession={onDropSession} />;
    })}
    {notices?.(noticeTarget)}
    {dividers.map(divider => <WorkspaceDivider key={divider.split.id} divider={divider} onDrag={setResizing} resize={ratio => setSaved(resizeSplit(layout, divider.split.id, ratio))} />)}
  </div>;
}
