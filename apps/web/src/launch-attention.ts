export const NEW_SESSIONS_KEY = 'starchoir-new-sessions-v1';
export interface NewSession { machine: string; localId: string; }
export function readNewSessions(): NewSession[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(NEW_SESSIONS_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((row): row is NewSession => !!row && typeof row === 'object' && typeof row.machine === 'string' && row.machine.length > 0 && row.machine.length <= 128 && typeof row.localId === 'string' && row.localId.length > 0 && row.localId.length <= 128).slice(0, 20) : [];
  } catch { return []; }
}
