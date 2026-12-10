/** What the announcer compares between two inventory updates of one thread. */
export interface ThreadAnnounceState {
  title: string; kind: string; visible: boolean;
  /** Id of a report the operator has not opened. */
  report?: string;
  creator: 'operator' | 'agent'; createdAt: number;
}
export interface ThreadAnnouncement { id: string; text: string }

export const ANNOUNCE_INTERVAL_MS = 10_000;
const NEW_THREAD_MS = 60_000;
const failed = (kind?: string) => kind === 'limited' || kind === 'provider-error';
const working = (kind?: string) => kind === 'busy' || kind === 'background-wait';

/** One message per thread whose state changed while it was not visible. The first snapshot announces nothing. */
export function threadAnnouncements(previous: Map<string, ThreadAnnounceState> | undefined, current: Map<string, ThreadAnnounceState>, now: number): ThreadAnnouncement[] {
  if (!previous) return [];
  const found: ThreadAnnouncement[] = [];
  for (const [id, state] of current) {
    if (state.visible) continue;
    const before = previous.get(id);
    const event = failed(state.kind) && before && !failed(before.kind) ? 'stopped with an error'
      : state.kind === 'waiting' && before && before.kind !== 'waiting' ? 'is waiting for input'
      : state.report && before && state.report !== before.report ? 'sent a report'
      : working(before?.kind) && (state.kind === 'idle' || state.kind === 'background') ? 'finished'
      : !before && state.creator === 'agent' && now - state.createdAt < NEW_THREAD_MS ? 'started'
      : undefined;
    if (event) found.push({ id, text: `Thread ${state.title} ${event}.` });
  }
  return found;
}

export interface AnnounceThrottle { last: Map<string, number>; queued: Map<string, string> }
export const announceThrottle = (): AnnounceThrottle => ({ last: new Map(), queued: new Map() });
/**
 * Queue the incoming messages and return the ones due now. A thread speaks at most once per interval;
 * a later message for it replaces the waiting one. `next` is when the earliest waiting message is due.
 */
export function dueAnnouncements(throttle: AnnounceThrottle, incoming: ThreadAnnouncement[], now: number): { texts: string[]; next?: number } {
  for (const item of incoming) throttle.queued.set(item.id, item.text);
  const texts: string[] = []; let next: number | undefined;
  for (const [id, text] of [...throttle.queued]) {
    const due = (throttle.last.get(id) ?? -Infinity) + ANNOUNCE_INTERVAL_MS;
    if (due <= now) { texts.push(text); throttle.last.set(id, now); throttle.queued.delete(id); }
    else next = Math.min(next ?? due, due);
  }
  return { texts, next };
}
