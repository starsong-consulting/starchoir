import { jumpConversations, type JumpIdentity } from './jump-search.ts';
interface LinkedSession { id: string; machine: string; localId: string; controllable: boolean; lastSeen?: number; }
/** The conversation a session id names (machine/runtime/localId). localIds may contain ':' (claude:<uuid>) or '/'. */
export function sessionIdentity(id: string): { machine: string; localId: string } | undefined {
  const match = /^([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})\/([^\x00-\x1f\x7f]{1,128})$/.exec(id);
  return match ? { machine: match[1], localId: match[3] } : undefined;
}
function selectedIdentity(selected: string, sessions: LinkedSession[]) {
  return sessions.find(session => session.id === selected) ?? sessionIdentity(selected);
}
// Several runtimes of one conversation: the most recently seen one is the one the operator means.
const newest = <T extends LinkedSession>(rows: T[]) => [...rows].sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0) || a.id.localeCompare(b.id))[0];
export function sessionForAddress<T extends LinkedSession>(address: { machine: string; localId: string }, sessions: T[]): T | undefined {
  const matches = sessions.filter(row => row.machine === address.machine && row.localId === address.localId);
  return newest(matches.filter(row => row.controllable)) ?? newest(matches);
}
/** A link names a runtime that may be gone after a reload: this is the conversation's current session, if it differs. */
export function canonicalSession<T extends JumpIdentity>(selected: string, sessions: T[]): T | undefined {
  if (!selected) return;
  const resumed = resumedSession(selected, sessions);
  if (resumed) return resumed;
  const representatives = jumpConversations(sessions);
  if (representatives.some(session => session.id === selected)) return;
  const identity = selectedIdentity(selected, sessions);
  if (!identity) return;
  return newest(representatives.filter(session => session.machine === identity.machine && session.localId === identity.localId));
}
export function resumedSession<T extends LinkedSession>(selected: string, sessions: T[]): T | undefined {
  if (!selected) return;
  const original = sessions.find(session => session.id === selected);
  if (original?.controllable) return;
  const identity = selectedIdentity(selected, sessions);
  if (!identity) return;
  return newest(sessions.filter(session => session.controllable && session.machine === identity.machine && session.localId === identity.localId));
}
