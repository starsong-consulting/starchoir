import React from 'react';
import { createPortal, flushSync } from 'react-dom';
import { harnessLabel, nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { Chip, CommandButton, IconButton, StatusDot } from './CommandControls.tsx';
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
export const threadStateName = (kind: string) => stateNames[kind] ?? 'idle';

interface ThreadMenuProps<T extends ThreadSession> {
  main: T; threads: readonly T[]; selected: string; starting?: boolean;
  activity: (row: T) => ThreadActivity; hasDraft?: (row: T) => boolean;
  onSelect: (row: T) => void; onNew?: () => void;
}

export function ThreadMenu<T extends ThreadSession>(props: ThreadMenuProps<T>) {
  const { selected, threads, starting, onSelect, onNew } = props;
  const seen = useThreadSeen();
  const [anchor, setAnchor] = React.useState<HTMLButtonElement>();
  const dismiss = React.useCallback(() => setAnchor(undefined), []);
  const unread = threads.some(row => row.id !== selected && (threadUnread(row, seen) || row.thread?.report?.seen === false));
  function close() { flushSync(dismiss); anchor?.focus({ preventScroll: true }); }
  return <>
    <button type="button" className="command-icon-button thread-menu-trigger" data-variant="ghost" data-size="sm" data-unread={unread || undefined}
      aria-label="Threads" title={starting ? 'Starting thread…' : unread ? 'Switch threads · New updates' : 'Switch threads'} aria-haspopup="dialog" aria-expanded={!!anchor}
      draggable={canDragSessions()} onDragStart={event => setSessionDrag(event.dataTransfer, selected)}
      onClick={event => setAnchor(anchor ? undefined : event.currentTarget)} onKeyDown={event => { if (event.key === 'ArrowUp') { event.preventDefault(); setAnchor(event.currentTarget); } }}>
      {starting ? <StatusDot status="compacting" label="Starting thread" /> : <ActionIcon name="branch" />}<ActionIcon name="chevron-up" />
    </button>
    {anchor && <ThreadFamilySheet {...props} seen={seen} anchor={anchor} close={close} dismiss={dismiss}
      onSelect={row => { close(); onSelect(row); }} onNew={onNew && (() => { close(); onNew(); })} />}
  </>;
}

function ThreadFamilySheet<T extends ThreadSession>({ main, threads, selected, activity, hasDraft, starting, seen, anchor, close, dismiss, onSelect, onNew }: ThreadMenuProps<T> & {
  seen: ThreadSeen; anchor: HTMLButtonElement; close: () => void; dismiss: () => void;
}) {
  const pane = anchor.closest<HTMLElement>('.workspace-pane-body') ?? anchor.ownerDocument.body;
  const sheet = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();
  React.useLayoutEffect(() => {
    const panel = sheet.current!;
    function place() {
      const bounds = pane.getBoundingClientRect(), button = anchor.getBoundingClientRect();
      panel.style.setProperty('--anchor-bottom', `${Math.max(0, bounds.bottom - button.top)}px`);
      panel.style.setProperty('--anchor-end', `${Math.max(0, bounds.right - button.right)}px`);
    }
    place();
    panel.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(place);
    observer?.observe(pane); observer?.observe(anchor);
    return () => observer?.disconnect();
  }, [pane, anchor]);
  React.useEffect(() => {
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!anchor.contains(target) && !sheet.current?.contains(target)) dismiss();
    };
    const doc = anchor.ownerDocument;
    doc.addEventListener('pointerdown', outside, true); doc.addEventListener('focusin', outside, true);
    return () => { doc.removeEventListener('pointerdown', outside, true); doc.removeEventListener('focusin', outside, true); };
  }, [anchor, dismiss]);
  const [query, setQuery] = React.useState('');
  const search = query.trim().toLowerCase();
  const tree = React.useRef<HTMLUListElement>(null);
  const names = new Map([main, ...threads].map(row => [conversationKey(row), row === main ? sessionTitle(row) : threadTitle(row)]));
  const children = new Map<string, T[]>();
  for (const row of threads) {
    const parent = row.thread?.parent && conversationKey(row.thread.parent);
    const key = parent && names.has(parent) ? parent : conversationKey(main);
    const group = children.get(key) ?? []; group.push(row); children.set(key, group);
  }
  function branch(row: T): React.ReactNode {
    const key = conversationKey(row), title = names.get(key)!, current = row.id === selected;
    const nested = children.get(key)?.map(branch).filter(Boolean);
    if (search && !title.toLowerCase().includes(search) && !nested?.length) return null;
    const state = activity(row), harness = nativeIdentity(row.localId)?.harness;
    const creator = row.thread?.creator === 'agent' ? `Started by ${row.thread.createdBy && names.get(conversationKey(row.thread.createdBy)) || 'an agent'}` : undefined;
    const badge = row === main ? undefined : row.thread?.report?.seen === false ? 'Report' : !current && threadUnread(row, seen) ? 'Unread' : hasDraft?.(row) ? 'Draft' : undefined;
    const label = [title, stateNames[state.kind], badge === 'Report' ? 'report pending' : badge?.toLowerCase(), row.thread?.ephemeral && 'ephemeral', row.thread?.done && 'reported done'].filter(Boolean).join(', ');
    return <li key={row.id}>
      <button type="button" className="thread-sheet-row" aria-current={current ? 'page' : undefined} data-initial-focus={current || undefined}
        aria-label={label} title={creator ?? title} onClick={() => onSelect(row)}>
        <HarnessMark harness={harness} />
        <span className="thread-sheet-identity"><span className="thread-sheet-title">{title}</span>
          <small><StatusDot status={state.kind} />{row === main && 'Main · '}{harnessLabel(harness)} · {threadStateName(state.kind)}{row.thread?.ephemeral && ' · Ephemeral'}{row.thread?.done && ' · Reported done'}</small>
        </span>
        {badge && <Chip tone="info">{badge}</Chip>}{current && <ActionIcon name="check" />}
      </button>
      {!!nested?.length && <ul>{nested}</ul>}
    </li>;
  }
  const root = branch(main);
  return createPortal(<div ref={sheet} className="command-dialog thread-family-sheet" role="dialog" aria-labelledby={titleId}
    onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); close(); } }}>
    <header className="dialog-header"><h2 id={titleId}>Threads in {sessionTitle(main)}</h2>
      {onNew && <CommandButton size="sm" onClick={onNew}><ActionIcon name="branch" />New thread</CommandButton>}
      <IconButton icon="close" label="Close threads" size="sm" onClick={close} />
    </header>
    <div className="dialog-body">
    {threads.length > 5 && <input type="search" placeholder="Find a thread" aria-label="Find a thread" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => {
      if (event.key === 'ArrowDown') { event.preventDefault(); tree.current?.querySelector('button')?.focus(); }
    }} />}
    {starting && <span role="status">Starting thread…</span>}
    {!root ? <p role="status">No matching threads</p> : <ul ref={tree} className="thread-sheet-tree" onKeyDown={event => {
      const buttons = Array.from(event.currentTarget.querySelectorAll('button')), i = buttons.indexOf(event.target as HTMLButtonElement);
      if (i < 0) return;
      const next = event.key === 'ArrowDown' ? i + 1 : event.key === 'ArrowUp' ? i - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : undefined;
      if (next !== undefined) { event.preventDefault(); buttons[(next + buttons.length) % buttons.length].focus(); }
    }}>{root}</ul>}
    </div>
  </div>, pane);
}
