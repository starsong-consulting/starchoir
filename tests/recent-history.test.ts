import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { initialHistory, historyRows, LiveCapture } from '../packages/pi-extension/src/live-content.ts';
import { HistoryReader } from '../packages/pi-extension/src/history.ts';
import { LiveContentStore } from '../apps/coordinator/src/live-content.ts';
import { agentFrame, MAX_CONTENT_FRAME, type ContentRow, type HistoryPage } from '../packages/protocol/src/index.ts';
const entry = (index: number, content = `message-${index}`) => ({ id: `entry-${index}`, type: 'message', message: { role: index % 2 ? 'assistant' : 'user', timestamp: 1000, content } });
function transport(lazyTools: boolean) {
  const frames: any[] = []; const client = new AgentClient({ config: { url: 'http://localhost', machine: randomUUID(), privateKey: 'fixture' }, runtime: randomUUID(), summary: () => ({ localId: 'conversation', cwd: '/work', state: 'idle', pending: false }), execute: () => 'invoked', status: () => {} });
  const internal = client as any; internal.ready = true; internal.generation = randomUUID(); internal.lazyTools = lazyTools; internal.ws = { readyState: 1, bufferedAmount: 0, send: (payload: string, callback: (error?: Error) => void) => { frames.push(JSON.parse(payload)); callback(); } };
  return { client, internal, frames };
}
test('new and resumed captures include the latest message in their first bounded frame on modern and legacy coordinators', () => {
  const branch = Array.from({ length: 1000 }, (_, index) => entry(index));
  for (const lazy of [true, false]) {
    const rows = initialHistory(branch, lazy); const latest = rows.at(-1)?.row; assert.equal(latest?.kind === 'message' && latest.text, 'message-999'); assert.equal(rows.length, lazy ? 6 : 1);
    const t = transport(lazy); const capture = new LiveCapture((row, options) => t.client.content(row, options), undefined, lazy); capture.seed(rows); t.internal.flushContent();
    assert.equal(t.frames.length, 1); assert.ok(agentFrame.safeParse(t.frames[0]).success); assert.ok(Buffer.byteLength(JSON.stringify(t.frames[0])) <= MAX_CONTENT_FRAME);
    const sent = lazy ? t.frames[0].rows : [t.frames[0]]; assert.equal(sent.at(-1).row.text, 'message-999'); assert.equal(sent.at(-1).at, 1000); assert.equal(t.internal.pending.size, 0);
    assert.deepEqual(sent.map((item: any) => item.row.entryId), rows.map(item => item.row.kind === 'message' && item.row.entryId));
  }
});
test('history pagination starts before the actual initial suffix and can recover every older message without gaps or duplicates', () => {
  const branch = Array.from({ length: 100 }, (_, index) => entry(index));
  for (const lazy of [true, false]) {
    const rows = initialHistory(branch, lazy); const reader = new HistoryReader(); reader.seed(branch, rows[0].row.id); const collected = [...rows]; let cursor: string | null = null;
    for (let count = 0; count < 10; count++) { const page: HistoryPage = reader.page(branch, cursor)!; collected.unshift(...page.rows); if (!page.hasMore) break; assert.notEqual(page.cursor, cursor); cursor = page.cursor; }
    assert.equal(collected.length, 100); assert.equal(new Set(collected.map(item => item.row.id)).size, 100); assert.deepEqual(collected.map(item => item.row.kind === 'message' && item.row.text), branch.map(item => item.message.content));
  }
});
test('initial snapshots do not serialize older messages, omitted results or unrelated tool arguments', () => {
  let oldReads = 0; let unusedArguments = 0;
  const old = entry(0); Object.defineProperty(old.message, 'content', { get: () => { oldReads++; throw Error('Old body must not be visited'); } });
  const unrelated = { id: 'unrelated', type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', id: 'unrelated-call', name: 'bash', get arguments() { unusedArguments++; throw Error('Unselected arguments must not be serialized'); } }] } };
  const branch = [old, unrelated, ...Array.from({ length: 50 }, (_, index) => entry(index + 1))]; assert.equal(initialHistory(branch, true).length, 6); assert.equal(oldReads, 0); assert.equal(unusedArguments, 0);
  const calls = [{ id: 'calls', type: 'message', message: { role: 'assistant', content: [...unrelated.message.content, { type: 'toolCall', id: 'selected-call', name: 'bash', arguments: { command: 'selected-command', thinking: 'HIDDEN_REASONING' } }] } }, { id: 'result', type: 'message', message: { role: 'toolResult', timestamp: 2000, toolCallId: 'selected-call', toolName: 'bash', content: 'selected-output' } }];
  const rows = historyRows(calls, 1); assert.equal(unusedArguments, 0); assert.match(rows[0].row.kind === 'tool' ? rows[0].row.input : '', /selected-command/); assert.doesNotMatch(JSON.stringify(rows), /HIDDEN_REASONING|unrelated-call|selected-call/);
});
test('large recent messages fit the first frame without placing the latest response behind an older payload', () => {
  const branch = Array.from({ length: 20 }, (_, index) => entry(index, `${index}:` + '"😀'.repeat(20_000)));
  for (const lazy of [true, false]) {
    const rows = initialHistory(branch, lazy); assert.equal(rows.length, 1); assert.equal(rows[0].row.truncated, true); assert.match(rows[0].row.kind === 'message' ? rows[0].row.text : '', /^19:/);
    const t = transport(lazy); new LiveCapture((row, options) => t.client.content(row, options), undefined, lazy).seed(rows); t.internal.flushContent(); assert.equal(t.frames.length, 1); assert.ok(agentFrame.safeParse(t.frames[0]).success); assert.ok(Buffer.byteLength(JSON.stringify(t.frames[0])) <= MAX_CONTENT_FRAME);
  }
});
test('recent tool snapshots do not summarize away older tool results before the pagination boundary', () => {
  const branch = Array.from({ length: 100 }, (_, index) => ({ id: `result-${index}`, type: 'message', message: { role: 'toolResult', timestamp: index, toolName: 'bash', content: `output-${index}` } })); const rows = initialHistory(branch, true);
  assert.equal(rows.length, 6); assert.equal(rows[0].row.kind === 'tool' && rows[0].row.output, 'output-94'); assert.ok(rows.every(item => item.row.kind === 'tool' && item.row.omitted === undefined));
  const reader = new HistoryReader(); reader.seed(branch, rows[0].row.id); const page = reader.page(branch, null)!; const last = page.rows.at(-1)?.row; assert.equal(last?.kind === 'tool' && last.output, 'output-93'); assert.equal(page.hasMore, true);
});
test('live updates overtake queued history while each era retains chronological order and gap-free sequence', () => {
  for (const lazy of [true, false]) {
    const t = transport(lazy); const history = initialHistory(Array.from({ length: 10 }, (_, index) => entry(index)), true); new LiveCapture((row, options) => t.client.content(row, options)).seed(history);
    const live: ContentRow = { id: randomUUID(), kind: 'message', role: 'assistant', text: 'current response', state: 'streaming', truncated: false }; t.client.content(live); t.internal.flushContent();
    const first = lazy ? t.frames[0].rows[0] : t.frames[0]; assert.equal(first.row.id, live.id);
    while (t.internal.pending.size) t.internal.flushContent(); const store = new LiveContentStore(); const generation = store.begin('session', 'live');
    for (const frame of t.frames) { const items = lazy ? frame.rows : [frame]; items.forEach((item: any, index: number) => store.apply('session', generation, frame.seq + index, 0, item.row, { history: item.history, at: item.at })); }
    assert.equal(store.view('session')!.gaps, 0); assert.deepEqual(store.view('session')!.rows.map(item => item.row.id), [...history.map(item => item.row.id), live.id]);
  }
});
test('registration flushes the recent snapshot synchronously instead of waiting for the content timer', () => {
  const { privateKey } = generateKeyPairSync('ed25519'); const frames: any[] = []; let client: AgentClient;
  class Socket extends EventEmitter { readyState = 1; bufferedAmount = 0; send(payload: string, callback?: (error?: Error) => void) { const frame = JSON.parse(payload); if (frame.type === 'content_batch') assert.equal((client as any).contentTimer, undefined); frames.push(frame); callback?.(); } ping() {} terminate() { this.readyState = 3; this.emit('close'); } }
  const socket = new Socket(); client = new AgentClient({ config: { url: 'http://localhost', machine: randomUUID(), privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }, runtime: randomUUID(), socket: () => socket as any, content: true, summary: () => ({ localId: 'conversation', cwd: '/work', state: 'idle', pending: false }), execute: () => 'invoked', status: () => {}, capture: (connected, lazy) => { if (connected) new LiveCapture((row, options) => client.content(row, options), undefined, lazy).seed(initialHistory([entry(0)], lazy)); } });
  try { client.start(); socket.emit('message', Buffer.from(JSON.stringify({ v: 1, type: 'challenge', nonce: 'a'.repeat(64) })), false); socket.emit('message', Buffer.from(JSON.stringify({ v: 1, type: 'registered', heartbeatMs: 10000, toolDetails: true, capture: { generation: randomUUID() } })), false); assert.equal(frames.filter(frame => frame.type === 'content_batch').length, 1); }
  finally { client.stop(); }
});
