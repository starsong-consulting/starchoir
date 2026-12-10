import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { usageWindow, type ProviderUsage } from '../protocol/src/usage.ts';

const account = z.object({ accountUuid: z.string().min(1) });
const config = z.object({ oauthAccount: account, cachedUsageUtilization: account.extend({
  fetchedAtMs: z.number().safe().int().positive(), utilization: z.record(z.string(), z.unknown()),
}) });
const reading = z.object({ utilization: z.number().nullish(), utilization_precise: z.number().nullish(), resets_at: z.string() });
const windows = [['five_hour', 'primary', 18_000], ['seven_day', 'secondary', 604_800]] as const;
const WEEK = windows[1][2];
// Claude includes fractional seconds and can round its time until reset differently per session.
const SAME_RESET_MS = 2000;

export function claudeAccountSnapshot(value: unknown, now: number) {
  const parsed = config.safeParse(value);
  if (!parsed.success) return;
  const { oauthAccount, cachedUsageUtilization: cache } = parsed.data;
  if (cache.accountUuid !== oauthAccount.accountUuid || cache.fetchedAtMs > now + 60_000) return;
  const published = windows.flatMap(([key, kind, seconds]) => {
    const raw = reading.safeParse(cache.utilization[key]).data;
    if (!raw) return [];
    const usedPercent = raw.utilization_precise ?? raw.utilization, resetsAt = Date.parse(raw.resets_at);
    if (usedPercent == null || resetsAt <= Math.max(cache.fetchedAtMs, now) || resetsAt - cache.fetchedAtMs > seconds * 1000 + SAME_RESET_MS) return [];
    const quota = usageWindow.safeParse({ kind, seconds, usedPercent, resetsAt }).data;
    return quota ? [quota] : [];
  });
  return { observedAt: cache.fetchedAtMs, windows: published };
}

type Snapshot = ReturnType<typeof claudeAccountSnapshot>;
const weeklyReset = (choices: ProviderUsage['windows']) => choices.find(w => w.seconds === WEEK)?.resetsAt;
export function applyClaudeAccountSnapshot(usage: ProviderUsage, sample: Snapshot): ProviderUsage {
  const reset = weeklyReset(usage.windows), measuredReset = sample && weeklyReset(sample.windows);
  if (!sample || reset === undefined || measuredReset === undefined || Math.abs(reset - measuredReset) > SAME_RESET_MS) return usage;
  return { ...usage, status: 'available', mode: 'subscription', source: 'account', observedAt: sample.observedAt, windows: sample.windows };
}

let cached: { stamp: string; value: Promise<Snapshot> } | undefined;
export async function readClaudeAccountUsage(usage: ProviderUsage): Promise<ProviderUsage> {
  if (weeklyReset(usage.windows) === undefined || process.env.CLAUDE_CODE_OAUTH_TOKEN || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_BASE_URL) return usage;
  const path = join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');
  try {
    const file = await stat(path), stamp = `${path}:${file.ino}:${file.mtimeMs}:${file.size}`;
    if (cached?.stamp !== stamp) cached = { stamp, value: readFile(path, 'utf8').then(text => claudeAccountSnapshot(JSON.parse(text), Date.now())).catch(() => undefined) };
    const sample = await cached.value;
    const now = Date.now();
    return applyClaudeAccountSnapshot(usage, sample && { ...sample, windows: sample.windows.filter(w => w.resetsAt! > now) });
  } catch { return usage; }
}
