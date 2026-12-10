import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { agy, antigravity, ownTurnTiming } from '../packages/harness-host/agy.ts';
import { agyTranscriptPath, agyTrigger } from '../packages/harness-host/agy-transcript.ts';
import type { Events } from '../packages/harness-host/codex.ts';

// An ACP agent that answers every prompt at once and, when told to, keeps talking after the turn ended.
const fake = `
const send = m => console.log(JSON.stringify({ jsonrpc: '2.0', ...m }));
const update = u => send({ method: 'session/update', params: { sessionId: 'fake-session', update: u } });
const chunk = text => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params: p } = JSON.parse(line);
  if (method === 'initialize') send({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
  if (method === 'session/new') send({ id, result: { sessionId: 'fake-session', configOptions: [] } });
  if (method === 'session/cancel') require('node:fs').appendFileSync(process.argv[2], 'cancel\\n');
  if (method !== 'session/prompt') return;
  const text = p.prompt[0].text;
  chunk('ok'); send({ id, result: { stopReason: 'end_turn' } });
  if (text === 'late') chunk('stale');
  if (text === 'background') setTimeout(() => {
    chunk('Background ');
    update({ sessionUpdate: 'tool_call', toolCallId: 't1', name: 'run_command', title: 'gh pr view', status: 'in_progress' });
    update({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' });
    chunk('reply');
  }, 150);
  if (text === 'duplicate') setTimeout(() => chunk('Already  streamed\\nreply'), 150);
  if (text === 'hang') setTimeout(() => update({ sessionUpdate: 'tool_call', toolCallId: 't2', name: 'run_command', status: 'in_progress' }), 150);
});`;

async function until(predicate: () => boolean, timeout = 5000) {
  const start = Date.now();
  while (!predicate()) { if (Date.now() - start > timeout) throw Error('Condition timed out'); await sleep(10); }
}
type Seen = [string, ...unknown[]];
async function bridge(transcript?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-agy-own-')), script = join(dir, 'fake.cjs'), log = join(dir, 'log');
  writeFileSync(script, fake); writeFileSync(log, '');
  const seen: Seen[] = [];
  const events: Events = {
    ownTurn: () => seen.push(['own']), notice: text => seen.push(['notice', text]), telemetry() {},
    text: (id, text, done) => seen.push(['text', id, text, done]),
    tool: (id, name, state, _title, output) => seen.push(['tool', id, name, state, output]),
    settled: error => seen.push(['settled', error]), lost: () => seen.push(['lost']), approve: async () => false,
  };
  const native = await agy(process.execPath, dir, events, undefined, false, { ...antigravity, quota: false, args: () => [script, log], transcript: transcript ? () => transcript : undefined });
  const count = (kind: string) => seen.filter(([k]) => k === kind).length;
  return { native, seen, count, log, async turn(text: string) { const n = count('settled'); await native.prompt(text); await until(() => count('settled') > n); },
    close() { native.close(); rmSync(dir, { recursive: true, force: true }); } };
}
const step = (index: number, type: string, extra: object = {}) => JSON.stringify({ step_index: index, source: type === 'SYSTEM_MESSAGE' ? 'SYSTEM' : 'MODEL', type, status: 'DONE', created_at: '2026-12-04T04:55:16Z', ...extra }) + '\n';
const trigger = (index: number) => step(index, 'SYSTEM_MESSAGE', { content: '<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-04T04:55:16Z sender=fake-session/task-682 priority=MESSAGE_PRIORITY_HIGH content=Check the pull requests.\n</SYSTEM_MESSAGE>' });
const timing = { ...ownTurnTiming };
test.beforeEach(() => Object.assign(ownTurnTiming, { idle: 250, working: 900, afterTurn: 60 }));
test.afterEach(() => Object.assign(ownTurnTiming, timing));

test('ACP updates outside a prompt become an own turn that settles once they go quiet', async () => {
  const b = await bridge();
  try {
    await b.turn('late'); await sleep(120);
    assert.equal(b.count('own'), 0, 'a chunk trailing the finished turn is not a new turn');
    b.seen.length = 0;
    await b.turn('background');
    await until(() => b.count('settled') === 2);
    const own = b.seen.slice(b.seen.findIndex(([k]) => k === 'own'));
    const item = own[1][1];
    assert.deepEqual(own, [['own'], ['text', item, 'Background ', false], ['tool', 't1', 'run_command', 'running', ''], ['tool', 't1', 'run_command', 'success', ''],
      ['text', item, 'reply', false], ['text', item, null, true], ['settled', false]]);
    assert.notEqual(item, b.seen.find(([k]) => k === 'text')![1], 'the own turn has its own message');
    // A prompt that reaches the bridge while the own turn is open takes over without a second settle for it.
    b.seen.length = 0;
    await b.turn('hang'); await until(() => b.count('own') === 1);
    await b.turn('plain');
    assert.deepEqual(b.seen.filter(([k]) => k === 'settled' || k === 'tool').map(([k, , , state]) => k === 'tool' ? state : k), ['settled', 'running', 'incomplete', 'settled']);
    // Aborting an own turn cancels the harness and ends it at once.
    await b.turn('hang'); await until(() => b.count('own') === 2);
    const settled = b.count('settled'); await b.native.abort();
    assert.equal(b.count('settled'), settled + 1);
  } finally { b.close(); }
});

test('steps logged after a system message appear once, across garbled lines, rewrites and replaced files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-agy-log-')), file = join(dir, 'logs', 'transcript.jsonl');
  mkdirSync(join(dir, 'logs'));
  writeFileSync(file, trigger(1) + step(2, 'PLANNER_RESPONSE', { content: 'Old reply' }));
  const b = await bridge(file);
  try {
    await b.turn('plain');
    // The turn's own steps, even ones written just after it ended, are not a background run.
    appendFileSync(file, step(3, 'PLANNER_RESPONSE', { content: 'ok' }));
    await sleep(400); b.seen.length = 0;
    appendFileSync(file, trigger(4) + step(5, 'PLANNER_RESPONSE', { tool_calls: [{ name: 'run_command', args: { CommandLine: 'gh pr view' } }, { name: 'bad name!', args: 7 }] }));
    appendFileSync(file, '{"step_index":6,"type":"GENERIC"\n\u0000\u0001 not json\n[]\n' + step(7, 'GENERIC', { content: 'Created At: 2026-12-04T05:55:34+01:00\nCompleted At: 2026-12-04T05:55:37+01:00\nCommand exited with code 0.' }));
    appendFileSync(file, step(8, 'GENERIC', { status: 'ERROR', content: 'failed' }) + step(9, 'PLANNER_RESPONSE', { content: '6h check: no changes.' }).slice(0, 40));
    await until(() => b.seen.filter(([k]) => k === 'tool').length === 4);
    assert.equal(b.count('settled'), 0, 'a half-written line waits for its end');
    appendFileSync(file, step(9, 'PLANNER_RESPONSE', { content: '6h check: no changes.' }).slice(40));
    await until(() => b.count('settled') === 1);
    const first = 'log:fake-session:5:0', second = 'log:fake-session:5:1';
    assert.deepEqual(b.seen.map(row => row[0] === 'text' ? ['text', row[2], row[3]] : row), [['own'], ['notice', 'Antigravity ran scheduled task task-682.'],
      ['tool', first, 'run_command', 'running', ''], ['tool', second, 'tool', 'running', ''],
      ['tool', first, 'run_command', 'success', 'Command exited with code 0.'], ['tool', second, 'tool', 'error', 'failed'],
      ['text', '6h check: no changes.', true], ['settled', false]]);
    // A rewritten, shorter log repeats old steps; only the new ones are published.
    b.seen.length = 0;
    writeFileSync(file, step(9, 'PLANNER_RESPONSE', { content: '6h check: no changes.' }) + trigger(10) + step(11, 'PLANNER_RESPONSE', { content: 'Second run.' }));
    await until(() => b.count('settled') === 1);
    assert.deepEqual(b.seen.filter(([k]) => k === 'text').map(row => row[2]), ['Second run.']);
    // A replaced file is followed too.
    b.seen.length = 0;
    writeFileSync(`${file}.new`, step(11, 'PLANNER_RESPONSE', { content: 'Second run.' }) + trigger(12) + step(13, 'PLANNER_RESPONSE', { content: 'Third run with a much longer reply than the file it replaces held before.' }));
    renameSync(`${file}.new`, file);
    await until(() => b.count('settled') === 1);
    assert.deepEqual(b.seen.filter(([k]) => k === 'text').map(row => row[2]), ['Third run with a much longer reply than the file it replaces held before.']);
    // What ACP already streamed is not repeated from the log.
    b.seen.length = 0; ownTurnTiming.idle = 3000;
    await b.turn('duplicate'); await until(() => b.count('own') === 1);
    appendFileSync(file, trigger(14) + step(15, 'PLANNER_RESPONSE', { content: 'Already streamed reply' }));
    await until(() => b.count('settled') === 2);
    assert.deepEqual(b.seen.slice(b.seen.findIndex(([k]) => k === 'own')).map(row => row[0] === 'text' ? ['text', row[2], row[3]] : row),
      [['own'], ['text', 'Already  streamed\nreply', false], ['notice', 'Antigravity ran scheduled task task-682.'], ['text', null, true], ['settled', false]]);
  } finally { b.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('the trigger notice names what woke the harness, and the log path stays inside the harness home', () => {
  const message = (body: string, sender = 'a3c6326b/task-291') => `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-03T02:14:46Z sender=${sender} priority=MESSAGE_PRIORITY_HIGH content=${body}`;
  assert.equal(agyTrigger(message('Task id "a3c6326b/task-291" finished with result:\nok')), 'Antigravity continued after background task task-291 finished.');
  assert.equal(agyTrigger(message('Task id "a3c6326b/task-291" was canceled with result:')), 'Antigravity continued after background task task-291 was canceled.');
  assert.equal(agyTrigger(message('Background command is still running after 900s: make')), 'Antigravity checked on background task task-291.');
  assert.equal(agyTrigger(message('[Notice] All background tasks have been stopped.', 'system')), 'Antigravity started a turn on its own.');
  assert.equal(agyTranscriptPath('abc-1', '/h'), '/h/brain/abc-1/.system_generated/logs/transcript.jsonl');
  assert.throws(() => agyTranscriptPath('../x', '/h'));
});
