const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const DECAY = Math.LN2 / DAY;
const PRIOR_WEIGHT = -Math.expm1(-DECAY * 2 * HOUR);
export interface PacePoint { at: number; percent: number; }
export interface PaceProjection { rate: number; runOutAt?: number; atReset: number; lowAtReset: number; highAtReset: number; provisional: boolean; }

/**
 * Weight measured interval rates by elapsed time, with a 24-hour half-life. A drop starts the history over.
 */
export function projectPace(points: readonly PacePoint[], resetsAt: number, now: number): PaceProjection | undefined {
  const last = points.at(-1); if (!last || resetsAt <= now) return;
  if (last.percent >= 100) return { rate: 0, atReset: last.percent, lowAtReset: last.percent, highAtReset: last.percent, runOutAt: last.at, provisional: false };
  const remaining = resetsAt - last.at;
  if (remaining <= 0) return;
  // With little history, two weak scenarios span no further use to using the rest by reset.
  const prior = (100 - last.percent) / 2;
  let weight = PRIOR_WEIGHT, sum = PRIOR_WEIGHT * prior, squares = PRIOR_WEIGHT * 2 * prior ** 2;
  for (let i = points.length - 1; i > 0; i--) {
    const a = points[i-1], b = points[i], elapsed = b.at - a.at;
    if (b.percent < a.percent) break;
    if (elapsed <= 0) continue;
    // Integrate the decay across the interval so frequent polling does not outweigh a long idle period.
    const w = Math.exp(-DECAY * (last.at - b.at)) * -Math.expm1(-DECAY * elapsed);
    const extra = (b.percent - a.percent) * remaining / elapsed;
    weight += w; sum += w * extra; squares += w * extra ** 2;
  }
  const extra = sum / weight, deviation = Math.sqrt(Math.max(0, squares / weight - extra ** 2));
  const rate = extra / remaining, atReset = last.percent + extra;
  const runOutAt = rate > 0 ? last.at + (100 - last.percent) / rate : undefined;
  // The band shows the likely range, not every pace the week has seen: three quarters of the spread, at most twelve points each way.
  const spread = Math.min(12, deviation * .75);
  return { rate, atReset, lowAtReset: Math.max(last.percent, atReset - spread), highAtReset: atReset + spread,
    provisional: weight < 2 * PRIOR_WEIGHT, ...(runOutAt !== undefined && runOutAt < resetsAt ? { runOutAt } : {}) };
}

export function resetDelta(pace: PaceProjection, reset: number) {
  if (pace.runOutAt !== undefined) {
    if (!pace.rate) return 'Full';
    const minutes = Math.max(1, Math.round((reset - pace.runOutAt) / 60_000));
    if (minutes < 60) return `-${minutes}m`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `-${hours}h`;
    return `-${Math.floor(hours / 24)}d` + (hours % 24 ? ` ${hours % 24}h` : '');
  }
  const left = 100 - pace.atReset;
  return left <= 0 ? '0%' : left < .5 ? '+<1%' : `+${Math.round(left)}%`;
}

export function forecastRange(pace: PaceProjection) {
  const low = Math.floor(Math.min(100, pace.lowAtReset)), high = Math.ceil(Math.min(100, pace.highAtReset));
  return low === high ? `${low}%` : `${low}–${high}%`;
}

/** Each edge stops climbing once it reaches the 100% quota line. */
export function forecastBand(last: PacePoint, reset: number, pace: PaceProjection): PacePoint[] {
  const edge = (percent: number): PacePoint => percent <= 100 || last.percent >= 100 ? { at: reset, percent }
    : { at: last.at + (reset - last.at) * (100 - last.percent) / (percent - last.percent), percent: 100 };
  const high = edge(pace.highAtReset), low = edge(pace.lowAtReset);
  return [last, high, { ...high, at: reset }, { ...low, at: reset }, low];
}

function dayPart(date: Date) {
  const hour = date.getHours();
  return hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night';
}
function dayOffset(at: number, now: number) {
  const day = (time: number) => { const date = new Date(time); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };
  return Math.round((day(at) - day(now)) / DAY);
}
const weekday = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: 'long' });

/** "tomorrow morning", "tonight", "in about 3 hours", "Thursday afternoon". */
export function friendlyWhen(at: number, now: number) {
  const ahead = at - now;
  if (ahead < 45 * 60_000) return 'within the hour';
  if (ahead < 4 * HOUR) return `in about ${Math.round(ahead / HOUR)} hour${Math.round(ahead / HOUR) === 1 ? '' : 's'}`;
  const offset = dayOffset(at, now); const part = dayPart(new Date(at));
  // Small hours after midnight still read as tonight.
  if (offset === 0 || offset === 1 && part === 'night' && new Date(at).getHours() < 5) return part === 'night' ? 'tonight' : `this ${part}`;
  if (offset === 1) return `tomorrow ${part === 'night' ? 'night' : part}`;
  return `${weekday(at)} ${part}`;
}
function resetName(at: number, now: number) {
  const offset = dayOffset(at, now);
  return offset === 0 ? "today's" : offset === 1 ? "tomorrow's" : `${weekday(at)}'s`;
}
export function headsUp(projection: PaceProjection | undefined, resetsAt: number, now: number) {
  if (!projection?.runOutAt) return;
  if (projection.runOutAt <= now) return projection.rate === 0
    ? `You've run out. The allowance comes back with ${resetName(resetsAt, now)} reset.`
    : `At the last measured pace, you may already have reached the limit. The allowance resets with ${resetName(resetsAt, now)} reset.`;
  return `Heads up. At this pace you'll run out ${friendlyWhen(projection.runOutAt, now)}, before ${resetName(resetsAt, now)} reset.`;
}
