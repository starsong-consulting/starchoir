import type { Store } from './store.ts';
import { sharedUsageObservedAt, type ProviderUsage, type SessionUsage } from '../../../packages/protocol/src/usage.ts';
import type { UsageHistory as UsageHistoryView } from '../../../packages/protocol/src/usage.ts';

const WEEK_MS = 7 * 86_400_000;
const BUCKET_MS = 3_600_000;
const KEEP_MS = 5 * WEEK_MS;
// One account's weekly window keeps the same reset time all week; readings within this distance belong to it.
const RESET_TOLERANCE_MS = 10 * 60_000;
// Readings closer together than this replace each other, so a busy dashboard does not grow the table.
const READING_SPACING_MS = 5 * 60_000;

/** Relative price of each token kind, roughly as subscription allowances count them; cached input is cheap, output dear. */
export function usageWeight(usage: SessionUsage) {
  if (usage.input === undefined && usage.output === undefined) return usage.total;
  return (usage.input ?? 0) + (usage.output ?? 0) * 5 + (usage.cacheWrite ?? 0) * 1.25 + (usage.cacheRead ?? 0) * 0.1;
}
export function weeklyWindow(usage: ProviderUsage) {
  const window = usage.status === 'available' ? usage.windows.find(item => item.seconds === WEEK_MS / 1000) : undefined;
  const percent = window?.usedPercent ?? (window?.limit && window.remaining !== undefined ? Math.max(0, (window.limit - window.remaining) / window.limit * 100) : undefined);
  return percent === undefined || window?.resetsAt === undefined ? undefined : { percent, resetsAt: window.resetsAt };
}

/**
 * Weekly allowance readings per provider account and hourly token activity per conversation, so the dashboard
 * can draw the whole week and show what one session contributed. An account is told apart by its reset time.
 */
const accountProvider = (provider: string) => provider === 'anthropic' ? 'claude' : provider;
const sourceKey = (provider: string, machine: string) => JSON.stringify([provider, machine]);
type Reading = { provider: string; machine: string; resetsAt: number; at: number; percent: number };
type Point = { at: number; percent: number };
type Account = { provider: string; resetsAt: number; points: Point[]; activity: { at: number; total: number }[] };

function hourlyPoints(points: Point[]) {
  const hourly = new Map(points.map(p => [Math.floor(p.at / BUCKET_MS), p]));
  return [...new Set([points[0], ...hourly.values()])];
}

// A bucket crossing an account switch cannot be split from the hourly totals.
function bucketMatches(series: Reading[], at: number, reset: number) {
  const last = series.findLastIndex(r => r.at < at + BUCKET_MS);
  if (last < 0) return false;
  let first = last; while (first > 0 && series[first].at > at) first--;
  return series.slice(first, last + 1).every(r => Math.abs(r.resetsAt - reset) <= RESET_TOLERANCE_MS);
}
export class UsageHistory {
  private cursors = new Map<string, number>();
  private pruned = 0;
  constructor(private store: Store, private clock: () => number = Date.now) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS usage_readings(provider TEXT NOT NULL,machine TEXT NOT NULL,at INTEGER NOT NULL,percent REAL NOT NULL,resetsAt INTEGER NOT NULL,PRIMARY KEY(provider,machine,at));
      CREATE TABLE IF NOT EXISTS usage_activity(machine TEXT NOT NULL,localId TEXT NOT NULL,provider TEXT NOT NULL,bucket INTEGER NOT NULL,weight REAL NOT NULL,PRIMARY KEY(machine,localId,provider,bucket));
      CREATE TABLE IF NOT EXISTS usage_cursors(machine TEXT NOT NULL,localId TEXT NOT NULL,weight REAL NOT NULL,PRIMARY KEY(machine,localId));
      CREATE INDEX IF NOT EXISTS usage_activity_bucket ON usage_activity(provider,bucket);`);
    const columns = store.db.prepare('PRAGMA table_info(usage_readings)').all() as { name: string }[];
    if (!columns.some(column => column.name === 'measured')) store.db.exec('ALTER TABLE usage_readings ADD COLUMN measured INTEGER NOT NULL DEFAULT 0');
    // Keep legacy readings for inspection, but do not use undated Claude estimates in account charts.
    store.db.exec(`CREATE VIEW IF NOT EXISTS usage_account_readings AS
      SELECT provider,machine,at,percent,resetsAt FROM usage_readings WHERE provider<>'claude' OR measured=1;`);
    // Pi reports the Anthropic account as `anthropic`, the Claude harness as `claude`: one account, one series.
    // Pi reads the provider's usage endpoint, so its readings count as measured.
    store.db.exec(`INSERT OR IGNORE INTO usage_readings(provider,machine,at,percent,resetsAt,measured) SELECT 'claude',machine,at,percent,resetsAt,1 FROM usage_readings WHERE provider='anthropic';
      DELETE FROM usage_readings WHERE provider='anthropic';
      INSERT INTO usage_activity(machine,localId,provider,bucket,weight) SELECT machine,localId,'claude',bucket,weight FROM usage_activity WHERE provider='anthropic' ON CONFLICT(machine,localId,provider,bucket) DO UPDATE SET weight=weight+excluded.weight;
      DELETE FROM usage_activity WHERE provider='anthropic';`);
    // Pay-per-use spend: dollars per provider and hour, from the cost totals of sessions not on a subscription.
    store.db.exec(`CREATE TABLE IF NOT EXISTS usage_spend(machine TEXT NOT NULL,localId TEXT NOT NULL,provider TEXT NOT NULL,bucket INTEGER NOT NULL,cost REAL NOT NULL,PRIMARY KEY(machine,localId,provider,bucket));
      CREATE INDEX IF NOT EXISTS usage_spend_bucket ON usage_spend(bucket);
      CREATE TABLE IF NOT EXISTS usage_spend_cursors(machine TEXT NOT NULL,localId TEXT NOT NULL,cost REAL NOT NULL,PRIMARY KEY(machine,localId));`);
  }
  reading(machine: string, usage: ProviderUsage) {
    const provider = accountProvider(usage.provider), measured = usage.provider === 'anthropic' || usage.observedAt !== undefined;
    const week = weeklyWindow(usage); const now = this.clock(), at = sharedUsageObservedAt(usage);
    if (!week || at === undefined || week.resetsAt <= Math.max(at, now) || week.resetsAt - at > WEEK_MS || at > now + 60_000) return;
    const last = this.store.db.prepare('SELECT at,resetsAt FROM usage_account_readings WHERE provider=? AND machine=? ORDER BY at DESC LIMIT 1').get(provider, machine) as { at: number; resetsAt: number } | undefined;
    if (last && at <= last.at) return;
    this.store.transaction(() => {
      if (last && at - last.at < READING_SPACING_MS && Math.abs(last.resetsAt - week.resetsAt) <= RESET_TOLERANCE_MS) this.store.db.prepare('DELETE FROM usage_readings WHERE provider=? AND machine=? AND at=?').run(provider, machine, last.at);
      this.store.db.prepare('INSERT OR REPLACE INTO usage_readings(provider,machine,at,percent,resetsAt,measured) VALUES (?,?,?,?,?,?)').run(provider, machine, at, week.percent, week.resetsAt, Number(measured));
    });
    this.prune(now);
  }
  /** Session totals are cumulative per run; a lower total means a new run started from zero. */
  activity(machine: string, localId: string, model: string | undefined, usage: SessionUsage | undefined, billing?: string) {
    const provider = model && accountProvider(model.slice(0, model.indexOf('/'))); if (!usage || !provider) return;
    if (billing === 'api' && usage.cost !== undefined) this.spend(machine, localId, provider, usage.cost);
    const key = JSON.stringify([machine, localId]); const weight = usageWeight(usage);
    let previous = this.cursors.get(key);
    if (previous === undefined) previous = (this.store.db.prepare('SELECT weight FROM usage_cursors WHERE machine=? AND localId=?').get(machine, localId) as { weight: number } | undefined)?.weight;
    if (previous === weight) return;
    const delta = previous === undefined ? 0 : weight >= previous ? weight - previous : weight;
    this.cursors.set(key, weight); if (this.cursors.size > 2000) this.cursors.delete(this.cursors.keys().next().value!);
    this.store.transaction(() => {
      this.store.db.prepare('INSERT INTO usage_cursors VALUES (?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET weight=excluded.weight').run(machine, localId, weight);
      if (delta > 0) this.store.db.prepare('INSERT INTO usage_activity VALUES (?,?,?,?,?) ON CONFLICT(machine,localId,provider,bucket) DO UPDATE SET weight=weight+excluded.weight').run(machine, localId, provider, Math.floor(this.clock() / BUCKET_MS) * BUCKET_MS, delta);
    });
  }
  /** The current week of the account this machine last read for the provider, with one conversation's share. */
  view(requested: string, machine: string, localId: string): UsageHistoryView | undefined {
    const provider = accountProvider(requested);
    const now = this.clock(), { sources, bySource } = this.accountWindows(now);
    const account = bySource.get(sourceKey(provider, machine));
    if (!account) return;
    const { resetsAt, points } = account;
    const rows = this.store.db.prepare(`SELECT a.machine,a.bucket,sum(a.weight) AS total,sum(CASE WHEN a.machine=? AND a.localId=? THEN a.weight ELSE 0 END) AS mine
      FROM usage_activity a JOIN machines m ON m.id=a.machine AND NOT m.revoked WHERE a.provider=? AND a.bucket BETWEEN ? AND ?
      GROUP BY a.machine,a.bucket ORDER BY a.bucket`).all(machine, localId, provider, Math.floor((resetsAt - WEEK_MS) / BUCKET_MS) * BUCKET_MS, now) as { machine: string; bucket: number; total: number; mine: number }[];
    const activity: { bucket: number; total: number; mine: number }[] = [];
    for (const row of rows) {
      const key = sourceKey(provider, row.machine);
      if (bySource.get(key) !== account || !bucketMatches(sources.get(key)!, row.bucket, resetsAt)) continue;
      const last = activity.at(-1);
      if (last?.bucket === row.bucket) { last.total += row.total; last.mine += row.mine; }
      else activity.push({ bucket: row.bucket, total: row.total, mine: row.mine });
    }
    // Each rise in the reading is split by the activity share in that interval.
    let share = 0;
    for (let index = 1; index < points.length; index++) {
      const rise = points[index].percent - points[index - 1].percent; if (rise <= 0) continue;
      const from = Math.floor(points[index - 1].at / BUCKET_MS) * BUCKET_MS, to = points[index].at;
      let total = 0, mine = 0; for (const bucket of activity) if (bucket.bucket >= from && bucket.bucket < to) { total += bucket.total; mine += bucket.mine; }
      if (total > 0) share += rise * mine / total;
    }
    return { provider, resetsAt, points: hourlyPoints(points), activity: activity.map(row => ({ at: row.bucket, total: Math.round(row.total), mine: Math.round(row.mine) })), sessionPercent: Math.round(share * 10) / 10 };
  }
  /** Cost totals are cumulative per run like token totals; a lower total starts a new run. */
  private spend(machine: string, localId: string, provider: string, cost: number) {
    const previous = (this.store.db.prepare('SELECT cost FROM usage_spend_cursors WHERE machine=? AND localId=?').get(machine, localId) as { cost: number } | undefined)?.cost;
    if (previous === cost) return;
    const delta = previous === undefined ? 0 : cost >= previous ? cost - previous : cost;
    this.store.transaction(() => {
      this.store.db.prepare('INSERT INTO usage_spend_cursors VALUES (?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET cost=excluded.cost').run(machine, localId, cost);
      if (delta > 0) this.store.db.prepare('INSERT INTO usage_spend VALUES (?,?,?,?,?) ON CONFLICT(machine,localId,provider,bucket) DO UPDATE SET cost=cost+excluded.cost').run(machine, localId, provider, Math.floor(this.clock() / BUCKET_MS) * BUCKET_MS, delta);
    });
  }
  private accountWindows(now: number) {
    const start = now - WEEK_MS;
    const rows = this.store.db.prepare(`SELECT r.* FROM usage_account_readings r JOIN machines m ON m.id=r.machine AND NOT m.revoked WHERE r.at BETWEEN ? AND ? ORDER BY at`).all(start - RESET_TOLERANCE_MS, now) as Reading[];
    const sources = new Map<string, Reading[]>();
    for (const r of rows) { const k = sourceKey(r.provider, r.machine); if (!sources.has(k)) sources.set(k, []); sources.get(k)!.push(r); }
    const accounts: Account[] = [];
    const bySource = new Map<string, Account>();
    for (const [k, series] of sources) {
      const { provider, resetsAt } = series.at(-1)!; if (resetsAt <= now) continue;
      let account = accounts.find(a => a.provider === provider && Math.abs(a.resetsAt - resetsAt) <= RESET_TOLERANCE_MS);
      if (!account) { account = { provider, resetsAt, points: [], activity: [] }; accounts.push(account); }
      bySource.set(k, account);
      for (const r of series) if (Math.abs(r.resetsAt - resetsAt) <= RESET_TOLERANCE_MS && r.at >= resetsAt - WEEK_MS - RESET_TOLERANCE_MS) account.points.push({ at: r.at, percent: r.percent });
    }
    for (const account of accounts) {
      const byTime = new Map(account.points.map(point => [point.at, point]));
      account.points = [...byTime.values()].sort((a, b) => a.at - b.at);
    }
    return { sources, accounts, bySource };
  }
  overview() {
    const now = this.clock(), start = now - WEEK_MS;
    const { sources, accounts, bySource } = this.accountWindows(now);
    const activity = this.store.db.prepare(`SELECT a.provider,a.machine,a.bucket AS at,sum(a.weight) AS total FROM usage_activity a JOIN machines m ON m.id=a.machine AND NOT m.revoked WHERE a.bucket BETWEEN ? AND ? GROUP BY a.provider,a.machine,a.bucket ORDER BY a.bucket`).all(Math.floor(start / BUCKET_MS) * BUCKET_MS, now) as { provider: string; machine: string; at: number; total: number }[];
    const all = new Map<number, number>();
    for (const b of activity) {
      all.set(b.at, (all.get(b.at) ?? 0) + b.total);
      const k = sourceKey(b.provider,b.machine), account = bySource.get(k);
      if (!account || b.at < Math.floor((account.resetsAt - WEEK_MS) / BUCKET_MS) * BUCKET_MS || !bucketMatches(sources.get(k)!, b.at, account.resetsAt)) continue;
      const bucket = account.activity.at(-1); if (bucket?.at === b.at) bucket.total += b.total; else account.activity.push({ at: b.at, total: b.total });
    }
    for (const a of accounts) a.points = hourlyPoints(a.points);
    const spendRows = this.store.db.prepare(`SELECT s.provider,s.bucket AS at,sum(s.cost) AS cost FROM usage_spend s JOIN machines m ON m.id=s.machine AND NOT m.revoked WHERE s.bucket BETWEEN ? AND ? GROUP BY s.provider,s.bucket ORDER BY s.bucket`).all(Math.floor(start / BUCKET_MS) * BUCKET_MS, now) as { provider: string; at: number; cost: number }[];
    const spend = new Map<string, { provider: string; total: number; points: { at: number; total: number }[] }>();
    for (const row of spendRows) {
      const series = spend.get(row.provider) ?? { provider: row.provider, total: 0, points: [] }; spend.set(row.provider, series);
      series.total += row.cost; series.points.push({ at: row.at, total: Math.round(series.total * 100) / 100 });
    }
    return { at: now, spend: [...spend.values()].map(series => ({ ...series, total: Math.round(series.total * 100) / 100 })).sort((a, b) => b.total - a.total), accounts: accounts.sort((a,b) => a.provider.localeCompare(b.provider) || a.resetsAt-b.resetsAt), activity: Array.from(all, ([at,total]) => ({ at,total })) };
  }
  private prune(now: number) {
    if (now - this.pruned < 3_600_000) return; this.pruned = now;
    this.store.db.prepare('DELETE FROM usage_readings WHERE at<?').run(now - KEEP_MS);
    this.store.db.prepare('DELETE FROM usage_activity WHERE bucket<?').run(now - KEEP_MS);
    this.store.db.prepare('DELETE FROM usage_spend WHERE bucket<?').run(now - KEEP_MS);
  }
}
