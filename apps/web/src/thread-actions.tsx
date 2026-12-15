import React from 'react';
import type { ContentRow } from '../../../packages/protocol/src/index.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { finePointer } from './pointer.ts';
import { setSessionDrag } from './thread-sidebar.ts';

/** A message a thread starts from. target: the tree entry a fork can start at. marker: the row the marker hangs on. */
export interface ThreadSource { target?: string; marker: string; text: string }
/** One child thread at a fork point. kind is a `.status-dot` class such as idle, busy or waiting. */
export interface ThreadMarker { session: string; title: string; kind: string; ended: boolean; archived: boolean; details?: string }
export interface ThreadStart extends ThreadMarker { at: number; forkPoint?: string }
export interface ThreadActions {
  /** Opens the "New thread" form for a message. Without it the timeline keeps the separate-session branch action. */
  createFrom?: (source: ThreadSource, anchor: HTMLElement | null, row: Extract<ContentRow, { kind: 'message' }>) => void;
  /** Child threads by fork point: a row's entryId or row id. */
  markers: ReadonlyMap<string, readonly ThreadMarker[]>;
  starts?: readonly ThreadStart[];
  open: (session: string) => void;
}
export const ThreadActionsContext = React.createContext<ThreadActions | undefined>(undefined);

export interface ThreadRelation { relation: 'parent' | 'child' | 'sibling'; report?: true; title?: string }
/** The thread relation a coordinator stamped on a message's provenance, if any. */
export function threadRelation(provenance: unknown): ThreadRelation | undefined {
  const thread = (provenance as { thread?: unknown } | undefined)?.thread as Partial<ThreadRelation> | undefined;
  if (!thread || typeof thread !== 'object' || !['parent', 'child', 'sibling'].includes(thread.relation as string)) return undefined;
  return { relation: thread.relation!, ...(thread.report === true ? { report: true as const } : {}), ...(typeof thread.title === 'string' && thread.title ? { title: thread.title } : {}) };
}
/** The collapsed row's label and sender name for a thread message. */
export function threadRowLabel(thread: ThreadRelation, sender: string) {
  if (thread.report) return { label: 'Report', name: thread.title ?? sender };
  return thread.relation === 'parent' ? { label: 'From parent', name: sender } : { label: 'From thread', name: thread.title ?? sender };
}

/** Marker rows below the message a child thread forked from. */
export function ThreadMarkers({ row }: { row: { id: string; entryId?: string } }) {
  const threads = React.useContext(ThreadActionsContext);
  if (!threads?.markers.size) return null;
  const found = [...new Set([row.entryId, row.id])].flatMap(key => key ? threads.markers.get(key) ?? [] : []).filter(marker => !marker.archived);
  if (!found.length) return null;
  return <div className="thread-markers">{found.map(marker => <ThreadCard key={marker.session} marker={marker} />)}</div>;
}

export function ThreadCard({ marker }: { marker: ThreadMarker }) {
  const threads = React.useContext(ThreadActionsContext)!;
  return <button type="button" className="thread-marker" data-ended={marker.ended || undefined} aria-label={`Open thread ${marker.title}`} aria-description={marker.details}
    draggable={finePointer()} onDragStart={event => setSessionDrag(event.dataTransfer, marker.session)} onClick={() => threads.open(marker.session)}>
    <ActionIcon name="branch" /><span className={`status-dot ${marker.kind}`} aria-hidden="true" />
    <span className="thread-marker-body"><span className="thread-marker-title">Thread: {marker.title}</span>{marker.details && <small>{marker.details}</small>}</span>
    <span className="thread-marker-open">Open</span>
  </button>;
}

/** Starts are inventory events. Keep them out of message IDs, tool visibility and history cursors. */
export function threadStartSlots(starts: readonly ThreadStart[], groups: { entries: { at: number; row: { id: string; entryId?: string } }[] }[], since: number) {
  const slots = new Map<number, ThreadStart[]>();
  let slot = 0;
  for (const start of starts) {
    if (start.at < since) continue;
    while (slot < groups.length && groups[slot].entries[0].at <= start.at) slot++;
    // A fork at the most recent message already has a card in this exact slot.
    const previous = groups[slot - 1]?.entries;
    if (!start.archived && start.forkPoint && previous?.length === 1 && [previous[0].row.id, previous[0].row.entryId].includes(start.forkPoint)) continue;
    if (!slots.has(slot)) slots.set(slot, []);
    slots.get(slot)!.push(start);
  }
  return slots;
}
