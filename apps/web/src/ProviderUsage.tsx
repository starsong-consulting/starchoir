import React from 'react';
import { agyQuotaNotice } from './agy-quota-notice.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { Callout, CommandButton } from './CommandControls.tsx';
import { localDeadline, relativeReset, weeklyUsage, weeklyDescription, WEEK_SECONDS } from './weekly-usage.ts';
import { recordWeeklyHistory, type UsagePoint } from './weekly-history.ts';
import type { NativeHarness } from '../../../packages/protocol/src/native-harness.ts';
import type { ContentEntry, Summary } from '../../../packages/protocol/src/index.ts';
import { failureLabel, providerUsage, usageHistory, type ProviderFailure, type ProviderUsage, type UsageHistory } from '../../../packages/protocol/src/usage.ts';
import { UsageWeekChart } from './UsageWeekChart.tsx';
import { headsUp, projectPace } from './usage-pace.ts';
const compact = (value: number) => new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
const money = (value: number, currency = 'USD') => new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(value);
const providers = new Map([['claude', 'Claude Code'], ['agy', 'Antigravity'], ['codex', 'Codex'], ['openai-codex', 'OpenAI Codex'], ['openai', 'OpenAI'], ['anthropic', 'Anthropic'], ['openrouter', 'OpenRouter'], ['deepseek', 'DeepSeek']]);
const providerName = (provider: string) => providers.get(provider) ?? provider;
const modeName = (mode?: Summary['billing']) => mode === 'subscription' ? 'Subscription' : mode === 'api' ? 'API key' : 'Authentication type unavailable';
function deadline(at: number) { return localDeadline(at, 'short'); }
function resetLabel(at: number, now: number) { return `${relativeReset(at, now)} (${localDeadline(at, 'short')})`; }
export function recordedFailure(failure: ProviderFailure | undefined, rows: readonly ContentEntry[] | undefined) {
  if (!failure || !rows) return;
  for (let index = rows.length - 1; index >= 0; index--) { const row = rows[index].row; if (row.kind === 'message' && row.failure?.at === failure.at && row.failure.kind === failure.kind && row.failure.provider === failure.provider && row.failure.model === failure.model) return row.text; }
}
/** A later assistant reply means the model answered again, so an older failure no longer applies. */
export function answeredSince(failure: ProviderFailure | undefined, rows: readonly ContentEntry[] | undefined) {
  if (!failure || !rows) return false;
  return rows.some(entry => entry.row.kind === 'message' && entry.row.role === 'assistant' && !entry.row.failure && (entry.row.messageAt ?? entry.at ?? 0) > failure.at);
}
export function ProviderFailureNotice({ failure, confirmed = true, errorText, usageBelow = true }: { failure?: ProviderFailure; confirmed?: boolean; errorText?: string; usageBelow?: boolean }) {
  if (!failure) return null;
  return <div className="provider-issue" role={confirmed ? 'alert' : 'status'}><strong>{failureLabel(failure)}</strong><span>{confirmed ? 'Last model request' : 'Last known model request'}: {providerName(failure.provider)} / {failure.model}.</span>{failure.retryAt !== undefined && <span>Reported retry time: {resetLabel(failure.retryAt, Date.now())}.</span>}{errorText && <details><summary>Recorded error</summary><pre className="provider-error-text">{errorText}</pre></details>}<small>{failure.kind === 'authentication' ? 'Sign in again through Pi or select another provider.' : failure.kind === 'context_limit' ? 'Compact context or choose a model with a larger context window.' : failure.kind === 'provider_error' ? errorText ? 'The recorded diagnostic is available above.' : 'See the Provider error entry in the conversation, or open the Pi terminal.' : `${usageBelow ? 'Check usage below, wait' : 'Wait'} for the allowance to reset, or choose another model.`}</small></div>;
}
function windowName(window: ProviderUsage['windows'][number]) {
  if (window.seconds === WEEK_SECONDS) return 'Weekly allowance';
  if (window.kind === 'free_requests') return 'Free-model requests (daily)';
  if (window.seconds) return window.seconds >= 86_400 ? `${window.seconds / 86_400} day` : window.seconds >= 3600 ? `${window.seconds / 3600} hour` : `${window.seconds / 60} minute`;
  return { primary: 'Primary window', secondary: 'Secondary window', requests: 'Requests', tokens: 'Tokens', free_requests: 'Free-model requests' }[window.kind];
}
function allowanceReading(window: ProviderUsage['windows'][number], provider: string) {
  if (window.usedPercent !== undefined) {
    const used = `${window.usedPercent.toFixed(1)}% used`;
    return provider === 'agy' ? `${used} · ${(100 - window.usedPercent).toFixed(1)}% remaining` : used;
  }
  if (provider === 'agy') return window.remaining === undefined ? 'Usage not reported' : `${window.remaining.toLocaleString()} remaining`;
  return `${window.remaining?.toLocaleString() ?? '?'} / ${window.limit?.toLocaleString() ?? '?'} remaining`;
}
function AllowanceWindows({ windows, provider, now }: { windows: ProviderUsage['windows']; provider: string; now: number }) {
  return <>{windows.map((window, index) => <div className="usage-window" key={index}><div><span>{windowName(window)}</span><strong>{allowanceReading(window, provider)}</strong></div>{window.usedPercent !== undefined && <progress max={100} value={Math.min(100, window.usedPercent)} aria-label={`${windowName(window)} usage`} />}<small>{window.resetsAt !== undefined ? `Reported reset: ${resetLabel(window.resetsAt, now)}` : 'Reset time not reported'}</small></div>)}</>;
}
function AccountUsage({ data, now }: { data: ProviderUsage; now: number }) {
  if (data.status === 'unavailable') return <p className="usage-notice">{data.reason === 'unsupported' ? 'This provider does not expose account usage here. Session totals and reported errors are still shown.' : data.reason === 'credentials' ? 'Provider account usage could not be authorized. Model access was not changed.' : data.reason === 'limited' ? 'The provider is limiting usage checks. Try later.' : 'Provider account usage is temporarily unavailable.'}</p>;
  const moneyNames = { balance: 'Balance', key_limit: 'API key spending limit', budget: 'Budget', daily: 'Key spend today', weekly: 'Key spend this week', monthly: 'Key spend this month', total: 'Key spend, all time' };
  return <>{data.plan && <p className="usage-plan">Plan: {data.plan.replaceAll('_', ' ')}</p>}{data.blocked && <p className="usage-exhausted" role="status">Provider reports an exhausted allowance or balance.</p>}<AllowanceWindows windows={data.windows} provider={data.provider} now={now} />{data.pools && <><p>The active quota pool is unknown. Account pools are shown separately.</p>{data.pools.map(pool => <section key={pool.name} aria-label={pool.name}><h4>{pool.name}</h4><AllowanceWindows windows={pool.windows} provider={data.provider} now={now} /></section>)}</>}{data.money.map((item, index) => <div className="usage-money" key={index}><strong>{moneyNames[item.kind]}</strong><span>{item.remaining !== undefined && `${money(item.remaining, item.currency)} remaining`}{item.used !== undefined && `${item.remaining !== undefined ? ' · ' : ''}${money(item.used, item.currency)} used`}{item.limit !== undefined && ` · ${money(item.limit, item.currency)} limit`}</span>{item.resetsAt !== undefined && <small>Reported reset: {resetLabel(item.resetsAt, now)}</small>}</div>)}{data.credits && <p>Credits: {data.credits.unlimited ? 'Unlimited' : data.credits.remaining?.toLocaleString() ?? 'Not reported'}</p>}{!data.pools && !data.windows.length && !data.money.length && !data.credits && <p>No numeric allowance was reported.</p>}<small className="usage-age">{data.source === 'session_estimate' ? `Session estimate checked ${deadline(data.checkedAt)}. Measurement time is unknown; not used in the shared history.` : <>{data.source === 'response_headers' ? 'Last model response' : 'Account reading'}: {deadline(data.observedAt ?? data.checkedAt)}. Account/key values are shared across sessions.</>}</small></>;
}
function WeeklyGauge({ percent, elapsedPercent, countdown }: { percent?: number; elapsedPercent?: number; countdown?: string }) {
  const label = countdown ?? '?';
  return <svg className="usage-week-gauge" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle className="usage-gauge-track" cx="12" cy="12" r="10" strokeWidth="1.6" />{percent !== undefined && <circle className="usage-gauge-fill" cx="12" cy="12" r="10" strokeWidth="1.6" pathLength="100" strokeDasharray={`${Math.min(100, Math.max(0, percent))} 100`} transform="rotate(-90 12 12)" />}{elapsedPercent !== undefined && <><circle className="usage-gauge-track" cx="12" cy="12" r="8" strokeWidth="1.1" /><circle className="usage-time-fill" cx="12" cy="12" r="8" strokeWidth="1.1" pathLength="100" strokeDasharray={`${Math.min(100, Math.max(0, elapsedPercent))} 100`} transform="rotate(-90 12 12)" /></>}<text className="usage-gauge-label" x="12" y="12" textAnchor="middle" dominantBaseline="central" fontSize={label.length > 3 ? '5' : '7'} fill="currentColor" stroke="none">{label}</text></svg>;
}
function WeeklySparkline({ points }: { points: UsagePoint[] }) {
  if (points.length < 2) return null;
  const first = points[0].at; const span = points.at(-1)!.at - first;
  if (span <= 0) return null;
  const line = points.map(point => `${((point.at - first) / span * 100).toFixed(2)},${(40 - Math.min(100, point.percent) / 100 * 38).toFixed(2)}`).join(' ');
  return <div className="usage-sparkline"><small>Weekly usage history · recorded locally since {deadline(first)}</small><svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={`Weekly usage history, ${points.length} readings from ${points[0].percent.toFixed(1)}% to ${points.at(-1)!.percent.toFixed(1)}%`}><polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg></div>;
}
export function ProviderUsageReadout({ session, harness, summary, rows, available, supported, load }: { session: string; harness?: NativeHarness; rows?: readonly ContentEntry[]; summary: Pick<Summary, 'model' | 'usage' | 'billing' | 'providerIssue'>; available: boolean; supported: boolean; load: (signal: AbortSignal, refresh: boolean) => Promise<unknown> }) {
  const selection = JSON.stringify([session, summary.model]);
  const parts = session.split('/'); const historyKey = JSON.stringify([parts.length >= 3 ? [parts[0], ...parts.slice(2)] : session, summary.model]);
  const [history, setHistory] = React.useState<{ key: string; points: UsagePoint[] }>(); const [week, setWeek] = React.useState<{ key: string; value: UsageHistory }>();
  const [open, setOpen] = React.useState(false); const [reading, setReading] = React.useState<{ key: string; value: ProviderUsage }>(); const [busyKey, setBusy] = React.useState(''); const [problem, setProblem] = React.useState<{ key: string; text: string }>(); const [retry, setRetry] = React.useState(0); const [now, setNow] = React.useState(Date.now);
  const data = reading?.key === selection ? reading.value : undefined; const error = problem?.key === selection ? problem.text : ''; const busy = available && supported && busyKey === selection;
  const notice = React.useMemo(() => {
    if (harness !== 'agy') return;
    const issue = summary.providerIssue;
    if (issue?.provider === 'agy' && issue.kind === 'usage_limit' && issue.retryAt !== undefined) return { at: issue.at, resetsAt: issue.retryAt };
    return agyQuotaNotice(rows);
  }, [harness, summary.providerIssue, rows]);
  const readEnabled = harness !== 'agy' || open;
  const request = React.useRef(load); request.current = load; const forceNext = React.useRef<string | undefined>(undefined); const button = React.useRef<HTMLButtonElement>(null); const id = React.useId();
  React.useEffect(() => { const tick = () => { if (document.visibilityState !== 'hidden') setNow(Date.now()); }; const timer = setInterval(tick, 30_000); document.addEventListener('visibilitychange', tick); return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); }; }, []);
  React.useEffect(() => {
    if (!readEnabled || !available || !supported || !summary.model) return;
    const controller = new AbortController(); let active = true; let running = false; let lastAttempt: number | undefined; let force = forceNext.current === selection; forceNext.current = undefined;
    async function refresh() {
      const at = Date.now(); if (!active || running || document.visibilityState === 'hidden' || !force && lastAttempt !== undefined && at - lastAttempt < 60_000) return;
      running = true; lastAttempt = at; setBusy(selection); setNow(at); const forced = force; force = false;
      try { const response = await request.current(controller.signal, forced) as { usage?: unknown; history?: unknown } | null; const parsed = providerUsage.safeParse(response?.usage); const weekly = usageHistory.safeParse(response?.history); if (!parsed.success || `${parsed.data.provider}/${parsed.data.model}` !== summary.model) throw Error('Unavailable'); if (active) { setReading({ key: selection, value: parsed.data }); setWeek(weekly.success ? { key: selection, value: weekly.data } : undefined); setProblem(undefined); const observedAt = Date.now(); setNow(observedAt); try { setHistory({ key: selection, points: recordWeeklyHistory(window.localStorage, historyKey, parsed.data, observedAt) }); } catch { setHistory(undefined); } } }
      catch { if (active) setProblem({ key: selection, text: 'Usage could not be refreshed. Model execution is unchanged.' }); }
      finally { running = false; if (active) setBusy(''); }
    }
    void refresh(); const timer = setInterval(() => void refresh(), 60_000); const visible = () => { if (document.visibilityState !== 'hidden') void refresh(); }; document.addEventListener('visibilitychange', visible);
    return () => { active = false; controller.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, [readEnabled, available, supported, selection, summary.model, retry]);
  const usage = summary.usage; const provider = summary.model?.split('/')[0] ?? harness ?? 'Unknown provider'; const meter = weeklyUsage(data, now, available && supported, !!error);
  const weekHistory = week?.key === selection && meter.state !== 'stale' ? week.value : undefined;
  const projection = weekHistory ? projectPace(weekHistory.points, weekHistory.resetsAt, now) : undefined;
  const warning = weekHistory ? headsUp(projection, weekHistory.resetsAt, now) : meter.paceWarning ? 'At this average pace, the weekly allowance may run out before reset.' : undefined;
  const weeklyText = harness === 'agy' ? 'Open for Antigravity allowance and reset details.' : data ? data.status === 'available' ? (data.source === 'session_estimate' ? 'Unverified Claude session estimate. ' : '') + weeklyDescription(meter, now) : 'Weekly allowance is unavailable.' : error ? 'Weekly allowance could not be read.' : available && supported && summary.model ? 'Weekly allowance is loading.' : 'Weekly allowance is unavailable.';
  const usageTitle = usage ? `${compact(usage.total)} session tokens${summary.billing === 'api' && usage.cost !== undefined ? `, ${money(usage.cost)} catalog cost estimate` : ''}. Open plan and provider limits.` : 'Session tokens, estimated API cost, subscription plan and provider limits';
  return <div className="provider-usage" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }} onKeyDown={event => { if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); button.current?.focus({ preventScroll: true }); } }}>
    <button ref={button} type="button" className="command-icon-button usage-trigger" data-variant="ghost" data-size="md" data-weekly-state={meter.state} data-pace-warning={(weekHistory ? !!projection?.runOutAt : meter.paceWarning) || undefined} aria-label="Provider and session usage" aria-description={weeklyText} aria-expanded={open} aria-controls={id} title={`Usage: ${weeklyText} ${usageTitle}`} onClick={() => setOpen(value => !value)}>{meter.reported ? <WeeklyGauge percent={meter.percent} elapsedPercent={meter.elapsedPercent} countdown={meter.countdown} /> : <ActionIcon name="usage" />}</button>
    {open && <section id={id} className="usage-panel" aria-label="Provider and session usage"><header><strong>{providerName(provider)}</strong><span>{modeName(summary.billing)}</span><CommandButton variant="ghost" size="sm" aria-label="Refresh provider usage" disabled={busy || !available || !supported || !summary.model} onClick={() => { forceNext.current = selection; setRetry(value => value + 1); }}><ActionIcon name="reload" />{busy ? 'Loading…' : 'Refresh'}</CommandButton></header><h3>{harness === 'agy' ? 'Session (reported prompts)' : harness === 'claude' ? 'Session (current CLI run)' : 'Session'}</h3>{usage ? <dl><dt>Input</dt><dd>{usage.input?.toLocaleString() ?? '?'} tokens</dd><dt>Output</dt><dd>{usage.output?.toLocaleString() ?? '?'} tokens</dd><dt>Cache read / write</dt><dd>{usage.cacheRead?.toLocaleString() ?? '?'} / {usage.cacheWrite?.toLocaleString() ?? '?'} tokens</dd><dt>Total</dt><dd>{usage.total.toLocaleString()} tokens</dd><dt>{harness === 'claude' ? 'Claude-reported cost estimate' : 'Catalog cost estimate'}</dt><dd>{usage.cost === undefined ? 'Not reported' : money(usage.cost)}</dd></dl> : <p>Session totals are unavailable from {harness ? providerName(harness) : 'this Pi'}.</p>}<h3>Provider account</h3>{notice && <p className="usage-notice">Individual quota reached at {deadline(notice.at)}. Reported reset: <time dateTime={new Date(notice.resetsAt).toISOString()}>{new Date(notice.resetsAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'medium' })}</time> ({notice.resetsAt > now ? relativeReset(notice.resetsAt, now) : 'deadline passed'}).</p>}{meter.elapsedPercent !== undefined && <p className="usage-week-comparison">{meter.elapsedPercent.toFixed(1)}% of the week elapsed{meter.percent !== undefined && ` · ${meter.percent.toFixed(1)}% of allowance used`}<br /><small>Outer ring: allowance used · inner ring: time elapsed · center: time until reset</small></p>}{warning && <Callout tone="warn">{warning}</Callout>}{weekHistory ? <UsageWeekChart history={weekHistory} projection={projection} now={now} /> : meter.state !== 'stale' && history?.key === selection && <WeeklySparkline points={history.points} />}{weekHistory && projection && !projection.runOutAt && <p className="usage-week-comparison">At this pace: about {Math.round(projection.atReset)}% used by reset.</p>}{!available ? <p>Reconnect to read current provider usage.</p> : !supported || !summary.model ? <p>{harness ? `This ${providerName(harness)} session does not expose provider account limits. Check your provider account for allowance details.` : 'Reload Pi to enable provider account usage.'}</p> : <>{error && <Callout tone="warn">{error}</Callout>}{data ? <AccountUsage data={data} now={now} /> : !error && <p role="status">Loading provider usage…</p>}</>}</section>}
  </div>;
}
