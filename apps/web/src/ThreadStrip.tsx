import React from 'react';
import { flushSync } from 'react-dom';
import { nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { Chip, CommandButton, CommandDialog, StatusDot, tabId, Tabs, type TabItem } from './CommandControls.tsx';
import { HarnessMark } from './HarnessMark.tsx';
import { canDragSessions } from './ThreadSidebar.tsx';
import { setSessionDrag } from './thread-sidebar.ts';
import { conversationKey, sessionTitle, threadTitle, type ConversationRef, type ThreadSession } from './threads.ts';

export const THREAD_SEEN_KEY = 'starchoir.threads.seen.v1';
const SEEN_EVENT = 'starchoir-threads-seen';
const SEEN_LIMIT = 400;
/** The `orderAt` each conversation had when it was last visible, by conversation key. */
export type ThreadSeen = Record<string, number>;
let seenCache: { raw: string | null; value: ThreadSeen } | undefined;
export function readThreadSeen(): ThreadSeen {
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(THREAD_SEEN_KEY); } catch { /* Without storage every thread counts as seen at creation. */ }
  if (seenCache?.raw === raw) return seenCache.value;
  let value: ThreadSeen = {};
  try { const parsed: unknown = JSON.parse(raw ?? '{}'); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, number] => typeof entry[1] === 'number')); } catch { /* A damaged record starts over. */ }
  seenCache = { raw, value };
  return value;
}
/** Record that a conversation is on screen with everything up to its current `orderAt`. */
export function markThreadSeen(row: ConversationRef & { orderAt?: number }) {
  const key = conversationKey(row), at = row.orderAt ?? 0, seen = readThreadSeen();
  if (seen[key] !== undefined && seen[key] >= at) return;
  const next = Object.entries({ ...seen, [key]: at }).sort((a, b) => b[1] - a[1]).slice(0, SEEN_LIMIT);
  try { window.localStorage.setItem(THREAD_SEEN_KEY, JSON.stringify(Object.fromEntries(next))); window.dispatchEvent(new window.Event(SEEN_EVENT)); } catch { /* The badge stays until storage works again. */ }
}
export function threadUnread(row: ThreadSession, seen: ThreadSeen = readThreadSeen()) {
  return row.orderAt !== undefined && row.orderAt > (seen[conversationKey(row)] ?? row.thread?.createdAt ?? 0);
}
function subscribeSeen(change: () => void) {
  const stored = (event: StorageEvent) => { if (event.key === THREAD_SEEN_KEY || event.key === null) change(); };
  window.addEventListener('storage', stored); window.addEventListener(SEEN_EVENT, change);
  return () => { window.removeEventListener('storage', stored); window.removeEventListener(SEEN_EVENT, change); };
}
export const useThreadSeen = () => React.useSyncExternalStore(subscribeSeen, readThreadSeen);

export interface ThreadActivity { kind: string; label?: string }
const stateNames: Record<string, string> = { busy: 'busy', 'background-wait': 'busy', waiting: 'waiting for input', compacting: 'compacting', queued: 'messages queued', limited: 'error', 'provider-error': 'error', offline: 'offline', unknown: 'status unknown' };
type Badge = 'report' | 'unread' | 'draft' | undefined;
const badgeNames = { report: 'report pending', unread: 'unread', draft: 'draft' };
const harnessOf = (row: ThreadSession) => nativeIdentity(row.localId)?.harness;

export interface ThreadStripActions<T> {
  /** Resolve false to keep the editor open. */
  rename?: (thread: T, title: string) => Promise<boolean | void> | boolean | void;
  openAsMain?: (thread: T) => void; copyLink?: (thread: T) => void; move?: (thread: T) => void;
  detach?: (thread: T) => void; end?: (thread: T) => void; archive?: (thread: T) => void;
}
export interface ThreadStripProps<T extends ThreadSession> {
  /** Shared with the lane: tab ids are `tabId(id, session.id)`, the lane uses `tabPanelProps(id, session.id)`. */
  id: string;
  /** `lane` follows the active thread. `dock` presents the parent and lets arrows browse without opening. */
  placement: 'lane' | 'dock';
  main: T;
  /** Family members other than the main session, oldest first. */
  threads: readonly T[];
  /** Session id of the selected tab, defaulting to the leading parent tab. */
  selected?: string;
  /** Id of the pane showing the selected conversation. */
  selectedPanel?: string;
  activity: (row: T) => ThreadActivity;
  hasDraft?: (row: T) => boolean;
  /** A thread is being created: shows the "Starting..." placeholder. */
  starting?: boolean;
  onSelect: (row: T) => void;
  onNew?: () => void;
  actions?: ThreadStripActions<T>;
}

export function ThreadStrip<T extends ThreadSession>({ id, placement, main, threads, selected = main.id, selectedPanel, activity, hasDraft, starting = false, onSelect, onNew, actions }: ThreadStripProps<T>) {
  const seen = useThreadSeen();
  const scroller = React.useRef<HTMLDivElement>(null);
  const pickerButton = React.useRef<HTMLButtonElement>(null);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const tabElement = (session: string) => scroller.current?.ownerDocument.getElementById(tabId(id, session)) ?? null;
  const rows = [main, ...threads];
  const names = new Map(rows.map(row => [conversationKey(row), row === main ? sessionTitle(row) : threadTitle(row)]));
  const mainHarness = harnessOf(main);

  React.useEffect(() => {
    const pane = scroller.current!;
    function wheel(event: WheelEvent) {
      if (!event.cancelable || event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY) return;
      const limit = pane.scrollWidth - pane.clientWidth;
      if (limit <= 0) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pane.clientWidth : 1;
      const next = Math.max(0, Math.min(limit, pane.scrollLeft + event.deltaY * unit));
      if (next === pane.scrollLeft) return;
      event.preventDefault(); pane.scrollLeft = next;
    }
    pane.addEventListener('wheel', wheel, { passive: false });
    return () => pane.removeEventListener('wheel', wheel);
  }, []);

  const [editing, setEditing] = React.useState<{ session: string; left: number; width: number; value: string; pending: boolean }>();
  const field = React.useRef<HTMLInputElement>(null); const saving = React.useRef(false); const restore = React.useRef<string | undefined>(undefined); const alive = React.useRef(true);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const editingSession = editing?.session;
  React.useLayoutEffect(() => {
    if (editingSession) { field.current?.focus({ preventScroll: true }); field.current?.select(); }
    else if (restore.current) { tabElement(restore.current)?.focus({ preventScroll: true }); restore.current = undefined; }
  }, [editingSession]);
  React.useEffect(() => { if (selected) tabElement(selected)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }, [selected]);
  function startRename(row: T) {
    const tab = tabElement(row.id), pane = scroller.current;
    if (!actions?.rename || row.id === main.id || !tab || !pane) return;
    const box = tab.getBoundingClientRect(), origin = pane.getBoundingClientRect();
    setEditing({ session: row.id, left: box.left - origin.left + pane.scrollLeft, width: box.width, value: threadTitle(row), pending: false });
  }
  function closeEditor(focus: boolean) { if (focus) restore.current = editing?.session; setEditing(undefined); }
  async function saveRename(focus: boolean) {
    const row = threads.find(item => item.id === editing?.session);
    if (!editing || saving.current) return;
    const title = editing.value.trim();
    if (!row || !title || title === threadTitle(row)) { closeEditor(focus); return; }
    saving.current = true; setEditing(current => current && { ...current, pending: true });
    try {
      const saved = await actions?.rename?.(row, title);
      if (!alive.current) return;
      if (saved === false) setEditing(current => current && { ...current, pending: false });
      else closeEditor(focus && (document.activeElement === field.current || document.activeElement === document.body));
    } catch { if (alive.current) setEditing(current => current && { ...current, pending: false }); }
    finally { saving.current = false; }
  }
  const tabRow = (target: EventTarget) => { const tab = (target as Element).closest?.('[role=tab]'); return tab ? threads.find(row => tab.id === tabId(id, row.id)) : undefined; };

  const tabs: TabItem<string>[] = rows.map(row => {
    const isMain = row.id === main.id, state = activity(row), title = isMain ? sessionTitle(row) : threadTitle(row);
    const badge: Badge = isMain ? undefined : row.thread?.report && !row.thread.report.seen ? 'report' : row.id !== selected && threadUnread(row, seen) ? 'unread' : hasDraft?.(row) ? 'draft' : undefined;
    const harness = harnessOf(row);
    const creator = row.thread?.creator === 'agent' ? `Started by ${row.thread.createdBy && names.get(conversationKey(row.thread.createdBy)) || 'an agent'}` : undefined;
    return {
      value: row.id,
      name: [title, stateNames[state.kind], badge && badgeNames[badge]].filter(Boolean).join(', '),
      title: creator ?? title,
      controls: row.id === selected ? selectedPanel : null,
      label: <><StatusDot status={state.kind} />{!isMain && harness !== mainHarness && <span className="thread-tab-harness" aria-hidden="true"><HarnessMark harness={harness} /></span>}<span className="thread-tab-title" data-state={state.kind} data-strong={state.kind === 'waiting' || badge === 'unread' || undefined}>{title}</span></>,
      badge: badge === 'report' ? <span className="thread-tab-badge" aria-hidden="true"><Chip tone="info">Report</Chip></span>
        : badge === 'unread' ? <span className="thread-tab-unread" aria-hidden="true" />
        : badge === 'draft' ? <span className="thread-tab-draft" aria-hidden="true"><ActionIcon name="rename" /></span> : undefined,
    };
  });
  return <div className="thread-strip" data-placement={placement}><div className="thread-strip-inner">
    <div className="thread-strip-tabs" ref={scroller}
      onDoubleClick={event => { const row = tabRow(event.target); if (row) startRename(row); }}
      onKeyDown={event => { if (event.key !== 'F2') return; const row = tabRow(event.target); if (row) { event.preventDefault(); startRename(row); } }}>
      <Tabs id={id} label="Threads" value={selected} manual={placement === 'dock'} tabs={tabs} onDragTab={canDragSessions() ? (row, transfer) => setSessionDrag(transfer, row) : undefined} onChange={value => { const row = rows.find(item => item.id === value); if (row) onSelect(row); }} />
      {starting && <span className="thread-tab-starting" role="status"><StatusDot status="compacting" />Starting...</span>}
      {editing && <form className="inline-session-name thread-tab-rename" aria-label="Rename thread" style={{ left: editing.left, width: editing.width }} onSubmit={event => { event.preventDefault(); void saveRename(true); }}>
        <input ref={field} aria-label="Thread title" title="Enter to save; Escape to cancel" autoComplete="off" enterKeyHint="done" maxLength={120} value={editing.value} readOnly={editing.pending} aria-busy={editing.pending}
          onChange={event => { const value = event.target.value; setEditing(current => current && { ...current, value }); }} onBlur={() => { void saveRename(false); }}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); void saveRename(true); }
            else if (event.key === 'Escape') { event.preventDefault(); if (!saving.current) closeEditor(true); }
          }} />
      </form>}
    </div>
    <div className="thread-strip-actions command-bar">
      <button ref={pickerButton} type="button" className="command-icon-button" data-variant="ghost" data-size="sm" aria-label="Threads" title="Threads" aria-haspopup="dialog" aria-expanded={pickerOpen}
        onClick={() => setPickerOpen(true)} onKeyDown={event => { if (event.key === 'ArrowUp') { event.preventDefault(); setPickerOpen(true); } }}><ActionIcon name="chevron-up" /></button>
    </div>
    {pickerOpen && <ThreadFamilySheet rows={rows} tabs={tabs} selected={selected} opener={pickerButton} close={() => setPickerOpen(false)} choose={row => {
      // Restore focus to the opener before navigation focuses a different workspace pane.
      flushSync(() => setPickerOpen(false)); onSelect(row);
    }} onNew={onNew && (() => { flushSync(() => setPickerOpen(false)); onNew(); })} />}
  </div></div>;
}

function ThreadFamilySheet<T extends ThreadSession>({ rows, tabs, selected, opener, close, choose, onNew }: {
  rows: T[]; tabs: TabItem<string>[]; selected: string; opener: React.RefObject<HTMLButtonElement | null>; close: () => void; choose: (row: T) => void; onNew?: () => void;
}) {
  const indexes = new Map(rows.map((row, i) => [conversationKey(row), i]));
  const children = new Map<number, number[]>();
  rows.slice(1).forEach((row, index) => {
    const parent = row.thread?.parent && indexes.get(conversationKey(row.thread.parent));
    const group = children.get(parent ?? 0) ?? []; group.push(index + 1); children.set(parent ?? 0, group);
  });
  function branch(index: number): React.ReactNode {
    const row = rows[index], tab = tabs[index], current = row.id === selected;
    return <li key={row.id}><button type="button" className="thread-sheet-row" aria-current={current ? 'page' : undefined} data-initial-focus={current || undefined}
      aria-label={[tab.name, row.thread?.ephemeral && 'ephemeral', row.thread?.done && 'reported done'].filter(Boolean).join(', ')} onClick={() => choose(row)}>{tab.label}{tab.badge}{row.thread?.ephemeral && <Chip>Ephemeral</Chip>}{row.thread?.done && <Chip tone="success">Reported done</Chip>}{current && <ActionIcon name="check" />}</button>
      {children.has(index) && <ul>{children.get(index)!.map(branch)}</ul>}</li>;
  }
  return <CommandDialog title={`Threads in ${sessionTitle(rows[0])}`} className="thread-family-sheet" returnFocus={opener} onClose={close} headerActions={onNew && <CommandButton size="sm" onClick={onNew}><ActionIcon name="branch" />New thread</CommandButton>}>
    <ul className="thread-sheet-tree" onKeyDown={event => {
      const buttons = Array.from(event.currentTarget.querySelectorAll('button')), i = buttons.indexOf(event.target as HTMLButtonElement);
      if (i < 0) return;
      const next = event.key === 'ArrowDown' ? i + 1 : event.key === 'ArrowUp' ? i - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : undefined;
      if (next !== undefined) { event.preventDefault(); buttons[(next + buttons.length) % buttons.length].focus(); }
    }}>{branch(0)}</ul>
  </CommandDialog>;
}

/** The state words of a session, as the tabs name them. */
export const threadStateName = (kind: string) => stateNames[kind] ?? 'idle';
