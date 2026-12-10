import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { FakeAgent, harness, until, sleep } from '../packages/test-fixtures/fakes.ts';

// A busy session produces bursts of one frame kind. If every kind shared one budget, a burst
// of tree reads or activity events would drop unrelated frames from the same session and make
// a healthy connection look stalled.
function captureErrors() {
  const lines: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { lines.push(args.map(String).join(' ')); };
  return { lines, restore: () => { console.error = original; } };
}

test('a burst of one frame kind does not consume the shared frame budget', async () => {
  const h = await harness(); const config = await h.enroll(); const agent = new FakeAgent(config, undefined, { advancedControls: true });
  const log = captureErrors();
  try {
    await until(() => agent.registered);
    for (let index = 0; index < 601; index++) agent.send({ v: 1, type: 'event', event: 'run_started' });
    await until(() => log.lines.some(line => line.includes('Frame rate limit (event)')));
    const limited = log.lines.filter(line => line.includes('Frame rate limit')).length;
    assert.equal(limited, 1);
    agent.send({ v: 1, type: 'result', id: randomUUID(), seq: 1, outcome: 'invoked' });
    await sleep(150);
    assert.equal(log.lines.some(line => line.includes('Frame rate limit (result)')), false, log.lines.join('\n'));
    assert.equal(log.lines.filter(line => line.includes('Frame rate limit')).length, 1);
  } finally { log.restore(); agent.close(); await h.close(); }
});
