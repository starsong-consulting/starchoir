import type { Summary } from '../protocol/src/index.ts';
import { sessionUsage, type SessionUsage, type ProviderUsage } from '../protocol/src/usage.ts';

type Context = NonNullable<Summary['context']>;
const count = (value: unknown): number | undefined => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};

export function nativeContext(used: unknown, size: unknown): Context | undefined {
  const contextWindow = count(size);
  if (contextWindow) return { tokens: count(used) ?? null, contextWindow };
}

export function nativeTokens(value: unknown, harness: 'codex' | 'agy'): SessionUsage | undefined {
  const usage = record(value), total = count(usage.totalTokens);
  if (total === undefined) return;
  const input = count(usage.inputTokens), output = count(usage.outputTokens);
  if (harness === 'agy') return { input, output, cacheRead: count(usage.cachedReadTokens), cacheWrite: count(usage.cachedWriteTokens), total };
  // Codex includes cached reads in inputTokens and reasoning in outputTokens.
  const cacheRead = count(usage.cachedInputTokens);
  return { input: input !== undefined && cacheRead !== undefined && input >= cacheRead ? input - cacheRead : undefined, output, cacheRead, total };
}

export function addPromptUsage(previous: SessionUsage | undefined, prompt: SessionUsage): SessionUsage | undefined {
  if (!previous) return prompt;
  const sum: SessionUsage = { total: previous.total + prompt.total };
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite'] as const) {
    if (previous[key] !== undefined && prompt[key] !== undefined) sum[key] = previous[key] + prompt[key];
  }
  const parsed = sessionUsage.safeParse(sum);
  return parsed.success ? parsed.data : undefined;
}

export function codexAllowance(value: unknown, model: string, checkedAt = Date.now()): ProviderUsage {
  const response = record(value);
  const limits = record(record(response.rateLimitsByLimitId).codex ?? response.rateLimits);
  const result: ProviderUsage = { provider: 'codex', model, mode: 'unknown', checkedAt, status: 'unavailable', windows: [], money: [] };
  for (const kind of ['primary', 'secondary'] as const) {
    const window = record(limits[kind]), usedPercent = window.usedPercent;
    if (typeof usedPercent !== 'number' || !Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 1000) continue;
    const minutes = count(window.windowDurationMins), reset = count(window.resetsAt);
    result.windows.push({ kind, usedPercent, ...(minutes && minutes <= 525600 ? { seconds: minutes * 60 } : {}), ...(reset !== undefined && reset <= 8.64e12 ? { resetsAt: reset * 1000 } : {}) });
  }
  if (typeof limits.planType === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(limits.planType)) result.plan = limits.planType;
  const credits = record(limits.credits);
  if (typeof credits.unlimited === 'boolean') {
    const balance = typeof credits.balance === 'string' && /^\d+(?:\.\d+)?$/.test(credits.balance) ? Number(credits.balance) : credits.balance;
    result.credits = { unlimited: credits.unlimited, ...(typeof balance === 'number' && balance >= 0 && balance <= 1e12 ? { remaining: balance } : {}) };
  }
  if (result.plan || result.windows.length || result.credits) { result.status = 'available'; result.source = 'account'; }
  return result;
}
