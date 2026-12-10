import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agyPoolNames, type ProviderUsage } from '../protocol/src/usage.ts';

const record = (v: unknown): Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
function fiveHours(value: unknown) {
  return typeof value === 'string' && /^(?:5|five)[ _-]?(?:h|hours?)$/i.test(value.trim());
}

type Bucket = Record<string, unknown>;
function enabledBuckets(group: Bucket) {
  return Array.isArray(group.buckets) ? group.buckets.map(record).filter(b => b.disabled !== true) : [];
}
function windowSeconds(bucket: Bucket) {
  if (fiveHours(bucket.window)) return 18_000;
  if (bucket.window === 'weekly') return 604_800;
}
function reading(bucket: Bucket): ProviderUsage['windows'][number] | undefined {
  const { remaining_fraction: fraction, reset_time: reset, remaining_amount: remaining } = bucket;
  const usedPercent = typeof fraction === 'number' && fraction >= 0 && fraction <= 1 ? 100 * (1 - fraction) : undefined;
  const at = typeof reset === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(reset) ? Date.parse(reset) : NaN;
  const resetsAt = Number.isSafeInteger(at) && at >= 0 ? at : undefined;
  const amount = typeof remaining === 'number' && Number.isSafeInteger(remaining) && remaining >= 0 && remaining <= 1e12 ? remaining : undefined;
  if (usedPercent === undefined && resetsAt === undefined && amount === undefined) return;
  const seconds = windowSeconds(bucket);
  return { kind: seconds === 604_800 ? 'secondary' : 'primary', ...(seconds ? { seconds } : {}), usedPercent, resetsAt, remaining: amount };
}
function windows(buckets: Bucket[]) {
  if (buckets.length === 1) return [reading(buckets[0])].filter(w => w !== undefined);
  return [18_000, 604_800].flatMap(seconds => {
    const matches = buckets.filter(b => windowSeconds(b) === seconds);
    const value = matches.length === 1 ? reading(matches[0]) : undefined;
    return value ? [value] : [];
  });
}
export function agyAllowance(value: unknown, model: string, checkedAt = Date.now()): ProviderUsage {
  const base = { provider: 'agy', model, checkedAt, mode: 'unknown' as const, windows: [], money: [] };
  const invalid: ProviderUsage = { ...base, status: 'unavailable', reason: 'invalid' };
  const root = record(value), command = record(root.command), groups = record(command.data).groups;
  if (root.status !== 'SUCCESS' || root.num_turns !== 0 || command.name !== 'usage' || !Array.isArray(groups)) return invalid;
  const report = groups.map(record);
  const account = { ...base, status: 'available' as const, source: 'account' as const };
  if (report.some(group => agyPoolNames.some(name => name === group.name))) {
    const family = /^gemini(?:[ ._-]|$)/i.test(model) ? agyPoolNames[0] : /^(?:claude|gpt)(?:[ ._-]|$)/i.test(model) ? agyPoolNames[1] : undefined;
    const pools = agyPoolNames.flatMap(name => {
      const matches = report.filter(group => group.name === name);
      if (matches.length !== 1) return [];
      const values = windows(enabledBuckets(matches[0]));
      return values.length ? [{ name, windows: values }] : [];
    });
    if (!family) return pools.length ? { ...account, pools } : invalid;
    const selected = pools.find(pool => pool.name === family);
    return selected ? { ...account, windows: selected.windows } : invalid;
  }
  // Older reports have no family names. Keep exact matches or a single account group.
  const exact = report.map(group => enabledBuckets(group).filter(b => group.name === model || b.name === model || b.id === model)).filter(b => b.length);
  const buckets = exact.length === 1 ? exact[0] : report.length === 1 ? enabledBuckets(report[0]) : [];
  const values = windows(buckets);
  return values.length ? { ...account, windows: values } : invalid;
}

// End stdin even if the CLI requests interactive authorization. Never forward either output stream.
function output(executable: string, args: string[], cwd: string, signal: AbortSignal) {
  return new Promise<{ code: number; stdout: string }>((resolve, reject) => {
    const child = execFile(executable, args, { cwd, signal, maxBuffer: 64 * 1024, timeout: 8000, killSignal: 'SIGKILL' }, (error, stdout) => {
      if (!error || error.code === 2) resolve({ code: error ? 2 : 0, stdout });
      else reject(Error('Usage command unavailable'));
    });
    child.stdin?.on('error', () => {}).end();
  });
}
export async function readAgyAllowance(executable: string, model: string, signal: AbortSignal): Promise<ProviderUsage> {
  const unavailable = (reason: ProviderUsage['reason']): ProviderUsage => ({ provider: 'agy', model, checkedAt: Date.now(), mode: 'unknown', status: 'unavailable', reason, windows: [], money: [] });
  const cwd = await mkdtemp(join(tmpdir(), 'starchoir-agy-usage-'));
  try {
    const stop = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
    // Before 1.1.11 a print-mode slash command is not guaranteed to be a read-only report.
    const info = await output(executable, ['--version'], cwd, stop);
    const version = info.code === 0 && /^(\d+)\.(\d+)\.(\d+)$/.exec(info.stdout.trim());
    if (!version || +version[1] !== 1 || +version[2] < 1 || (+version[2] === 1 && +version[3] < 11)) return unavailable('unsupported');
    const report = await output(executable, ['-p', '/usage', '--output-format', 'json'], cwd, stop);
    const data = record(JSON.parse(report.stdout));
    if (report.code !== 0) {
      if (data.status === 'ERROR' && data.num_turns === 0 && typeof data.error === 'string' && data.error.startsWith('/usage failed: not available with a Gemini API key;')) return unavailable('unsupported');
      return unavailable('invalid');
    }
    return agyAllowance(data, model);
  } catch { return unavailable('network'); }
  finally { await rm(cwd, { recursive: true, force: true }); }
}
