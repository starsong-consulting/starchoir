import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { providerDiagnostic } from './provider-diagnostic.ts';
import { failureLabel, providerFailure, providerUsage, type ProviderFailure, type ProviderUsage, type SessionUsage } from '../../protocol/src/usage.ts';

const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
function numeric(value: unknown, negative = false) { const number = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN; return Number.isFinite(number) && number >= (negative ? -1e12 : 0) && number <= 1e12 ? number : undefined; }
function instant(value: unknown) { const number = numeric(value); const normalized = typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) ? (/[Zz]|[+-]\d\d(?::?\d\d)?$/.test(value) ? value : `${value}Z`) : undefined; const at = number === undefined ? (normalized ? Date.parse(normalized) : NaN) : number < 1e11 ? number * 1000 : number; return Number.isSafeInteger(at) && at >= 0 ? at : undefined; }
function reset(value: unknown, now: number, delay = false) {
  if (delay && numeric(value) !== undefined) return now + Math.round(numeric(value)! * 1000);
  if (typeof value === 'string' && /^(?:\d+(?:\.\d+)?(?:ms|s|m|h))+$/.test(value)) { let ms = 0; for (const part of value.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)) ms += Number(part[1]) * ({ ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[part[2]]!); return ms <= 31_536_000_000 ? now + Math.round(ms) : undefined; }
  if (delay && typeof value === 'string') { const date = Date.parse(value); return Number.isSafeInteger(date) && date >= 0 ? date : undefined; }
  return instant(value);
}
export function messageFailure(message: unknown): ProviderFailure | undefined {
  const m = object(message); if (m?.role !== 'assistant' || m.stopReason !== 'error') return;
  const text = typeof m.errorMessage === 'string' ? m.errorMessage.slice(0, 32_768) : '';
  // A user abort is not a provider failure; Pi can report it as stopReason=error.
  if (/\b(?:operation|request|stream)\b[^\n]{0,40}\babort(?:ed)?\b|\bAbortError\b|\baborted by (?:the )?user\b/i.test(text)) return;
  let error: Record<string, unknown> | undefined;
  let primary = text;
  try {
    const start = text.indexOf('{');
    const body = start >= 0 ? object(JSON.parse(text.slice(start))) : undefined;
    error = object(body?.error) ?? body;
    if (error) primary = [text.slice(0, start), error.type, error.code, error.message].filter(value => typeof value === 'string' || typeof value === 'number').join(' ');
  } catch { /* Unstructured provider errors still use the plain text. */ }
  const kind: ProviderFailure['kind'] = /context[_ -]?(?:length|window|limit)|maximum context|prompt is too long/i.test(primary) ? 'context_limit'
    : /usage[_ -]?limit|insufficient_quota|quota[_ -]?(?:exceed|exhaust)|exceed.*quota|(?:credit|balance).*(?:insufficient|exhaust|too low)|insufficient.*(?:credit|balance)|out of (?:budget|credits)|payment required|billing.*limit|spending.*limit/i.test(primary) ? 'usage_limit'
    : /rate[_ -]?limit|too many requests|\b429\b/i.test(primary) ? 'rate_limit'
    : /unauthori[sz]ed|authentication|credentials|token.*expir|invalid[_ -]?(?:api[_ -]?)?key|\b401\b/i.test(primary) ? 'authentication' : 'provider_error';
  const retryAt = instant(error?.resets_at ?? error?.reset_at);
  const parsed = providerFailure.safeParse({ kind, provider: typeof m.provider === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(m.provider) ? m.provider : 'unknown', model: typeof m.model === 'string' && m.model.length > 0 && m.model.length <= 512 && !/[\x00-\x1f\x7f]/.test(m.model) ? m.model : 'unknown', at: Number.isSafeInteger(m.timestamp) && Number(m.timestamp) >= 0 ? m.timestamp : 0, ...(retryAt === undefined ? {} : { retryAt }) });
  return parsed.success ? parsed.data : undefined;
}
export function failureContent(message: unknown) {
  const failure = messageFailure(message); if (!failure) return;
  const diagnostic = providerDiagnostic(object(message)?.errorMessage);
  return { failure, text: `${failureLabel(failure)}.\n\n${diagnostic ?? (failure.kind === 'provider_error' ? 'No shareable diagnostic was recorded. Check the Pi terminal.' : 'Check provider usage or choose another model.')}` };
}
export function sumSessionUsage(entries: unknown): SessionUsage | undefined {
  if (!Array.isArray(entries)) return;
  const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0 };
  for (const entry of entries) {
    const value = object(entry); const message = object(value?.message);
    const usage = object(value?.type === 'message' && ['assistant', 'toolResult'].includes(String(message?.role)) ? message?.usage : ['usage', 'compaction', 'branch_summary'].includes(String(value?.type)) ? value?.usage : undefined);
    if (!usage) continue;
    for (const key of ['input', 'output', 'cacheRead', 'cacheWrite'] as const) { const amount = numeric(usage[key]); if (amount !== undefined && Number.isSafeInteger(amount)) totals[key] = Math.min(Math.floor(Number.MAX_SAFE_INTEGER / 4), totals[key] + amount); }
    const cost = numeric(object(usage.cost)?.total); if (cost !== undefined) totals.cost = Math.min(1e12, totals.cost + cost);
  }
  totals.total = totals.input + totals.output + totals.cacheRead + totals.cacheWrite; return totals;
}
export function modelBilling(ctx: Pick<ExtensionContext, 'model' | 'modelRegistry'>): ProviderUsage['mode'] {
  if (!ctx.model || typeof ctx.modelRegistry?.isUsingOAuth !== 'function') return 'unknown';
  try { if (!ctx.modelRegistry.isUsingOAuth(ctx.model)) return 'api'; const oauth = ctx.modelRegistry.getProvider?.(ctx.model.provider)?.auth?.oauth; if (oauth) return oauth.isSubscription ? 'subscription' : 'api'; return ['openai', 'openai-codex', 'anthropic'].includes(ctx.model.provider) ? 'subscription' : 'unknown'; } catch { return 'unknown'; }
}
export function responseUsage(provider: string, model: string, headers: Record<string, string>, now = Date.now()): { windows: ProviderUsage['windows']; retryAt?: number } {
  const read = (name: string) => headers[name] ?? Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
  const windows: ProviderUsage['windows'] = [];
  if (['openai', 'openai-codex'].includes(provider)) for (const [lane, kind] of [['primary', 'primary'], ['secondary', 'secondary']] as const) {
    const percent = numeric(read(`x-codex-${lane}-used-percent`)); if (percent === undefined || percent > 1000) continue;
    const minutes = numeric(read(`x-codex-${lane}-window-minutes`)); const resetsAt = reset(read(`x-codex-${lane}-reset-after-seconds`), now, true);
    windows.push({ kind, usedPercent: percent, ...(minutes && minutes * 60 <= 31_536_000 ? { seconds: Math.round(minutes * 60) } : {}), ...(resetsAt === undefined ? {} : { resetsAt }) });
  }
  if (provider === 'anthropic') for (const [lane, kind, seconds] of [['5h', 'primary', 18_000], ['7d', 'secondary', 604_800]] as const) {
    const utilization = numeric(read(`anthropic-ratelimit-unified-${lane}-utilization`)); if (utilization === undefined || utilization > 10) continue;
    const resetsAt = instant(read(`anthropic-ratelimit-unified-${lane}-reset`)); windows.push({ kind, seconds, usedPercent: utilization * 100, ...(resetsAt === undefined ? {} : { resetsAt }) });
  }
  for (const kind of ['requests', 'tokens'] as const) {
    const prefix = provider === 'anthropic' ? `anthropic-ratelimit-${kind}` : `x-ratelimit-${kind}`;
    const remaining = numeric(read(provider === 'anthropic' ? `${prefix}-remaining` : `x-ratelimit-remaining-${kind}`)); const limit = numeric(read(provider === 'anthropic' ? `${prefix}-limit` : `x-ratelimit-limit-${kind}`));
    if (remaining === undefined && limit === undefined) continue;
    const resetsAt = reset(read(provider === 'anthropic' ? `${prefix}-reset` : `x-ratelimit-reset-${kind}`), now);
    windows.push({ kind, ...(remaining === undefined ? {} : { remaining }), ...(limit === undefined ? {} : { limit }), ...(remaining !== undefined && limit ? { usedPercent: Math.min(1000, Math.max(0, (limit - remaining) / limit * 100)) } : {}), ...(resetsAt === undefined ? {} : { resetsAt }) });
  }
  const retryAt = reset(read('retry-after'), now, true); return { windows: windows.slice(0, 4), ...(retryAt === undefined ? {} : { retryAt }) };
}
export function parseAccountUsage(provider: string, model: string, mode: ProviderUsage['mode'], value: unknown, now = Date.now()): ProviderUsage | undefined {
  const root = object(value); if (!root) return;
  const snapshot: ProviderUsage = { provider, model, mode, status: 'available', source: 'account', checkedAt: now, windows: [], money: [] };
  if (provider === 'openai-codex' || provider === 'openai') {
    const rate = object(root.rate_limit); if (!rate) return;
    if (typeof root.plan_type === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(root.plan_type)) snapshot.plan = root.plan_type;
    if (typeof rate.allowed === 'boolean') snapshot.blocked = !rate.allowed; else if (typeof rate.limit_reached === 'boolean') snapshot.blocked = rate.limit_reached;
    for (const [name, kind] of [['primary_window', 'primary'], ['secondary_window', 'secondary']] as const) {
      const window = object(rate[name]); if (!window) continue;
      const percent = numeric(window.used_percent); if (percent === undefined || percent > 1000) continue;
      const seconds = numeric(window.limit_window_seconds); const resetsAt = instant(window.reset_at) ?? reset(window.reset_after_seconds, now, true);
      snapshot.windows.push({ kind, usedPercent: percent, ...(seconds && Number.isInteger(seconds) && seconds <= 31_536_000 ? { seconds } : {}), ...(resetsAt === undefined ? {} : { resetsAt }) });
    }
    const credits = object(root.credits); if (credits && typeof credits.unlimited === 'boolean') snapshot.credits = { unlimited: credits.unlimited, ...(numeric(credits.balance) === undefined ? {} : { remaining: numeric(credits.balance) }) };
  } else if (provider === 'openrouter') {
    const data = object(root.data); if (!data || numeric(data.usage) === undefined) return;
    for (const [field, kind] of [['usage', 'total'], ['usage_daily', 'daily'], ['usage_weekly', 'weekly'], ['usage_monthly', 'monthly']] as const) { const used = numeric(data[field]); if (used !== undefined) snapshot.money.push({ kind, currency: 'USD', used }); }
    const limit = numeric(data.limit); const remaining = numeric(data.limit_remaining, true);
    if (limit !== undefined || remaining !== undefined) snapshot.money.push({ kind: 'key_limit', currency: 'USD', ...(limit === undefined ? {} : { limit }), ...(remaining === undefined ? {} : { remaining }) });
    if (remaining !== undefined && remaining <= 0) snapshot.blocked = true;
    const reported = Array.isArray(data.budgets) ? data.budgets : []; if (reported.some(item => { const left = numeric(object(item)?.remaining_usd, true); return left !== undefined && left <= 0; })) snapshot.blocked = true;
    const budgets = object(data.effective_budget) ? [data.effective_budget] : reported;
    for (const item of budgets.slice(0, 4)) { const budget = object(item); if (!budget) continue; const remaining = numeric(budget.remaining_usd, true); const limit = numeric(budget.limit_usd); const used = numeric(budget.spend_usd); const resetsAt = instant(budget.resets_at); if (remaining === undefined && limit === undefined && used === undefined) continue; snapshot.money.push({ kind: 'budget', currency: 'USD', ...(remaining === undefined ? {} : { remaining }), ...(limit === undefined ? {} : { limit }), ...(used === undefined ? {} : { used }), ...(resetsAt === undefined ? {} : { resetsAt }) }); if (remaining !== undefined && remaining <= 0) snapshot.blocked = true; }
    snapshot.money = snapshot.money.slice(-8);
    const free = object(data.free_model_daily_requests); const freeLimit = numeric(free?.limit); const freeRemaining = numeric(free?.remaining); const freeUsed = numeric(free?.used);
    if (freeLimit !== undefined || freeRemaining !== undefined) snapshot.windows.push({ kind: 'free_requests', seconds: 86400, ...(freeLimit === undefined ? {} : { limit: freeLimit }), ...(freeRemaining === undefined ? {} : { remaining: freeRemaining }), ...(freeUsed !== undefined && freeLimit ? { usedPercent: Math.min(1000, freeUsed / freeLimit * 100) } : {}) });
  } else if (provider === 'deepseek') {
    if (!Array.isArray(root.balance_infos) || typeof root.is_available !== 'boolean') return;
    snapshot.blocked = !root.is_available;
    for (const item of root.balance_infos.slice(0, 8)) { const info = object(item); const remaining = numeric(info?.total_balance, true); if (info && ['USD', 'CNY'].includes(String(info.currency)) && remaining !== undefined) snapshot.money.push({ kind: 'balance', currency: info.currency as 'USD' | 'CNY', remaining }); }
  } else return;
  const parsed = providerUsage.safeParse(snapshot); return parsed.success ? parsed.data : undefined;
}
function vendor(provider: string, mode: ProviderUsage['mode'], address: string): boolean {
  try { const url = new URL(address); if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash) return false; return provider === 'openai-codex' ? url.hostname === 'chatgpt.com' : provider === 'openai' && mode === 'subscription' ? ['chatgpt.com', 'api.openai.com'].includes(url.hostname) : provider === 'openrouter' ? ['openrouter.ai', 'us.openrouter.ai', 'eu.openrouter.ai'].includes(url.hostname) : provider === 'deepseek' && url.hostname === 'api.deepseek.com'; } catch { return false; }
}
function within<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => { const abort = () => reject(Error('Usage lookup cancelled')); const finish = () => signal.removeEventListener('abort', abort); promise.then(value => { finish(); resolve(value); }, error => { finish(); reject(error); }); if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true }); });
}
async function boundedJson(response: Response) {
  if (!response.body) return;
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try { while (true) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > 64 * 1024) { await reader.cancel(); return; } chunks.push(value); } return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; } finally { reader.releaseLock(); }
}
export async function fetchProviderUsage(ctx: Pick<ExtensionContext, 'model' | 'modelRegistry'>, signal?: AbortSignal, fetcher = fetch): Promise<ProviderUsage | null> {
  const model = ctx.model; if (!model) return null;
  const provider = model.provider; const mode = modelBilling(ctx);
  const unavailable = (reason: ProviderUsage['reason']): ProviderUsage => ({ provider, model: model.id, mode, status: 'unavailable', reason, checkedAt: Date.now(), windows: [], money: [] });
  // Never send a proxy's credentials to a different service, or follow an authenticated redirect.
  if (!vendor(provider, mode, model.baseUrl) || typeof ctx.modelRegistry.getApiKeyAndHeaders !== 'function') return unavailable('unsupported');
  try {
    const timeout = signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000); timeout.throwIfAborted();
    const auth = await within(ctx.modelRegistry.getApiKeyAndHeaders(model), timeout); if (!auth.ok) return unavailable('credentials');
    if (auth.baseUrl && !vendor(provider, mode, auth.baseUrl)) return unavailable('unsupported');
    const authorization = Object.entries(auth.headers ?? {}).find(([name]) => name.toLowerCase() === 'authorization');
    const key = authorization ? typeof authorization[1] === 'string' ? /^Bearer\s+(\S+)$/i.exec(authorization[1])?.[1] : undefined : auth.apiKey; if (!key) return unavailable('credentials');
    const headers: Record<string, string> = { Authorization: `Bearer ${key}`, Accept: 'application/json' }; let url: string;
    if (provider === 'openai-codex' || provider === 'openai') {
      const supplied = Object.entries(auth.headers ?? {}).find(([name]) => name.toLowerCase() === 'chatgpt-account-id')?.[1];
      let account = supplied;
      if (!account) { const claims = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString('utf8')); account = object(object(claims)?.['https://api.openai.com/auth'])?.chatgpt_account_id as string | undefined; }
      if (typeof account !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(account)) return unavailable('credentials');
      headers['ChatGPT-Account-Id'] = account; url = 'https://chatgpt.com/backend-api/wham/usage';
    } else if (provider === 'openrouter') url = new URL('/api/v1/key', auth.baseUrl ?? model.baseUrl).href;
    else url = 'https://api.deepseek.com/user/balance';
    const response = await fetcher(url, { headers, signal: timeout, redirect: 'error', credentials: 'omit', cache: 'no-store' });
    if (!response.ok) { await response.body?.cancel(); return unavailable(response.status === 429 ? 'limited' : [401, 403].includes(response.status) ? 'credentials' : 'network'); }
    return parseAccountUsage(provider, model.id, mode, await boundedJson(response)) ?? unavailable('invalid');
  } catch { return unavailable('network'); }
}
export class ProviderMonitor {
  private issue?: ProviderFailure; private selection?: string; private totals?: SessionUsage; private leaf = '';
  private request?: { selection: string; provider: string; model: string };
  private response?: { selection: string; at: number; windows: ProviderUsage['windows']; retryAt?: number };
  private key(ctx: Pick<ExtensionContext, 'model'>) { return ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : ''; }
  seed(ctx: ExtensionContext) {
    this.issue = undefined; this.selection = this.key(ctx); this.leaf = ''; this.response = undefined; this.request = undefined;
    try { const branch = ctx.sessionManager.getBranch(); for (let i = branch.length - 1; i >= 0; i--) { const message = object(object(branch[i])?.message); if (message?.role !== 'assistant') continue; if (`${message.provider}/${message.model}` === this.selection) this.issue = messageFailure(message); break; } } catch { /* No persisted branch in some SDK modes. */ }
  }
  selected(ctx: ExtensionContext) { const selection = this.key(ctx); if (this.selection !== selection) { this.issue = undefined; this.selection = selection; this.response = undefined; } }
  start(ctx: ExtensionContext) { this.request = { selection: this.key(ctx), provider: ctx.model?.provider ?? 'unknown', model: ctx.model?.id ?? 'unknown' }; if (this.response) this.response = { ...this.response, retryAt: undefined }; }
  headers(headers: Record<string, string>, ctx: ExtensionContext) { const now = Date.now(); const request = this.request ?? { selection: this.key(ctx), provider: ctx.model?.provider ?? 'unknown', model: ctx.model?.id ?? 'unknown' }; this.response = { selection: request.selection, at: now, ...responseUsage(request.provider, request.model, headers, now) }; }
  message(message: unknown, ctx: ExtensionContext) {
    const source = object(message); if (source?.role !== 'assistant' || source.stopReason === 'aborted') return;
    const selected = this.key(ctx); if (this.request && this.request.selection !== selected) return;
    this.selection = selected; this.issue = messageFailure(message);
    if (this.issue && this.issue.retryAt === undefined && this.response?.selection === this.selection && Date.now() - this.response.at < 120_000 && this.response.retryAt !== undefined) this.issue.retryAt = this.response.retryAt;
  }
  summary(ctx: ExtensionContext) {
    let usage: SessionUsage | undefined;
    try { const leaf = `${ctx.sessionManager.getSessionId()}/${ctx.sessionManager.getLeafId()}`; if (leaf !== this.leaf) { this.totals = sumSessionUsage(ctx.sessionManager.getEntries()); this.leaf = leaf; } usage = this.totals; } catch { /* Older adapters may not expose entries. */ }
    return { ...(usage ? { usage } : {}), billing: modelBilling(ctx), ...(this.selection === this.key(ctx) && this.issue ? { providerIssue: this.issue } : {}) };
  }
  async account(ctx: ExtensionContext, signal?: AbortSignal) {
    const result = await fetchProviderUsage(ctx, signal); if (result?.status === 'unavailable' && this.response?.selection === this.key(ctx) && this.response.windows.length && Date.now() - this.response.at < 300_000) { const { reason: _reason, ...snapshot } = result; return { ...snapshot, status: 'available' as const, source: 'response_headers' as const, checkedAt: this.response.at, windows: this.response.windows }; } return result;
  }
}
