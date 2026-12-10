import test from 'node:test';
import assert from 'node:assert/strict';
import { weeklyUsage, weeklyDescription, resetCountdown, WEEK_SECONDS, USAGE_FRESH_MS } from '../apps/web/src/weekly-usage.ts';
import type { ProviderUsage } from '../packages/protocol/src/usage.ts';
const now = 2_000_000_000_000;
const day = 86_400_000;
const account = (windows: ProviderUsage['windows']): ProviderUsage => ({ provider: 'openai-codex', model: 'test', mode: 'subscription', status: 'available', source: 'account', checkedAt: now, windows, money: [] });
const weekly = (usedPercent: number): ProviderUsage => account([{ kind: 'primary', seconds: WEEK_SECONDS, usedPercent, resetsAt: now + 2 * day }]);
test('weekly allowance follows the reported seven-day duration, not primary/secondary position or monthly spend', () => {
  const data = weekly(42); data.windows.push({ kind: 'secondary', seconds: 18_000, usedPercent: 100 });
  assert.deepEqual(weeklyUsage(data, now, true), { state: 'low', reported: true, percent: 42, elapsedPercent: (1 - 2 / 7) * 100, resetsAt: now + 2 * day, countdown: '2d' });
  data.windows.reverse(); assert.equal(weeklyUsage(data, now, true).percent, 42);
  data.windows = [{ kind: 'secondary', usedPercent: 98 }, { kind: 'primary', seconds: 30 * 86_400, usedPercent: 80 }]; data.money.push({ kind: 'weekly', currency: 'USD', used: 12 });
  assert.deepEqual(weeklyUsage(data, now, true), { state: 'unknown', reported: false });
});
test('weekly gauge colors have explicit boundaries and a reported zero remains a real zero', () => {
  for (const [percent, state] of [[0, 'low'], [74.9, 'low'], [75, 'medium'], [94.9, 'medium'], [95, 'high'], [100, 'high'], [120, 'high']] as const) {
    const meter = weeklyUsage(weekly(percent), now, true); assert.equal(meter.state, state); assert.equal(meter.percent, percent);
  }
});
test('unknown allowances, zero denominators and missing reset times do not invent numbers or dates', () => {
  assert.equal(weeklyUsage(undefined, now, true).state, 'unknown');
  const data = account([{ kind: 'primary', seconds: WEEK_SECONDS }]); let meter = weeklyUsage(data, now, true); assert.equal(meter.percent, undefined); assert.equal(meter.countdown, undefined); assert.match(weeklyDescription(meter, now), /usage not reported.*Reset time not reported/);
  data.windows[0] = { kind: 'primary', seconds: WEEK_SECONDS, limit: 0, remaining: 0 }; assert.equal(weeklyUsage(data, now, true).percent, undefined);
  data.windows[0] = { kind: 'primary', seconds: WEEK_SECONDS, limit: 200, remaining: 50 }; meter = weeklyUsage(data, now, true); assert.equal(meter.percent, 75); assert.equal(meter.state, 'medium'); assert.equal(meter.resetsAt, undefined);
  data.windows[0].resetsAt = now + day; delete data.windows[0].remaining; meter = weeklyUsage(data, now, true); assert.equal(meter.state, 'unknown'); assert.equal(meter.countdown, '1d');
});
test('expired, disconnected, failed or old readings become neutral and never reset usage to zero', () => {
  const data = weekly(98);
  for (const meter of [weeklyUsage(data, now, false), weeklyUsage(data, now, true, true), weeklyUsage(data, now + USAGE_FRESH_MS + 1, true), weeklyUsage({ ...data, checkedAt: now + 60_001 }, now, true), weeklyUsage({ ...data, observedAt: now - USAGE_FRESH_MS - 1 }, now, true), weeklyUsage({ ...data, provider: 'claude', source: 'session_estimate' }, now, true), weeklyUsage(data, now + 2 * day, true)]) {
    assert.equal(meter.state, 'stale'); assert.equal(meter.percent, 98); assert.equal(meter.countdown, undefined); assert.match(weeklyDescription(meter, now), /Last known weekly allowance.*Reading is stale/);
  }
  assert.match(weeklyDescription(weeklyUsage(data, now + 2 * day, true), now + 2 * day), /Reset due; awaiting a provider update/);
});
test('week elapsed compares time against the reported reset and does not invent a period', () => {
  const data = weekly(33); data.windows[0].resetsAt = now + 5.25 * day;
  const meter = weeklyUsage(data, now, true); assert.equal(meter.elapsedPercent, 25); assert.match(weeklyDescription(meter, now), /33.0% used.*25.0% of the week elapsed/);
  assert.equal(weeklyUsage(data, now, false).elapsedPercent, undefined);
  data.windows[0].resetsAt = now + 8 * day; assert.equal(weeklyUsage(data, now, true).elapsedPercent, undefined);
  delete data.windows[0].resetsAt; assert.equal(weeklyUsage(data, now, true).elapsedPercent, undefined);
});
test('pace warning compares the current weekly reading with elapsed time and suppresses unreliable inputs', () => {
  const data = weekly(400 / 7); data.windows[0].resetsAt = now + 3.5 * day;
  let meter = weeklyUsage(data, now, true); assert.equal(meter.paceWarning, true); assert.match(weeklyDescription(meter, now), /may run out before reset/);
  data.windows[0].usedPercent = 50; assert.equal(weeklyUsage(data, now, true).paceWarning, undefined);
  data.windows[0].usedPercent = 49; assert.equal(weeklyUsage(data, now, true).paceWarning, undefined);
  data.windows[0].usedPercent = 60; assert.equal(weeklyUsage(data, now, false).paceWarning, undefined);
  assert.equal(weeklyUsage(data, now, true, true).paceWarning, undefined);
  data.windows[0].resetsAt = now + 8 * day; assert.equal(weeklyUsage(data, now, true).paceWarning, undefined);
  delete data.windows[0].resetsAt; assert.equal(weeklyUsage(data, now, true).paceWarning, undefined);
  data.windows[0].resetsAt = now; assert.equal(weeklyUsage(data, now, true).paceWarning, undefined);
});
test('compact reset countdown progresses through days, hours and minutes without claiming a passed reset', () => {
  assert.equal(resetCountdown(6 * day + 12 * 3_600_000), '7d'); assert.equal(resetCountdown(6 * day + 5 * 3_600_000), '6d'); assert.equal(resetCountdown(23 * 3_600_000), '23h'); assert.equal(resetCountdown(3_600_000 + 56 * 60_000), '2h'); assert.equal(resetCountdown(12 * 60_000), '12m'); assert.equal(resetCountdown(29_999), '<1m'); assert.equal(resetCountdown(0), undefined); assert.equal(resetCountdown(-1), undefined);
});
