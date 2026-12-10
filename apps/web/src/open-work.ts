import type { SessionFocus, FocusState } from '../../../packages/protocol/src/focus.ts';

export interface OpenWorkSession { id: string; machine: string; localId: string; status?: string; summary: { focus?: SessionFocus } }
export interface OpenWorkEntry<T extends OpenWorkSession> { session: T; focus: SessionFocus; stale: boolean }
export const OPEN_WORK_GROUPS: { state: Exclude<FocusState, 'idle'>; title: string }[] = [
  { state: 'waiting_user', title: 'Waiting for you' },
  { state: 'next', title: 'Next up' },
  { state: 'waiting_external', title: 'Blocked elsewhere' },
  { state: 'working', title: 'In progress' },
];
/** Entries older than this are likely forgotten rather than pending. */
export const OPEN_WORK_STALE_MS = 3 * 86_400_000;

/** One entry per conversation (the newest across runtimes), grouped by state, oldest first so deferred work surfaces. */
export function openWork<T extends OpenWorkSession>(sessions: T[], now: number) {
  const newest = new Map<string, T>();
  for (const session of sessions) {
    const focus = session.summary.focus; if (!focus) continue;
    const key = JSON.stringify([session.machine, session.localId]); const seen = newest.get(key);
    if (!seen || seen.summary.focus!.at < focus.at || (seen.summary.focus!.at === focus.at && session.status === 'online')) newest.set(key, session);
  }
  const entries = [...newest.values()].map(session => ({ session, focus: session.summary.focus!, stale: now - session.summary.focus!.at > OPEN_WORK_STALE_MS }));
  const groups = OPEN_WORK_GROUPS.map(group => ({ ...group, entries: entries.filter(entry => entry.focus.state === group.state).sort((a, b) => a.focus.at - b.focus.at) })).filter(group => group.entries.length);
  return { groups, open: entries.length - entries.filter(entry => entry.focus.state === 'idle').length, idle: entries.filter(entry => entry.focus.state === 'idle').map(entry => entry.session) };
}
