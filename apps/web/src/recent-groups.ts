export const RECENT_GROUPS_KEY = 'starchoir-recent-groups-v1';
export type RecentGroupId = 'hour' | 'today' | 'yesterday' | 'week' | 'month' | 'older';
export interface RecentGroup<T> { id: RecentGroupId; label: string; sessions: T[] }
const order: { id: RecentGroupId; label: string }[] = [
  { id: 'hour', label: 'Recently active' },
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'week', label: 'Last 7 days' },
  { id: 'month', label: 'Last 30 days' },
  { id: 'older', label: 'Older' },
];
export function decodeRecentGroups(raw: string | null): boolean {
  return raw === null ? true : raw === '1';
}
export function readRecentGroups(storage: Pick<Storage, 'getItem'>): boolean {
  try { return decodeRecentGroups(storage.getItem(RECENT_GROUPS_KEY)); } catch { return true; }
}
export function writeRecentGroups(storage: Pick<Storage, 'setItem'>, value: boolean) {
  try { storage.setItem(RECENT_GROUPS_KEY, value ? '1' : '0'); } catch { /* The view still changes in this tab. */ }
}
interface Groupable { orderAt?: number; lastSeen: number; summary: { createdAt?: number } }
export function recentGroupId(at: number, now: number): RecentGroupId {
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const start = today.getTime(); const yesterday = start - 86_400_000; const week = start - 6 * 86_400_000; const month = start - 29 * 86_400_000;
  if (at >= now - 3_600_000) return 'hour';
  if (at >= start) return 'today';
  if (at >= yesterday) return 'yesterday';
  if (at >= week) return 'week';
  if (at >= month) return 'month';
  return 'older';
}
export function groupByRecent<T extends Groupable>(sessions: T[], now = Date.now(), timestamp?: (session: T) => number | undefined): RecentGroup<T>[] {
  const groups = new Map<RecentGroupId, T[]>(order.map(group => [group.id, []]));
  for (const session of sessions) {
    const value = timestamp?.(session);
    const at = Number.isFinite(value) ? value! : Number.isFinite(session.orderAt) ? session.orderAt! : Number.isFinite(session.summary.createdAt) ? session.summary.createdAt! : session.lastSeen;
    groups.get(recentGroupId(at, now))!.push(session);
  }
  return order.flatMap(({ id, label }) => { const rows = groups.get(id)!; return rows.length ? [{ id, label, sessions: rows }] : []; });
}
