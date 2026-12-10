import test from 'node:test';
import assert from 'node:assert/strict';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { CompactionState } from '../packages/pi-extension/src/compaction-state.ts';
import { getSummary } from '../packages/pi-extension/src/adapter.ts';

test('requested compaction blocks idle-looking preflight until completion, cancellation or a superseding signal', () => {
  const tracker = new CompactionState(); const first = new AbortController(); tracker.begin(first.signal); assert.equal(tracker.active, true);
  const ctx = { cwd: '/not-a-repo', sessionManager: { getSessionId: () => 's' }, isIdle: () => false, hasPendingMessages: () => false } as unknown as ExtensionContext;
  assert.equal(getSummary({ getSessionName: () => undefined }, ctx, false, tracker.active).state, 'compacting'); ctx.isIdle = () => true; assert.equal(getSummary({ getSessionName: () => undefined }, ctx, false, tracker.active).state, 'compacting');
  tracker.finish(); assert.equal(getSummary({ getSessionName: () => undefined }, ctx, false, tracker.active).state, 'idle');
  tracker.request(); assert.equal(tracker.active, true);
  const second = new AbortController(); tracker.begin(second.signal); first.abort(); assert.equal(tracker.active, true); second.abort(); assert.equal(tracker.active, false); tracker.begin(first.signal); assert.equal(tracker.active, false); tracker.begin(new AbortController().signal); tracker.finish(); assert.equal(tracker.active, false);
});
