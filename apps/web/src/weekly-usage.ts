import type { ProviderUsage } from '../../../packages/protocol/src/usage.ts';
export const WEEK_SECONDS = 7 * 24 * 60 * 60;
export const USAGE_FRESH_MS = 150_000;
export interface WeeklyUsage { state: 'unknown' | 'stale' | 'low' | 'medium' | 'high'; percent?: number; elapsedPercent?: number; resetsAt?: number; countdown?: string; paceWarning?: boolean; reported: boolean; }
export function relativeReset(at: number, now: number) {
  const remaining = at - now;
  if (remaining <= 0) return 'due now';
  if (remaining < 30_000) return 'in <1m';
  const totalMinutes = Math.round(remaining / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `in ${days}d ${hours}h` : `in ${days}d`;
  if (hours > 0) return minutes > 0 ? `in ${hours}h ${minutes}m` : `in ${hours}h`;
  return `in ${minutes}m`;
}
// Building Intl formatters is slow, and usage readouts format deadlines on every render.
const deadlineFormats = new Map<string, Intl.DateTimeFormat>();
const zoneFormat = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' });
export function localDeadline(at: number, dateStyle: 'short' | 'medium' = 'short') {
  let format = deadlineFormats.get(dateStyle);
  if (!format) { format = new Intl.DateTimeFormat(undefined, { dateStyle, timeStyle: 'short' }); deadlineFormats.set(dateStyle, format); }
  const date = new Date(at);
  const formatted = format.format(date);
  const zone = zoneFormat.formatToParts(date).find(part => part.type === 'timeZoneName')?.value;
  return zone && !formatted.includes(zone) ? `${formatted} ${zone}` : formatted;
}
export function resetCountdown(remaining: number) {
  if (remaining <= 0) return;
  if (remaining < 30_000) return '<1m';
  const minutes = Math.round(remaining / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(remaining / 3_600_000);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(remaining / 86_400_000)}d`;
}
export function weeklyUsage(data: ProviderUsage | undefined, now: number, connected: boolean, failed = false): WeeklyUsage {
  const window = data?.status === 'available' ? data.windows.find(window => window.seconds === WEEK_SECONDS) : undefined;
  if (!data || !window) return { state: 'unknown', reported: false };
  const percent = window.usedPercent ?? (window.limit !== undefined && window.limit > 0 && window.remaining !== undefined ? Math.max(0, (window.limit - window.remaining) / window.limit * 100) : undefined);
  const at = data.observedAt ?? data.checkedAt;
  const age = now - at; const stale = data.source === 'session_estimate' || !connected || failed || age > USAGE_FRESH_MS || age < -60_000 || window.resetsAt !== undefined && window.resetsAt <= now;
  const state = stale ? 'stale' : percent === undefined ? 'unknown' : percent >= 95 ? 'high' : percent >= 75 ? 'medium' : 'low';
  const remaining = window.resetsAt === undefined ? undefined : window.resetsAt - at;
  const elapsedPercent = !stale && window.resetsAt !== undefined && window.resetsAt - now > 0 && window.resetsAt - now <= WEEK_SECONDS * 1000 ? (1 - (window.resetsAt - now) / (WEEK_SECONDS * 1000)) * 100 : undefined;
  const paceWarning = !stale && percent !== undefined && remaining !== undefined && remaining > 0 && remaining < WEEK_SECONDS * 1000 && percent / 100 > 1 - remaining / (WEEK_SECONDS * 1000) + 1e-9;
  return { state, reported: true, ...(percent === undefined ? {} : { percent }), ...(elapsedPercent === undefined ? {} : { elapsedPercent }), ...(paceWarning ? { paceWarning: true } : {}), ...(window.resetsAt === undefined ? {} : { resetsAt: window.resetsAt, ...(!stale ? { countdown: resetCountdown(window.resetsAt - now) } : {}) }) };
}
export function weeklyDescription(meter: WeeklyUsage, now: number) {
  if (!meter.reported) return 'Weekly allowance is not reported.';
  const percentage = meter.percent === undefined ? 'usage not reported' : `${meter.percent.toFixed(1)}% used`;
  const reset = meter.resetsAt === undefined ? 'Reset time not reported.' : meter.resetsAt <= now ? 'Reset due; awaiting a provider update.' : `Resets ${relativeReset(meter.resetsAt, now)} (${localDeadline(meter.resetsAt, 'medium')}).`;
  return `${meter.state === 'stale' ? 'Last known weekly allowance' : 'Weekly allowance'}: ${percentage}.${meter.elapsedPercent === undefined ? '' : ` ${meter.elapsedPercent.toFixed(1)}% of the week elapsed.`} ${reset}${meter.paceWarning ? ' At this average pace, the allowance may run out before reset.' : ''}${meter.state === 'stale' ? ' Reading is stale.' : ''}`;
}
