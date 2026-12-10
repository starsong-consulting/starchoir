import { sessionUsage, type ProviderUsage } from '../protocol/src/usage.ts';
import { nativeContext } from './usage.ts';

const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
// A result's modelUsage and cost are cumulative; its usage is turn-scoped.
export function claudeTotals(result: Record<string, any>) {
  const rows = Object.values(result.modelUsage ?? {}) as Record<string, unknown>[];
  if (!rows.length) return;
  const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: result.total_cost_usd };
  for (const row of rows) {
    if (!row || !count(row.inputTokens) || !count(row.outputTokens) || !count(row.cacheReadInputTokens) || !count(row.cacheCreationInputTokens)) return;
    totals.input += row.inputTokens; totals.output += row.outputTokens; totals.cacheRead += row.cacheReadInputTokens; totals.cacheWrite += row.cacheCreationInputTokens;
  }
  totals.total = totals.input + totals.output + totals.cacheRead + totals.cacheWrite;
  return sessionUsage.safeParse(totals).data;
}
export function claudeContext(message: Record<string, any> | undefined, modelUsage: Record<string, any> | undefined) {
  if (!message || !modelUsage || !Object.hasOwn(modelUsage, message.model)) return;
  // Match Claude's status-line context numerator: input plus both input caches.
  const u = message.usage, parts = [u?.input_tokens, u?.cache_read_input_tokens, u?.cache_creation_input_tokens];
  return nativeContext(parts.every(count) ? parts.reduce((a, b) => a + b, 0) : null, modelUsage[message.model]?.contextWindow);
}

export function claudeAllowance(model: string, account?: Record<string, any>, event?: { info: Record<string, any>; at: number }): ProviderUsage {
  const result: ProviderUsage = { provider: 'claude', model, checkedAt: Date.now(), mode: 'unknown', status: 'unavailable', money: [], windows: [] };
  function add(key: 'five_hour' | 'seven_day', used: unknown, reset: unknown) {
    const usedPercent = typeof used === 'number' && Number.isFinite(used) && used >= 0 && used <= 1000 ? used : undefined;
    const resetsAt = count(reset) && reset <= 8.64e15 ? reset : undefined;
    if (usedPercent === undefined && resetsAt === undefined) return;
    result.windows.push({ kind: key === 'five_hour' ? 'primary' : 'secondary', seconds: key === 'five_hour' ? 18000 : 604800, usedPercent, resetsAt });
  }
  for (const key of ['five_hour', 'seven_day'] as const) {
    const window = account?.rate_limits?.[key];
    if (account?.rate_limits_available === true && window) add(key, window.utilization, typeof window.resets_at === 'string' ? Date.parse(window.resets_at) : undefined);
  }
  if (result.windows.length) result.source = 'session_estimate';
  else if (event) {
    for (const key of ['five_hour', 'seven_day'] as const) {
      const window = event.info.unifiedWindows?.[key] ?? (event.info.rateLimitType === key ? event.info : undefined);
      if (window) add(key, typeof window.utilization === 'number' ? window.utilization * 100 : undefined, count(window.resetsAt) ? window.resetsAt * 1000 : undefined);
    }
    result.observedAt = event.at; result.source = 'response_headers';
  }
  if (result.windows.length) { result.status = 'available'; result.mode = 'subscription'; }
  return result;
}
