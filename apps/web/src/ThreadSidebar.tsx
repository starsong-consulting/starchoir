import { finePointer } from './pointer.ts';
import React from 'react';
import { hasSessionDrag, setSessionDrag } from './thread-sidebar.ts';

const THREAD_DOTS = 5;
/** One dot per thread on the root line, colored by the thread's activity; past five, the rest are counted. */
export function ThreadDots({ dots }: { dots: Array<{ key: string; kind: string; label: string }> }) {
  const rest = dots.slice(THREAD_DOTS);
  return <span className="thread-dots" role="group" aria-label={`${dots.length} ${dots.length === 1 ? 'thread' : 'threads'}`}>
    {dots.slice(0, THREAD_DOTS).map(dot => <span key={dot.key} className={`status-dot thread-dot ${dot.kind}`} role="img" aria-label={dot.label} title={dot.label} />)}
    {rest.length > 0 && <span className="thread-dots-more" role="img" aria-label={`${rest.length} more: ${rest.map(dot => dot.label).join(', ')}`} title={rest.map(dot => dot.label).join('\n')}>+{rest.length}</span>}
  </span>;
}
export function SplitPaneMark({ side }: { side: 'left' | 'right' }) {
  const label = side === 'left' ? 'Open in left pane' : 'Open in right pane';
  return <span className="sidebar-pane-mark" role="img" aria-label={label} title={label}>
    <svg viewBox="0 0 16 12" aria-hidden="true"><rect x=".75" y=".75" width="14.5" height="10.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.25" /><path d="M8 1v10" stroke="currentColor" /><rect x={side === 'left' ? 2.5 : 10} y="3.5" width="3.5" height="5" rx=".5" fill="currentColor" /></svg>
  </span>;
}

/** The child rows of one family; the whole group is one item of the virtual list. */
export function ThreadGroup({ rootTitle, children }: React.PropsWithChildren<{ rootTitle: string }>) {
  return <div role="group" className="thread-group" aria-label={`Threads of ${rootTitle}`}>{children}</div>;
}
/** The muted parent or root title before a thread's own title. */
export function ThreadPrefix({ title }: { title: string }) {
  return <span className="thread-prefix">{title} / </span>;
}

// The dragged session lives outside React: the sidebar rows repaint only on a new revision.
let dragged: { id: string; thread: boolean } | undefined;
let marked: HTMLElement | undefined;
const dragEvents = new EventTarget();
function setDragged(next: typeof dragged) { dragged = next; dragEvents.dispatchEvent(new Event('change')); }
function mark(element?: HTMLElement, hint?: string, zone: 'inside' | 'before' | 'after' = 'inside') {
  if (marked && (marked !== element || zone !== 'inside')) { delete marked.dataset.dropZone; delete marked.dataset.dropHint; }
  marked = element;
  if (element) { element.dataset.dropZone = zone; if (hint) element.dataset.dropHint = hint; }
}
// Touch screens keep the long press for the session sheet; dragging is for a mouse or pen.
export const canDragSessions = finePointer;

type RowDrag = Pick<React.HTMLAttributes<HTMLElement>, 'draggable' | 'onDragStart' | 'onDragEnd' | 'onDragOver' | 'onDragLeave' | 'onDrop'>;
/**
 * Props for a session row that can be dragged onto another row and can take a dropped one.
 * `thread` says the row has a parent, which brings up the detach bar while it is dragged.
 * `accepts` is the drop target check for the dragged session id.
 */
export function sessionDragProps({ id, title, thread, accepts, move, reorder }: { id: string; title: string; thread: boolean; accepts: (dragged: string) => boolean; move: (child: string, parent: string | null) => void; reorder?: { accepts: (dragged: string) => boolean; place: (dragged: string, before: boolean) => void } }): RowDrag {
  if (!canDragSessions()) return {};
  const allowed = (event: React.DragEvent) => hasSessionDrag(event.dataTransfer) && !!dragged && dragged.id !== id && accepts(dragged.id);
  // A row dropped onto another row of the same ordered list (the pinned sessions) moves before or after it instead.
  const placing = (event: React.DragEvent) => !!reorder && hasSessionDrag(event.dataTransfer) && !!dragged && dragged.id !== id && reorder.accepts(dragged.id);
  const before = (event: React.DragEvent) => { const box = event.currentTarget.getBoundingClientRect(); return event.clientY < box.top + box.height / 2; };
  return {
    draggable: true,
    onDragStart: event => {
      setSessionDrag(event.dataTransfer, id);
      // Changing the document inside dragstart can cancel the drag, so the detach bar appears a tick later.
      setTimeout(() => setDragged({ id, thread }));
    },
    onDragEnd: () => { mark(); setDragged(undefined); },
    onDragOver: event => {
      if (placing(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; mark(event.currentTarget, undefined, before(event) ? 'before' : 'after'); return; }
      if (!allowed(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; mark(event.currentTarget, `Move under ${title}`); },
    onDragLeave: event => { if (marked === event.currentTarget && !event.currentTarget.contains(event.relatedTarget as Node | null)) mark(); },
    onDrop: event => {
      if (placing(event)) { event.preventDefault(); const row = dragged!.id, first = before(event); mark(); setDragged(undefined); reorder!.place(row, first); return; }
      if (!allowed(event)) return;
      event.preventDefault(); const child = dragged!.id; mark(); setDragged(undefined); move(child, id);
    },
  };
}

/** The bar at the top of the session list that clears the parent of a dragged thread. */
export function DetachDropBar({ move }: { move: (child: string, parent: string | null) => void }) {
  const current = React.useSyncExternalStore(listener => { dragEvents.addEventListener('change', listener); return () => dragEvents.removeEventListener('change', listener); }, () => dragged, () => undefined);
  if (!current?.thread) return null;
  return <div className="thread-detach-bar" onDragOver={event => { if (!hasSessionDrag(event.dataTransfer)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; mark(event.currentTarget); }}
    onDragLeave={event => { if (marked === event.currentTarget) mark(); }} onDrop={event => { event.preventDefault(); mark(); setDragged(undefined); move(current.id, null); }}>Drop here to detach</div>;
}
