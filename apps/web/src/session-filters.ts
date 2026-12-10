export const SESSION_FILTERS_KEY = 'starchoir-session-filters-v1';
export const CONNECTION_FILTERS = [{ value: '', label: 'All connections' }, { value: 'connected', label: 'Online' }, { value: 'offline', label: 'Offline' }, { value: 'stale', label: 'Stale' }] as const;
export const ACTIVITY_FILTERS = [{ value: '', label: 'All activity' }, { value: 'idle', label: 'Idle' }, { value: 'busy', label: 'Busy' }, { value: 'waiting', label: 'Waiting for input' }, { value: 'queued', label: 'Queued' }, { value: 'compacting', label: 'Compacting' }, { value: 'unknown', label: 'Unknown' }] as const;
export type SessionConnection = Exclude<typeof CONNECTION_FILTERS[number]['value'], ''>;
export interface SessionFilters { connection: typeof CONNECTION_FILTERS[number]['value']; activity: typeof ACTIVITY_FILTERS[number]['value']; }
export function decodeSessionFilters(raw: string | null): SessionFilters {
  try { const saved = JSON.parse(raw ?? 'null'); return { connection: CONNECTION_FILTERS.find(option => option.value === saved?.connection)?.value ?? '', activity: ACTIVITY_FILTERS.find(option => option.value === saved?.activity)?.value ?? '' }; }
  catch { return { connection: '', activity: '' }; }
}
export function readSessionFilters(): SessionFilters { try { return decodeSessionFilters(window.localStorage.getItem(SESSION_FILTERS_KEY)); } catch { return { connection: '', activity: '' }; } }
export function sessionConnection(status: string, activity: string, stale: boolean): SessionConnection {
  return status === 'offline' || activity === 'offline' ? 'offline' : stale || status === 'stale' ? 'stale' : 'connected';
}
export function matchesSessionFilters(filters: SessionFilters, connection: SessionConnection, activity: string, labelsView = false) {
  const group = activity === 'background' ? 'idle' : activity === 'background-wait' ? 'busy' : activity;
  return !(labelsView && connection === 'offline') && (!filters.connection || filters.connection === connection) && (!filters.activity || filters.activity === group);
}
