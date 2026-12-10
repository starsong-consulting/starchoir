import test from 'node:test';
import assert from 'node:assert/strict';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { fetchProviderUsage, failureContent, messageFailure, modelBilling, parseAccountUsage, ProviderMonitor, responseUsage, sumSessionUsage } from '../packages/pi-extension/src/provider-usage.ts';
import { providerUsage, sessionUsage } from '../packages/protocol/src/usage.ts';

function context(provider = 'openai-codex', baseUrl = 'https://chatgpt.com/backend-api') {
  const claims = Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'account-test' } })).toString('base64url');
  return { model: { provider, id: 'test-model', baseUrl }, modelRegistry: { isUsingOAuth: () => provider === 'openai-codex', getApiKeyAndHeaders: async () => ({ ok: true, apiKey: `token.${claims}.signature` }) } } as unknown as ExtensionContext;
}
const errorMessage = (error: string) => ({ role: 'assistant', provider: 'openai-codex', model: 'test-model', timestamp: 1000, stopReason: 'error', errorMessage: error, content: [] });
const codex = { plan_type: 'pro', rate_limit: { allowed: false, primary_window: { used_percent: 100, limit_window_seconds: 18_000, reset_at: 1800000000 }, secondary_window: { used_percent: 67.5, limit_window_seconds: 604800, reset_after_seconds: 300 } }, credits: { unlimited: false, balance: '12.50' } };

test('provider failures include the observed Codex error without leaking raw diagnostics or credentials', () => {
  assert.equal(messageFailure(errorMessage('Codex error: The usage limit has been reached'))?.kind, 'usage_limit');
  assert.equal(messageFailure(errorMessage('You exceeded your current quota'))?.kind, 'usage_limit');
  assert.equal(messageFailure(errorMessage('Rate limit exceeded (429)'))?.kind, 'rate_limit');
  assert.equal(messageFailure(errorMessage('Invalid API key'))?.kind, 'authentication');
  assert.equal(messageFailure(errorMessage('Maximum context length exceeded'))?.kind, 'context_limit');
  const raw = JSON.stringify({ error: { type: 'usage_limit_reached', resets_at: 1800000000, api_key: 'SECRET-CREDENTIAL', details: 'PRIVATE-PROVIDER-PAYLOAD' } });
  const captured = failureContent(errorMessage(raw))!; assert.equal(captured.failure.retryAt, 1800000000000); assert.match(captured.text, /Usage limit reached/); assert.doesNotMatch(JSON.stringify(captured), /SECRET|PRIVATE/);
  assert.equal(messageFailure({ ...errorMessage(raw), stopReason: 'aborted' }), undefined);
  assert.equal(messageFailure(errorMessage('This operation was aborted')), undefined);
  assert.equal(messageFailure(errorMessage('AbortError: The user aborted a request.')), undefined);
  assert.equal(messageFailure({ ...errorMessage(raw), provider: 'invalid/provider' })?.provider, 'unknown');
});

test('session totals match Pi accounting without double counting nested tool details', () => {
  const usage = { input: 100, output: 20, cacheRead: 40, cacheWrite: 10, cost: { total: .25 } };
  const entries = [{ type: 'message', message: { role: 'assistant', usage } }, { type: 'message', message: { role: 'toolResult', usage, details: { usage } } }, ...['usage', 'compaction', 'branch_summary'].map(type => ({ type, usage })), { type: 'custom', usage }, { type: 'message', message: { role: 'user', usage } }];
  assert.deepEqual(sumSessionUsage(entries), { input: 500, output: 100, cacheRead: 200, cacheWrite: 50, total: 850, cost: 1.25 });
  assert.equal(sumSessionUsage(undefined), undefined); assert.ok(sessionUsage.safeParse(sumSessionUsage([])).success);
  assert.ok(sessionUsage.safeParse(sumSessionUsage([{ type: 'message', message: { role: 'assistant', usage: { input: Infinity, output: -1, cost: { total: NaN } } } }])).success);
});

test('OAuth billing uses provider subscription metadata rather than assuming every OAuth login is a plan', () => {
  const ctx = context(); assert.equal(modelBilling(ctx), 'subscription');
  (ctx.modelRegistry as any).getProvider = () => ({ auth: { oauth: { isSubscription: false } } }); assert.equal(modelBilling(ctx), 'api');
  (ctx.modelRegistry as any).getProvider = () => ({ auth: { oauth: { isSubscription: true } } }); assert.equal(modelBilling(ctx), 'subscription');
});

test('response headers preserve reported zeroes, resets and windows while excluding unrelated headers', () => {
  const parsed = responseUsage('openai-codex', 'test', { 'x-codex-primary-used-percent': '0', 'x-codex-primary-window-minutes': '300', 'x-codex-primary-reset-after-seconds': '20', 'x-ratelimit-remaining-requests': '0', 'x-ratelimit-limit-requests': '100', 'x-ratelimit-reset-requests': '2m30s', 'retry-after': '60', authorization: 'SECRET-HEADER' }, 1000);
  assert.equal(parsed.windows[0].usedPercent, 0); assert.equal(parsed.windows[0].seconds, 18000); assert.equal(parsed.windows[0].resetsAt, 21000); assert.equal(parsed.windows[1].usedPercent, 100); assert.equal(parsed.windows[1].resetsAt, 151000); assert.equal(parsed.retryAt, 61000); assert.doesNotMatch(JSON.stringify(parsed), /SECRET/);
});

test('Codex account usage retains actual durations and distinguishes credits from money', () => {
  const result = parseAccountUsage('openai-codex', 'test', 'subscription', codex, 1000)!;
  assert.equal(result.plan, 'pro'); assert.equal(result.blocked, true); assert.equal(result.windows[1].resetsAt, 301000); assert.deepEqual(result.credits, { unlimited: false, remaining: 12.5 }); assert.deepEqual(result.money, []); assert.ok(providerUsage.safeParse(result).success);
  const monthly = parseAccountUsage('openai-codex', 'test', 'subscription', { rate_limit: { allowed: true, primary_window: { used_percent: 0, limit_window_seconds: 2592000 } } })!;
  assert.equal(monthly.windows[0].seconds, 2592000); assert.equal(monthly.windows[0].usedPercent, 0); assert.equal(monthly.blocked, false);
  assert.equal(parseAccountUsage('openai-codex', 'test', 'subscription', {}), undefined);
});

test('OpenRouter key spend and effective budgets are not mislabeled as account credit balance', () => {
  const data = { usage: 20, usage_daily: 3, usage_weekly: 12, usage_monthly: 18, limit: null, limit_remaining: null, budgets: [1, 2, 3, 4, 0].map(remaining_usd => ({ remaining_usd })), effective_budget: { limit_usd: 10, spend_usd: 10, remaining_usd: 0, resets_at: '2026-11-06T00:00:00Z' }, label: 'PRIVATE-KEY-LABEL' };
  const result = parseAccountUsage('openrouter', 'test', 'api', { data })!;
  assert.equal(result.blocked, true); assert.ok(result.money.some(row => row.kind === 'budget' && row.remaining === 0)); assert.ok(!result.money.some(row => row.kind === 'balance')); assert.doesNotMatch(JSON.stringify(result), /PRIVATE/); assert.ok(providerUsage.safeParse(result).success);
});

test('DeepSeek reports account currency and availability without inventing spend history', () => {
  const result = parseAccountUsage('deepseek', 'test', 'api', { is_available: false, balance_infos: [{ currency: 'CNY', total_balance: '0.00' }] })!;
  assert.equal(result.blocked, true); assert.deepEqual(result.money, [{ kind: 'balance', currency: 'CNY', remaining: 0 }]);
});

test('account requests use existing provider auth, fixed vendor endpoints and no authenticated redirects', async () => {
  const ctx = context(); let called = false;
  const result = await fetchProviderUsage(ctx, undefined, async (url, options) => { called = true; assert.equal(url, 'https://chatgpt.com/backend-api/wham/usage'); assert.equal(options?.redirect, 'error'); assert.equal(options?.credentials, 'omit'); assert.equal((options?.headers as any)['ChatGPT-Account-Id'], 'account-test'); return Response.json(codex); });
  assert.ok(called); assert.equal(result?.status, 'available'); assert.doesNotMatch(JSON.stringify(result), /account-test|signature/);
  let resolved = false; const proxy = context('openai-codex', 'https://proxy.example/backend-api'); (proxy.modelRegistry as any).getApiKeyAndHeaders = async () => { resolved = true; throw Error('Must not resolve credentials'); };
  assert.equal((await fetchProviderUsage(proxy, undefined, async () => { throw Error('Must not fetch'); }))?.reason, 'unsupported'); assert.equal(resolved, false);
  const redirected = context(); (redirected.modelRegistry as any).getApiKeyAndHeaders = async () => ({ ok: true, apiKey: 'SECRET', baseUrl: 'https://other.example/' });
  assert.equal((await fetchProviderUsage(redirected, undefined, async () => { throw Error('Must not fetch'); }))?.reason, 'unsupported');
});

test('quota fetching is bounded and failures cannot become a model failure or leak response text', async () => {
  const ctx = context('deepseek', 'https://api.deepseek.com/v1');
  const denied = await fetchProviderUsage(ctx, undefined, async () => new Response('SECRET-BODY', { status: 401 })); assert.equal(denied?.reason, 'credentials'); assert.doesNotMatch(JSON.stringify(denied), /SECRET/);
  const large = await fetchProviderUsage(ctx, undefined, async () => new Response('x'.repeat(65537))); assert.equal(large?.reason, 'invalid');
});

test('cancelling credential resolution never sends a later quota request', async () => {
  const ctx = context(); const controller = new AbortController(); let release!: (value: unknown) => void; let calls = 0;
  (ctx.modelRegistry as any).getApiKeyAndHeaders = () => new Promise(resolve => { release = resolve; });
  const reading = fetchProviderUsage(ctx, controller.signal, async () => { calls++; return Response.json(codex); }); controller.abort(); assert.equal((await reading)?.status, 'unavailable'); release({ ok: true, apiKey: 'SECRET' }); await Promise.resolve(); assert.equal(calls, 0);
});
test('an in-flight error from the previous model cannot mark a newly selected model as limited', () => {
  const ctx = context(); const monitor = new ProviderMonitor(); monitor.start(ctx); (ctx.model as any).id = 'new-model'; monitor.selected(ctx); monitor.message(errorMessage('Usage limit reached'), ctx); assert.equal(monitor.summary(ctx).providerIssue, undefined);
  monitor.start(ctx); monitor.message({ ...errorMessage('Usage limit reached'), model: 'new-model' }, ctx); assert.equal(monitor.summary(ctx).providerIssue?.model, 'new-model');
});
test('observed provider response windows remain usable when account telemetry is unsupported', async () => {
  const ctx = context('anthropic', 'https://api.anthropic.com'); const monitor = new ProviderMonitor(); monitor.headers({ 'anthropic-ratelimit-unified-5h-utilization': '0.4', 'anthropic-ratelimit-unified-5h-reset': '1800000000' }, ctx);
  const result = await monitor.account(ctx); assert.equal(result?.status, 'available'); assert.equal(result?.source, 'response_headers'); assert.equal(result?.windows[0].usedPercent, 40); assert.equal(result?.reason, undefined);
});

test('the monitor seeds failed sessions, clears on a successful tool-only turn or model change, and retains aborts', () => {
  const ctx = context(); let leaf = 'a'; let reads = 0; (ctx as any).sessionManager = { getSessionId: () => 'session', getLeafId: () => leaf, getEntries: () => { reads++; return []; }, getBranch: () => [{ type: 'message', message: errorMessage('The usage limit has been reached') }] };
  const monitor = new ProviderMonitor(); monitor.seed(ctx); assert.equal(monitor.summary(ctx).providerIssue?.kind, 'usage_limit'); monitor.selected(ctx); assert.ok(monitor.summary(ctx).providerIssue); monitor.summary(ctx); assert.equal(reads, 1); leaf = 'b'; monitor.summary(ctx); assert.equal(reads, 2);
  monitor.message({ ...errorMessage(''), stopReason: 'aborted' }, ctx); assert.ok(monitor.summary(ctx).providerIssue);
  monitor.message({ ...errorMessage(''), stopReason: 'toolUse' }, ctx); assert.equal(monitor.summary(ctx).providerIssue, undefined);
  monitor.message(errorMessage('rate_limit_exceeded'), ctx); assert.equal(monitor.summary(ctx).providerIssue?.kind, 'rate_limit'); (ctx.model as any).id = 'other-model'; monitor.selected(ctx); assert.equal(monitor.summary(ctx).providerIssue, undefined);
});
