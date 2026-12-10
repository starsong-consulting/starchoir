import { sharedUsageObservedAt, type ProviderUsage } from '../../../packages/protocol/src/usage.ts';
import { USAGE_FRESH_MS, WEEK_SECONDS } from './weekly-usage.ts';

const PREFIX = 'starchoir:weekly-history:';
const BUCKET_MS = 15 * 60_000;
const MAX_POINTS = 7 * 24 * 4 + 1;
const MAX_HISTORIES = 24;
export interface UsagePoint { at: number; percent: number; }
interface History { reset: number; points: UsagePoint[]; }

export function recordWeeklyHistory(storage: Storage, selection: string, data: ProviderUsage, now: number): UsagePoint[] {
  const window = data.status === 'available' ? data.windows.find(item => item.seconds === WEEK_SECONDS) : undefined;
  const percent = window?.usedPercent ?? (window?.limit !== undefined && window.limit > 0 && window.remaining !== undefined ? Math.max(0, (window.limit - window.remaining) / window.limit * 100) : undefined);
  const reset = window?.resetsAt; const at = sharedUsageObservedAt(data); const week = WEEK_SECONDS * 1000;
  if (percent === undefined || !Number.isFinite(percent) || percent < 0 || reset === undefined || !Number.isFinite(reset) || at === undefined || at > now + 60_000 || now - at > USAGE_FRESH_MS || reset <= now || reset - at > week || reset <= at) return [];
  const key = PREFIX + encodeURIComponent(data.provider === 'claude' ? `measured:${selection}` : selection);
  try {
    let history: History | undefined;
    const raw = storage.getItem(key);
    if (raw && raw.length < 100_000) {
      try {
        const candidate = JSON.parse(raw) as History;
        if (Number.isFinite(candidate.reset) && Math.abs(candidate.reset - reset) <= 120_000 && Array.isArray(candidate.points)) {
          const points = candidate.points.filter(point => point && Number.isFinite(point.at) && Number.isFinite(point.percent) && point.percent >= 0 && point.at >= reset - week - 120_000 && point.at < reset && point.at <= now + 60_000).sort((a, b) => a.at - b.at).slice(-MAX_POINTS);
          history = { reset, points };
        }
      } catch { /* Replace an invalid cache entry with the current reading. */ }
    }
    history ??= { reset, points: [] };
    const last = history.points.at(-1);
    if (!last || at > last.at) {
      if (last && Math.floor(last.at / BUCKET_MS) === Math.floor(at / BUCKET_MS)) history.points[history.points.length - 1] = { at, percent };
      else history.points.push({ at, percent });
    }
    history.points = history.points.slice(-MAX_POINTS);
    storage.setItem(key, JSON.stringify(history));
    const keys: { key: string; at: number }[] = [];
    for (let index = 0; index < storage.length; index++) {
      const name = storage.key(index); if (!name?.startsWith(PREFIX)) continue;
      try { const value = JSON.parse(storage.getItem(name) || '{}') as History; keys.push({ key: name, at: value.points?.at(-1)?.at ?? 0 }); } catch { keys.push({ key: name, at: 0 }); }
    }
    keys.sort((a, b) => b.at - a.at); for (const item of keys.slice(MAX_HISTORIES)) storage.removeItem(item.key);
    return history.points;
  } catch { return []; }
}
