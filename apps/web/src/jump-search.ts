import { conversationKey } from './conversation-key.ts';
interface JumpSession { thread?: { title?: string }; id?: string | number; localId?: string; runtime?: string; machine: string; status?: string; orderAt?: number; summary: { name?: string; cwd: string; createdAt?: number }; }
interface JumpRanking<T> { now?: number; usage?: (session: T, now: number) => number; connected?: boolean; }
export interface JumpIdentity { id: string; machine: string; localId: string; runtime: string; lastSeen: number; status: string; controllable: boolean; orderAt?: number; }
export function jumpConversations<T extends JumpIdentity>(sessions: T[]): T[] {
  // Keep all connected runtimes; only a conversation without one needs an offline representative.
  const best = new Map<string, T | null>(), keep = new Set<string>();
  for (const row of sessions) {
    const key = conversationKey(row);
    if (row.status === 'online' || row.status === 'stale') { keep.add(row.id); best.set(key, null); continue; }
    const old = best.get(key);
    if (old === undefined || old && (row.lastSeen > old.lastSeen || row.lastSeen === old.lastSeen && row.id.localeCompare(old.id) < 0)) best.set(key, row);
  }
  for (const row of best.values()) if (row) keep.add(row.id);
  return sessions.filter(row => keep.has(row.id));
}
export function shortJumpId(value: string, others: string[]) {
  let length = Math.min(8, value.length);
  while (length < value.length && others.some(other => other !== value && other.startsWith(value.slice(0, length)))) length++;
  return value.slice(0, length);
}
const normalize = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const boundary = (value: string, index: number) => index === 0 || !/[\p{L}\p{N}]/u.test(value[index - 1]);

function score(value: string, token: string): number | undefined {
  const exact = value.indexOf(token);
  if (exact >= 0) return 10_000 + token.length * 10 + (boundary(value, exact) ? 30 : 0) + (exact === 0 ? 20 : 0) - Math.min(value.length, 200) * .1;
  let end = 0; let result = 0;
  for (const character of token) {
    const index = value.indexOf(character, end);
    if (index < 0) return;
    result += (index === end ? 10 : 0) + (boundary(value, index) ? 5 : 0) - (index - end) * .5;
    end = index + character.length;
  }
  return result - value.length * .1;
}

export function jumpSessions<T extends JumpSession>(sessions: T[], query: string, machineLabel: (id: string) => string, ranking: JumpRanking<T> = {}): T[] {
  const tokens = normalize(query).trim().split(/\s+/u).filter(Boolean);
  const now = ranking.now ?? Date.now();
  const priority = (session: T) => {
    const connection = ranking.connected === false ? 0 : session.status === 'online' ? 1000 : session.status === 'stale' ? 500 : 0;
    // Heartbeat freshness is not conversation activity.
    const at = session.orderAt ?? session.summary.createdAt;
    const recent = at !== undefined && Number.isFinite(at) ? 200 / (1 + Math.max(0, now - at) / 86_400_000) : 0;
    return connection + recent + (ranking.usage?.(session, now) ?? 0);
  };
  if (!tokens.length) return sessions.map(session => ({ session, rank: priority(session) })).sort((a, b) => b.rank - a.rank).map(item => item.session);
  return sessions.flatMap((session, index) => {
    const fields = [[session.thread?.title || session.summary.name || '', 40], [session.summary.cwd, 0], [machineLabel(session.machine), 10]] as const;
    const normalized = fields.map(([value, weight]) => [normalize(value), weight] as const);
    const identifiers = [session.localId, session.runtime, session.id === undefined ? undefined : String(session.id)].filter((value): value is string => !!value).map(normalize);
    let total = 0;
    for (const token of tokens) {
      const scores = normalized.flatMap(([value, weight]) => { const match = score(value, token); return match === undefined ? [] : [match + weight]; });
      for (const identifier of identifiers) if (identifier.includes(token)) scores.push(12_000 + token.length * 10 + (identifier === token ? 100 : identifier.startsWith(token) ? 50 : 0));
      if (!scores.length) return [];
      total += Math.max(...scores);
    }
    return [{ session, index, score: total + priority(session) }];
  }).sort((a, b) => b.score - a.score || a.index - b.index).map(match => match.session);
}
