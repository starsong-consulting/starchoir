type SessionRef = { getSessionId(): string };
type Reservation = { sessionId: string; sentAt?: number };
// Shared with pi-intercom and pi-subagents while Pi #5581 requires user-prompt wakes.
const key = Symbol.for('pi.idle-wake.v1');
const shared = globalThis as typeof globalThis & { [key]?: WeakMap<object, Reservation> };
const reservations = shared[key] ??= new WeakMap();
export function reserveIdleWake(session: SessionRef | undefined, now = Date.now()): boolean {
  if (!session) return true;
  const sessionId = session.getSessionId();
  const current = reservations.get(session);
  if (current?.sessionId === sessionId && current.sentAt !== undefined && now - current.sentAt < 10_000) return false;
  reservations.set(session, { sessionId, sentAt: now });
  return true;
}
export function releaseIdleWake(session: SessionRef) { reservations.delete(session); }
