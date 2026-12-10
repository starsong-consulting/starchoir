import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { agyAllowance } from '../packages/harness-host/agy-quota.ts';
import { agyQuotaNotice } from '../apps/web/src/agy-quota-notice.ts';
import { providerUsage } from '../packages/protocol/src/usage.ts';
import type { ContentEntry } from '../packages/protocol/src/index.ts';

const report = () => JSON.parse(readFileSync(new URL('./fixtures/agy-usage.json', import.meta.url), 'utf8'));
const at = Date.parse('2026-11-25T13:55:05Z'), resetsAt = Date.parse('2026-11-25T15:11:26Z');
test('Antigravity reads only an unambiguous enabled account bucket from the read-only usage report', () => {
  const value = report(); const buckets = value.command.data.groups[0].buckets;
  const reading = () => agyAllowance(value, 'fixture', at);
  assert.deepEqual(reading().windows, [{ kind: 'primary', seconds: 18000, usedPercent: 37.5, resetsAt, remaining: undefined }]);
  assert.doesNotMatch(JSON.stringify(reading()), /redacted|total_tokens|Individual/);
  buckets.push({ ...buckets[0] }); assert.equal(reading().status, 'unavailable');
  buckets[1].disabled = true; assert.equal(reading().status, 'available');
  delete buckets[0].window; buckets[0].remaining_fraction = 0; assert.equal(reading().windows[0].seconds, undefined); assert.equal(reading().windows[0].usedPercent, 100);
  delete buckets[0].remaining_fraction; assert.equal(reading().windows[0].usedPercent, undefined); assert.equal(reading().windows[0].resetsAt, resetsAt);
  buckets[0].reset_time = 'tomorrow'; buckets[0].remaining_fraction = 1.1; assert.equal(reading().status, 'unavailable');
  buckets[0].remaining_fraction = 0.5; value.num_turns = 1; assert.equal(reading().status, 'unavailable');
});
test('family selection preserves each reported duration, reset and percentage across account pools', () => {
  const value = JSON.parse(readFileSync(new URL('./fixtures/agy-usage-pools.json', import.meta.url), 'utf8'));
  value.command.data.groups.reverse();
  const read = (model: string) => providerUsage.parse(agyAllowance(value, model, at));
  const gemini = read('Gemini 3 Pro').windows;
  assert.deepEqual(gemini.map(w => [w.seconds, w.usedPercent, w.resetsAt]), [[18000, 100, resetsAt], [604800, 37.5, Date.parse('2026-12-01T10:00:00Z')]]);
  const claude = read('claude-sonnet-4').windows;
  assert.deepEqual(claude.map(w => [w.seconds, w.usedPercent, w.resetsAt]), [[18000, 0, Date.parse('2026-11-25T16:00:00Z')], [604800, 0, Date.parse('2026-12-01T11:00:00Z')]]);
  assert.deepEqual(read('GPT-OSS').windows, claude);
  for (const model of ['Auto', 'unknown', 'not-gemini']) {
    const result = read(model);
    assert.deepEqual(result.windows, []);
    assert.deepEqual(result.pools, [{ name: 'Gemini Models', windows: gemini }, { name: 'Claude and GPT models', windows: claude }]);
    assert.doesNotMatch(JSON.stringify(result), /redacted|total_tokens/);
  }
  value.command.data.groups.pop();
  assert.equal(read('gemini-pro').status, 'unavailable');
  assert.equal(read('Auto').pools?.length, 1);
});
test('individual quota notice keeps the original reset on refresh/replay and supplies no window or percentage', () => {
  const row = { kind: 'message', role: 'assistant', id: 'fixture', state: 'complete', truncated: false, text: '⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h16m21s.' } as const;
  const entry: ContentEntry = { row, at };
  assert.deepEqual(agyQuotaNotice([entry]), { at, resetsAt });
  assert.deepEqual(agyQuotaNotice([{ history: true, at: resetsAt, row: { ...row, messageAt: at } }]), { at, resetsAt });
  assert.equal(agyQuotaNotice([{ ...entry, history: true }]), undefined);
  assert.equal(agyQuotaNotice([{ ...entry, row: { ...row, role: 'user' } }]), undefined);
});

test('readAgyAllowance never dispatches print mode on a CLI predating read-only slash reports', async () => {
  const { mkdtemp, readFile, rm, writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path'); const { tmpdir } = await import('node:os');
  const { readAgyAllowance } = await import('../packages/harness-host/agy-quota.ts');
  const dir = await mkdtemp(join(tmpdir(), 'agy-old-'));
  try {
    const executable = join(dir, 'agy');
    await writeFile(executable, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$0.calls"\necho 1.1.10\n', { mode: 0o700 });
    assert.equal((await readAgyAllowance(executable, 'example', new AbortController().signal)).reason, 'unsupported');
    assert.equal(await readFile(executable + '.calls', 'utf8'), '--version\n');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
