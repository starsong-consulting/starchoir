export const JUMP_VISITS_KEY = 'starchoir-jump-visits-v1';
const DAY = 86_400_000;
const LIMIT = 500;
interface Scope { machine: string; localId: string; }
interface Visit extends Scope { count: number; at: number; }
const key = (scope: Scope) => JSON.stringify([scope.machine, scope.localId]);
export class JumpHistory {
  private entries = new Map<string, Visit>();
  constructor(private storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) { this.entries = this.read(); }
  private read(): Map<string, Visit> {
    try {
      const raw = this.storage?.getItem(JUMP_VISITS_KEY);
      if (!raw || raw.length > 262144) return new Map();
      const rows: unknown = JSON.parse(raw);
      if (!Array.isArray(rows) || rows.length > LIMIT) return new Map();
      return new Map(rows.flatMap((row: Visit) => row && typeof row.machine === 'string' && row.machine.length <= 128 && typeof row.localId === 'string' && row.localId.length <= 128 && Number.isSafeInteger(row.count) && row.count > 0 && row.count <= 1000 && Number.isSafeInteger(row.at) && row.at >= 0 ? [[key(row), { machine: row.machine, localId: row.localId, count: row.count, at: row.at }] as const] : []));
    } catch { return new Map(); }
  }
  record(scope: Scope, now = Date.now()) {
    for (const [id, row] of this.read()) {
      const prior = this.entries.get(id);
      this.entries.set(id, prior ? { ...row, count: Math.max(row.count, prior.count), at: Math.max(row.at, prior.at) } : row);
    }
    const id = key(scope); const prior = this.entries.get(id);
    this.entries.set(id, { machine: scope.machine, localId: scope.localId, count: Math.min(1000, (prior?.count ?? 0) + 1), at: now });
    const rows = [...this.entries.values()].filter(row => row.at >= now - 90 * DAY && row.at <= now + 60_000).sort((a, b) => b.at - a.at || key(a).localeCompare(key(b))).slice(0, LIMIT);
    this.entries = new Map(rows.map(row => [key(row), row]));
    try { this.storage?.setItem(JUMP_VISITS_KEY, JSON.stringify(rows)); } catch { /* Ranking still works in memory when storage is unavailable. */ }
  }
  lastOpened(scope: Scope) { return this.entries.get(key(scope))?.at; }
  score(scope: Scope, now = Date.now()) {
    const visit = this.entries.get(key(scope));
    if (!visit) return 0;
    const age = Math.max(0, now - visit.at);
    return 100 / (1 + age / DAY) + Math.min(150, Math.log2(visit.count + 1) * 25) / (1 + age / (7 * DAY));
  }
  clear() { this.entries.clear(); try { this.storage?.removeItem(JUMP_VISITS_KEY); } catch {} }
}
