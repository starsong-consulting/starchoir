import { z } from 'zod';
const identifier = z.string().min(1).max(64).regex(/^[A-Za-z0-9_.-]+$/);
const modelId = z.string().min(1).max(512).regex(/^[^\x00-\x1f\x7f]*$/);
const timestamp = z.number().int().nonnegative().safe();
const amount = z.number().finite().min(0).max(1e12);
export const usageModel = z.object({ provider: identifier, model: modelId }).strict();
export const billingMode = z.enum(['subscription', 'api', 'unknown']);
// reconnecting: the harness is retrying a failed model connection inside a running turn; attempt counts the retries so far.
export const providerFailure = z.object({ kind: z.enum(['usage_limit', 'rate_limit', 'authentication', 'context_limit', 'provider_error', 'reconnecting']), provider: identifier, model: modelId, at: timestamp, retryAt: timestamp.optional(), attempt: z.number().int().min(1).max(100_000).optional(), detail: z.string().max(200).regex(/^[^\x00-\x1f\x7f]*$/).optional() }).strict();
export type ProviderFailure = z.infer<typeof providerFailure>;
export function failureLabel(failure: Pick<ProviderFailure, 'kind'>) {
  return { usage_limit: 'Usage limit reached', rate_limit: 'Rate limit reached', authentication: 'Provider authentication failed', context_limit: 'Context limit reached', provider_error: 'Provider request failed', reconnecting: 'Reconnecting to the model provider' }[failure.kind];
}
export const sessionUsage = z.object({ input: timestamp.optional(), output: timestamp.optional(), cacheRead: timestamp.optional(), cacheWrite: timestamp.optional(), total: timestamp, cost: amount.optional() }).strict();
export type SessionUsage = z.infer<typeof sessionUsage>;
export const usageWindow = z.object({ kind: z.enum(['primary', 'secondary', 'requests', 'tokens', 'free_requests']), seconds: z.number().int().positive().max(31_536_000).optional(), usedPercent: z.number().finite().min(0).max(1000).optional(), limit: amount.optional(), remaining: amount.optional(), resetsAt: timestamp.optional() }).strict();
export const agyPoolNames = ['Gemini Models', 'Claude and GPT models'] as const;
const agyPool = z.object({ name: z.enum(agyPoolNames), windows: z.array(usageWindow).min(1).max(2) }).strict();
export const moneyUsage = z.object({ kind: z.enum(['balance', 'key_limit', 'budget', 'daily', 'weekly', 'monthly', 'total']), currency: z.enum(['USD', 'CNY']), remaining: z.number().finite().min(-1e12).max(1e12).optional(), used: amount.optional(), limit: amount.optional(), resetsAt: timestamp.optional() }).strict();
export const providerUsage = z.object({ provider: identifier, model: modelId, mode: billingMode, status: z.enum(['available', 'unavailable']), source: z.enum(['account', 'response_headers', 'session_estimate']).optional(), reason: z.enum(['unsupported', 'credentials', 'network', 'limited', 'invalid']).optional(), checkedAt: timestamp, observedAt: timestamp.optional(), plan: z.string().min(1).max(32).regex(/^[a-z][a-z0-9_-]*$/).optional(), blocked: z.boolean().optional(), windows: z.array(usageWindow).max(4), pools: z.array(agyPool).min(1).max(2).optional(), money: z.array(moneyUsage).max(8), credits: z.object({ remaining: amount.optional(), unlimited: z.boolean() }).strict().optional() }).strict();
export type ProviderUsage = z.infer<typeof providerUsage>;
/** Claude's per-process get_usage and header estimates are not account-wide observations. */
export const sharedUsageObservedAt = (usage: ProviderUsage) => usage.provider === 'claude'
  ? usage.source === 'account' ? usage.observedAt : undefined
  : usage.observedAt ?? usage.checkedAt;
export const USAGE_PROVENANCE_HEADER = 'x-starchoir-usage-provenance';
export const usageRequestFrame = z.object({ v: z.literal(1), type: z.literal('usage_request'), id: z.string().uuid(), runtime: z.string().uuid(), localId: z.string().min(1).max(128), provider: identifier, model: modelId, provenance: z.literal(true).optional() }).strict();
export const usageResponseFrame = z.object({ v: z.literal(1), type: z.literal('usage_response'), id: z.string().uuid(), result: providerUsage.nullable() }).strict();
/** One provider account's current week: allowance readings, hourly token activity (weighted) and one conversation's estimated share of the rise. */
export const usageHistory = z.object({ provider: identifier, resetsAt: timestamp, points: z.array(z.object({ at: timestamp, percent: z.number().finite().min(0).max(1000) }).strict()).max(400), activity: z.array(z.object({ at: timestamp, total: z.number().finite().min(0), mine: z.number().finite().min(0) }).strict()).max(200), sessionPercent: z.number().finite().min(0).max(1000) }).strict();
export type UsageHistory = z.infer<typeof usageHistory>;
