import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../apps/coordinator/src/store.ts';
import { UsageHistory } from '../apps/coordinator/src/usage-history.ts';
import { headsUp, projectPace } from '../apps/web/src/usage-pace.ts';
import type { ProviderUsage } from '../packages/protocol/src/usage.ts';
import { applyClaudeAccountSnapshot, claudeAccountSnapshot } from '../packages/harness-host/claude-quota.ts';

const temp = () => mkdtempSync(join(tmpdir(), 'starchoir-usage-'));
const HOUR = 3_600_000;
const reading = (checkedAt: number, usedPercent: number, resetsAt: number): ProviderUsage => ({ provider: 'anthropic', model: 'claude-x', mode: 'subscription', status: 'available', checkedAt, windows: [{ kind: 'secondary', seconds: 604_800, usedPercent, resetsAt }], money: [] });

test('weekly history attributes each allowance rise by activity share and keeps accounts apart by reset time', () => {
  const dir = temp(); const store = new Store(dir); let now = Date.UTC(2026, 11, 1, 8); const resetsAt = now + 3 * 24 * HOUR;
  const history = new UsageHistory(store, () => now);
  try {
    for (const id of ['m','elsewhere']) store.db.prepare('INSERT INTO machines(id,label,publicKey,revoked,created) VALUES (?,?,?,0,0)').run(id,id,id);
    const usage = (input: number) => ({ input, output: 0, total: input });
    history.activity('m', 'mine', 'anthropic/claude-x', usage(1000)); history.activity('m', 'other', 'anthropic/claude-x', usage(1000));
    history.reading('m', reading(now, 10, resetsAt));
    now += HOUR; history.activity('m', 'mine', 'anthropic/claude-x', usage(4000)); history.activity('m', 'other', 'anthropic/claude-x', usage(2000));
    now += HOUR; history.reading('m', reading(now, 18, resetsAt));
    // A new CLI run starts its totals at zero again; its tokens still count.
    history.activity('m', 'mine', 'anthropic/claude-x', usage(500));
    // A different account (another reset time) read from elsewhere stays out of this week.
    history.reading('elsewhere', reading(now, 90, resetsAt + 2 * 24 * HOUR));
    const view = history.view('anthropic', 'm', 'mine')!;
    assert.deepEqual(view.points.map(point => point.percent), [10, 18]);
    assert.equal(view.sessionPercent, 6);
    assert.deepEqual(view.activity.map(bucket => [bucket.total, bucket.mine]), [[4000, 3000], [500, 500]]);
    const reopened = new UsageHistory(store, () => now);
    reopened.activity('m', 'mine', 'anthropic/claude-x', usage(500));
    assert.equal(reopened.view('anthropic', 'm', 'mine')!.activity.at(-1)!.mine, 500, 'a reconnect does not count the same total twice');
  } finally { store.db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('the usage overview groups shared windows, excludes revoked machines and keeps unattributed activity in the total', () => {
  const dir = temp(); const store = new Store(dir); const now = 500 * HOUR, reset = now + 24 * HOUR;
  try {
    for (const id of ['one','two','three','revoked']) store.db.prepare('INSERT INTO machines(id,label,publicKey,revoked,created) VALUES (?,?,?,?,0)').run(id,id,id,Number(id === 'revoked'));
    const history = new UsageHistory(store, () => now);
    history.reading('one', reading(now - 3*HOUR, 90, reset + HOUR));
    history.reading('one', reading(now - 3*HOUR + HOUR/2, 10, reset));
    history.reading('two', reading(now, 15, reset + 1000));
    history.reading('three', reading(now, 70, reset + HOUR)); history.reading('revoked', reading(now, 99, reset));
    for (const [provider, machine, total] of [['claude','one',12],['other','two',5],['claude','revoked',99]] as const) store.db.prepare('INSERT INTO usage_activity VALUES (?,?,?,?,?)').run(machine,'session',provider,now-HOUR,total);
    store.db.prepare('INSERT INTO usage_activity VALUES (?,?,?,?,?)').run('one','session','claude',now-3*HOUR,200);
    const view = history.overview(); assert.deepEqual(view.accounts.map(a => a.points.map(p => p.percent)), [[10,15],[70]]);
    assert.deepEqual(view.accounts[0].activity, [{at:now-HOUR,total:12}]); assert.deepEqual(view.activity, [{at:now-3*HOUR,total:200},{at:now-HOUR,total:17}]);
    const details = history.view('claude', 'one', 'session')!;
    assert.deepEqual(details.points, view.accounts[0].points);
    assert.deepEqual(details.activity, [{at:now-HOUR,total:12,mine:12}]);
    assert.equal(history.view('claude', 'two', 'session')?.resetsAt, details.resetsAt);
  } finally { store.db.close(); rmSync(dir, {recursive:true,force:true}); }
});
test('Claude weekly history records only dated account snapshots and keeps genuine corrections', () => {
  const dir = temp(); const store = new Store(dir);
  const now = 500 * HOUR, reset = now + 24 * HOUR;
  const history = new UsageHistory(store, () => now);
  const estimate: ProviderUsage = { ...reading(now, 6, reset), provider: 'claude', source: 'session_estimate' };
  const config = (fetchedAtMs: number, percent: number, accountUuid = 'account') => ({
    oauthAccount: { accountUuid: 'account' },
    cachedUsageUtilization: { accountUuid, fetchedAtMs, utilization: { seven_day: { utilization: Math.round(percent), utilization_precise: percent, resets_at: new Date(reset + 300).toISOString() } } },
  });
  const apply = (value: ReturnType<typeof config>) => applyClaudeAccountSnapshot(estimate, claudeAccountSnapshot(value, now));
  try {
    store.db.prepare('INSERT INTO machines(id,label,publicKey,revoked,created) VALUES (?,?,?,?,0)').run('m','m','m',0);
    store.db.prepare('INSERT INTO usage_readings(provider,machine,at,percent,resetsAt) VALUES (?,?,?,?,?)').run('claude','m',now - 100,6,reset);
    const first = apply(config(now - 3 * HOUR, 8.8));
    assert.equal(first.checkedAt, now);
    assert.equal(first.observedAt, now - 3 * HOUR);
    history.reading('m', first);
    history.reading('m', estimate);
    history.reading('m', { ...estimate, source: 'account' });
    history.reading('m', apply(config(now - 4 * HOUR, 6)));
    history.reading('m', apply(config(now - HOUR, 7.5)));
    const points = [{ at: now - 3*HOUR, percent: 8.8 }, { at: now - HOUR, percent: 7.5 }];
    assert.deepEqual(history.view('claude', 'm', 'session')?.points, points);
    assert.deepEqual(history.overview().accounts[0]?.points, points);
    assert.equal(apply(config(now - HOUR, 1, 'another account')), estimate);
    const otherWindow = { ...estimate, windows: [{ ...estimate.windows[0], resetsAt: reset + HOUR }] };
    assert.equal(applyClaudeAccountSnapshot(otherWindow, claudeAccountSnapshot(config(now - HOUR, 7.5), now)), otherWindow);
  } finally { store.db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('pace projection starts with a wide range and narrows with consistent recency-weighted readings', () => {
  const now = new Date(2026, 11, 3, 20, 0).getTime(); const resetsAt = new Date(2026, 11, 7, 9, 0).getTime();
  const points = [{ at: now - 60 * HOUR, percent: 80 }, { at: now - 48 * HOUR, percent: 5 }, { at: now - 24 * HOUR, percent: 17 }, { at: now, percent: 53 }];
  const projection = projectPace(points, resetsAt, now)!;
  assert.deepEqual(projection, projectPace(points.slice(1), resetsAt, now));
  const reset = now + 24 * HOUR;
  const priorWeight = 1 - 2 ** (-2/24);
  const weighted = projectPace(points, reset, now)!;
  const expected = 53 + (12 * .25 + 36 * .5 + 23.5 * priorWeight) / (.75 + priorWeight);
  assert.ok(Math.abs(weighted.atReset - expected) < 1e-8);
  const steady = projectPace([{ at: now - 48 * HOUR, percent: 5 }, { at: now, percent: 53 }], reset, now)!;
  assert.ok(weighted.highAtReset - weighted.lowAtReset > steady.highAtReset - steady.lowAtReset);
  const first = projectPace(points.slice(-1), reset, now)!;
  assert.deepEqual([first.lowAtReset, first.atReset, first.highAtReset, first.provisional], [64.5, 76.5, 88.5, true]);
  const sparse = projectPace([{ at: now - HOUR, percent: 1 }, { at: now, percent: 3 }], reset, now)!;
  assert.ok(sparse.provisional && sparse.lowAtReset < sparse.atReset && sparse.atReset < sparse.highAtReset);
  const slow = projectPace([{ at: now - 12 * HOUR, percent: 20 }, { at: now, percent: 21 }], resetsAt, now)!;
  assert.equal(slow.runOutAt, undefined); assert.equal(headsUp(slow, resetsAt, now), undefined);
  assert.equal(headsUp(projectPace([{ at: now - 3 * HOUR, percent: 90 }, { at: now, percent: 99 }], resetsAt, now), resetsAt, now), "Heads up. At this pace you'll run out within the hour, before " + new Date(resetsAt).toLocaleDateString(undefined, { weekday: 'long' }) + "'s reset.");
});
