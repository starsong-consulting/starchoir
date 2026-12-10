import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/coordinator/src/store.ts';
import { ToolActivityTracker } from '../packages/pi-extension/src/tool-activity.ts';
import { historyRows, LiveCapture, boundContentRow, jsonPreview, mediaContent } from '../packages/pi-extension/src/live-content.ts';
import { tasksFromDetails, historyTasks } from '../packages/pi-extension/src/todos.ts';
import { ActivityLog } from '../apps/coordinator/src/activity.ts';
import { rmSync } from 'node:fs';
import { temp } from '../packages/test-fixtures/fakes.ts';
import { LiveContentStore } from '../apps/coordinator/src/live-content.ts';
import { MAX_CONTENT_FRAME, MAX_GLOBAL_CONTENT, MAX_SESSION_CONTENT, contentRow, type ContentRow } from '../packages/protocol/src/index.ts';

const tool = (id: string, name = 'bash') => ({ toolCallId: id, toolName: name });
test('Todo snapshots use only current branch tasks and bound shared fields', () => {
  const source = [{ id: 1, subject: 'First', status: 'completed', description: 'private details' }, { id: 2, subject: 'Second', status: 'in_progress', activeForm: 'working', metadata: { secret: true } }, { id: 3, subject: 'Removed', status: 'deleted' }];
  const branch = [{ type: 'message', message: { role: 'toolResult', toolName: 'todo', details: { tasks: source } } }];
  assert.deepEqual(historyTasks(branch), [{ id: 1, subject: 'First', status: 'completed' }, { id: 2, subject: 'Second', status: 'in_progress', activeForm: 'working' }]);
  assert.deepEqual(tasksFromDetails({ tasks: [] }), []);
  assert.equal(historyTasks([{ ...branch[0], message: { ...branch[0].message, details: { tasks: [] } } }])?.length, 0);
  assert.equal(historyTasks([{ type: 'message', message: { role: 'toolResult', toolName: 'bash', details: { tasks: source } } }]), undefined);
  const many = Array.from({ length: 80 }, (_, i) => ({ id: i + 1, subject: `Task ${i}`, status: i % 2 ? 'pending' : 'completed' }));
  assert.equal(tasksFromDetails({ tasks: many })?.length, 60);
  assert.equal(tasksFromDetails({ tasks: many })?.filter(task => task.status === 'pending').length, 40);
});
test('ToolActivityTracker pairs parallel calls, suppresses duplicates, discards runtime identity, and bounds missing-start durations', () => {
  let now = 0; const tracker = new ToolActivityTracker(() => now);
  const a = tracker.start(tool('private-call-a'))!; now = 10;
  const b = tracker.start(tool('private-call-b', 'read'))!;
  assert.equal(tracker.start(tool('private-call-a')), undefined);
  assert.equal(JSON.stringify(a).includes('private-call'), false);
  now = 50; const endB = tracker.end({ ...tool('private-call-b', 'read'), isError: true })!;
  assert.equal(endB.id, b.id); assert.equal(endB.phase === 'ended' && endB.durationMs, 40);
  now = 100; const endA = tracker.end({ ...tool('private-call-a'), isError: false })!;
  assert.equal(endA.id, a.id); assert.equal(endA.phase === 'ended' && endA.outcome, 'success');
  assert.equal(tracker.end({ ...tool('private-call-a'), isError: true }), undefined);
  assert.equal(tracker.start(tool('private-call-a')), undefined);
  const orphan = tracker.end({ ...tool('missing'), isError: false })!;
  assert.equal(orphan.phase === 'ended' && orphan.durationMs, undefined);
  assert.notEqual(new ToolActivityTracker().start(tool('private-call-a'))!.id, a.id);
  const invalid = tracker.start(tool('bad-name', '/not/a/tool\n'))!; assert.equal(invalid.name, 'tool');
  for (let i = 0; i < 110; i++) tracker.start(tool('eviction-' + i));
  const evicted = tracker.end({ ...tool('private-call-b'), isError: true })!;
  assert.equal(evicted.id, b.id); assert.equal(evicted.phase === 'ended' && evicted.durationMs, undefined);
  tracker.start(tool('long-running')); now += 100_000_000;
  const capped = tracker.end({ ...tool('long-running'), isError: false })!;
  assert.equal(capped.phase === 'ended' && capped.durationMs, 86_400_000);
});

test('ActivityLog updates one row by ID despite parallel completion order, reports missing ends and bounds eviction', () => {
  const log = new ActivityLog();
  const a = { id: 'a'.repeat(64), name: 'bash', phase: 'started' as const };
  const b = { id: 'b'.repeat(64), name: 'read', phase: 'started' as const };
  log.add('tool_started', a, 1); log.add('tool_started', b, 2);
  const group = log.rows[0].toolGroup;
  log.add('tool_ended', { ...b, phase: 'ended', outcome: 'error', durationMs: 20 }, 3);
  log.add('tool_started', b, 4); log.add('tool_ended', { ...b, phase: 'ended', outcome: 'success' }, 5);
  assert.equal(log.rows.length, 2); assert.equal(log.rows[1].tool?.phase, 'ended');
  assert.equal(log.rows[1].tool?.phase === 'ended' && log.rows[1].tool.outcome, 'error');
  assert.equal(log.rows[1].toolGroup, group);
  log.add('run_settled'); assert.equal(log.rows[0].incomplete, true);
  log.add('tool_ended', { ...a, phase: 'ended', outcome: 'success' });
  assert.equal(log.rows[0].incomplete, false); assert.equal(log.rows[0].at, 1);
  log.add('tool_started'); assert.equal(log.rows.at(-1)?.tool, undefined);
  for (let i = 0; i < 110; i++) log.add('run_started');
  assert.equal(log.rows.length, 100);
  log.add('tool_ended', { ...a, phase: 'ended', outcome: 'success' });
  assert.equal(log.rows.at(-1)?.startObserved, false);
});

test('empty provider failures are visible live and in history, including errors before stream start', () => {
  const rows: ContentRow[] = []; const capture = new LiveCapture(row => rows.push(row));
  const message = { role: 'assistant', provider: 'openai-codex', model: 'test-model', timestamp: 123, stopReason: 'error', content: [], errorMessage: 'Codex error: The usage limit has been reached; SECRET-RAW-DIAGNOSTIC' };
  capture.message(message, 'end'); capture.message(message, 'end'); assert.equal(rows.length, 1); assert.ok(contentRow.safeParse(rows[0]).success); assert.match(rows[0].kind === 'message' ? rows[0].text : '', /Usage limit reached/); assert.equal(rows[0].kind === 'message' && rows[0].failure?.kind, 'usage_limit');
  const history = historyRows([{ id: 'entry-1', type: 'message', message }]); assert.equal(history.length, 1); assert.equal(history[0].row.kind === 'message' && history[0].row.failure?.kind, 'usage_limit'); assert.doesNotMatch(JSON.stringify([rows, history]), /SECRET/);
  const partial = { ...message, timestamp: 124, content: [{ type: 'text', text: 'Partial answer' }] }; capture.message(partial, 'start'); capture.message(partial, 'end'); assert.match((rows.at(-1) as any).text, /^Usage limit reached\.\n\nCodex error: The usage limit has been reached\n\nPartial response:\nPartial answer$/); assert.doesNotMatch((rows.at(-1) as any).text, /SECRET/); assert.equal((rows.at(-1) as any).failure.kind, 'usage_limit');
});

test('LiveCapture snapshots do not duplicate text, omit prior history/thinking/nested messages and capture useful tool data', () => {
  const rows: ContentRow[] = []; const capture = new LiveCapture(row => rows.push(row));
  const assistant = { role: 'assistant', timestamp: 1, content: [{ type: 'text', text: 'Hello' }, { type: 'thinking', thinking: 'THINKING_SECRET', signature: 'SIGNATURE_SECRET' }] };
  capture.message(assistant, 'update'); capture.message(assistant, 'end'); assert.equal(rows.length, 0);
  capture.message(assistant, 'start'); capture.message(assistant, 'start');
  capture.message({ ...assistant, content: [{ type: 'text', text: 'Hello world' }] }, 'update');
  capture.message({ ...assistant, content: [{ type: 'text', text: 'Hello world' }] }, 'end');
  capture.message(assistant, 'update');
  assert.equal(new Set(rows.map(row => row.id)).size, 1);
  const textRow = rows.at(-1);
  assert.equal(textRow?.kind, 'message'); assert.equal(textRow?.kind === 'message' && textRow.text, 'Hello world');
  assert.equal(rows.at(-1)?.state, 'complete');
  const user = { role: 'user', timestamp: 2, content: 'Please inspect the fixture' };
  capture.message(user, 'start'); capture.message(user, 'end');
  capture.message({ ...user, content: 'A second same-timestamp message' }, 'start');
  assert.equal(new Set(rows.map(row => row.id)).size, 3);
  const start = { id: 'a'.repeat(64), name: 'bash', phase: 'started' as const };
  capture.toolStart(start, { command: 'echo useful-fixture', nested: { messages: [assistant], thinking: 'THINKING_SECRET' } });
  capture.toolUpdate(start.id, { content: [{ type: 'text', text: 'one' }] });
  capture.toolUpdate(start.id, { content: [{ type: 'text', text: 'one\ntwo' }, { type: 'thinking', text: 'THINKING_SECRET' }], details: { exitCode: 0, provider_metadata: { secret: 'PROVIDER_SECRET' }, nested: { role: 'assistant', content: 'NESTED_MESSAGE_SECRET' } } }, { ...start, phase: 'ended', outcome: 'success', durationMs: 25 });
  const last = rows.at(-1)!;
  assert.equal(last.kind, 'tool'); if (last.kind !== 'tool') return;
  assert.match(last.input, /echo useful-fixture/); assert.equal(last.output, 'one\ntwo'); assert.match(last.details, /exitCode/);
  assert.equal(last.state, 'success'); assert.equal(last.durationMs, 25);
  const serialized = JSON.stringify(rows);
  for (const forbidden of ['THINKING_SECRET', 'SIGNATURE_SECRET', 'PROVIDER_SECRET', 'NESTED_MESSAGE_SECRET']) assert.equal(serialized.includes(forbidden), false);
  assert.equal(jsonPreview({ content: [assistant] }).text.includes('THINKING_SECRET'), false);
  const reconnectRows: ContentRow[] = []; const reconnect = new LiveCapture(row => reconnectRows.push(row));
  reconnect.message(assistant, 'end'); reconnect.toolUpdate(start.id, { content: 'old-output' }); assert.equal(reconnectRows.length, 0);
  const rowsBeforeEmptyAssistant = rows.length;
  capture.message({ role: 'assistant', timestamp: 3, content: [] }, 'start');
  // A tool-only assistant turn publishes no message row at all; the existing rows are untouched.
  assert.equal(rows.length, rowsBeforeEmptyAssistant);
  capture.toolStart({ id: 'f'.repeat(64), name: 'bash', phase: 'started' }, { command: 'sleep 1' }); capture.settle();
  assert.equal(rows.at(-1)?.state, 'incomplete');
});

test('UTF8 previews count escaped JSON plus envelope, visibly truncate, and never split codepoints', () => {
  for (const text of ['💠'.repeat(24000), '\u0000'.repeat(24000), '€'.repeat(24000)]) {
    const row = boundContentRow({ id: randomUUID(), kind: 'message', role: 'assistant', text, state: 'complete', truncated: false });
    const frame = { v: 1, type: 'content', generation: randomUUID(), seq: Number.MAX_SAFE_INTEGER, dropped: 1_000_000, row };
    assert.ok(Buffer.byteLength(JSON.stringify(frame), 'utf8') <= MAX_CONTENT_FRAME);
    assert.equal(row.truncated, true); assert.equal(row.kind === 'message' && row.text.includes('\ufffd'), false);
  }
});

test('LiveContentStore handles generation/duplicates/gaps, stable tool groups, disconnect clearing and session/global eviction', () => {
  const store = new LiveContentStore(); const generation = store.begin('session', 'live');
  const a: ContentRow = { id: 'a'.repeat(64), kind: 'tool', name: 'bash', input: '{}', output: '', details: '', state: 'running', truncated: false };
  store.apply('session', generation, 1, 0, a); const group = store.view('session')!.rows[0].group;
  store.apply('session', generation, 2, 0, { ...a, id: 'b'.repeat(64) });
  store.apply('session', generation, 3, 0, { ...a, id: 'b'.repeat(64), state: 'error' });
  store.apply('session', generation, 3, 0, { ...a, state: 'success' });
  assert.equal(store.view('session')!.rows.length, 2); assert.equal(store.view('session')!.rows[0].row.state, 'running');
  store.apply('session', generation, 5, 2, { ...a, id: 'c'.repeat(64), state: 'success' });
  assert.equal(store.view('session')!.gaps, 3); assert.equal(store.view('session')!.rows[0].row.state, 'incomplete');
  assert.equal(store.view('session')!.rows[2].group, group);
  assert.throws(() => store.apply('session', randomUUID(), 6, 0, a));
  for (let i = 6; i < 120; i++) store.apply('session', generation, i, 0, { ...a, id: i.toString(16).padStart(64, '0') });
  assert.equal(store.view('session')!.rows.length, 117); assert.equal(store.compactView('session')!.rows.length, 1); assert.equal(store.view('session')!.evicted, 0);
  assert.equal(store.view('session')!.rows[0].group, group);
  // Disconnecting drops the in-memory capture; without a lineage nothing falls back from disk.
  store.disconnect('session'); assert.equal(store.view('session'), undefined); assert.equal(store.retainedBytes, 0);
  const next = store.begin('session', 'live'); assert.notEqual(next, generation);
  assert.throws(() => store.apply('session', generation, 120, 0, a));
  const large: ContentRow = { id: randomUUID(), kind: 'message', role: 'user', text: 'x'.repeat(22000), state: 'complete', truncated: false };
  for (let session = 0; session < 10; session++) {
    const id = String(session); const gen = store.begin(id, 'live');
    for (let seq = 1; seq <= 60; seq++) store.apply(id, gen, seq, 0, { ...large, id: randomUUID() });
    assert.ok(Buffer.byteLength(JSON.stringify(store.view(id)!.rows)) < MAX_SESSION_CONTENT);
  }
  assert.ok(store.retainedBytes <= MAX_GLOBAL_CONTENT); assert.ok(store.view('0')!.evicted > 0);
  store.prune(new Set()); assert.equal(store.retainedBytes, 0); assert.equal(store.view('0'), undefined);
  const off = store.begin('off', 'disabled'); assert.throws(() => store.apply('off', off, 1, 0, large));
});

test('Evicted rows stay evicted: tombstones prevent resurrection and no ordering entry is orphaned', () => {
  const store = new LiveContentStore(); const generation = store.begin('session', 'live');
  const running: ContentRow = { id: 'a'.repeat(64), kind: 'tool', name: 'bash', input: '{}', output: '', details: '', state: 'running', truncated: false };
  store.apply('session', generation, 1, 0, running);
  const group = store.view('session')!.rows[0].group;
  for (let sequence = 2; sequence <= 530; sequence++) store.apply('session', generation, sequence, 0, { ...running, id: sequence.toString(16).padStart(64, '0'), state: 'running' });
  assert.ok(store.view('session')!.evicted > 0);
  assert.equal(store.view('session')!.rows.some(entry => entry.row.id === running.id), false);
  // A late update for the evicted row must not reappear as a new row. (Consecutive tool calls share
  // one group by design, so the grouping itself is expected to survive.)
  const beforeLateUpdate = store.view('session')!.rows.length;
  store.apply('session', generation, 531, 0, { ...running, state: 'success' });
  assert.equal(store.view('session')!.rows.some(entry => entry.row.id === running.id), false);
  assert.equal(store.view('session')!.rows.length, beforeLateUpdate);
  assert.equal(store.view('session')!.rows[0].group, group);
  // Removing an unknown id must not strand an ordering entry that the global loop would spin on.
  store.disconnect('session'); assert.equal(store.retainedBytes, 0);
  const rebuilt = store.begin('session', 'live');
  store.apply('session', rebuilt, 1, 0, { ...running, id: 'b'.repeat(64) });
  assert.equal(store.view('session')!.rows.length, 1);
});

test('jsonPreview keeps a literal "message" argument but still excludes conversation and media payloads', () => {
  const literal = jsonPreview({ message: 'notify the user' });
  assert.match(literal.text, /notify the user/);
  assert.equal(jsonPreview({ role: 'assistant', content: 'NESTED' }).text.includes('NESTED'), false);
  assert.equal(jsonPreview({ messages: [{ role: 'user', content: 'NESTED_ARRAY' }] }).text.includes('NESTED_ARRAY'), false);
  assert.match(jsonPreview({ type: 'image', source: { data: 'AAAA' } }).text, /excluded image or media/);
  assert.match(jsonPreview({ blob: 'A'.repeat(5000) }).text, /excluded binary data/);
  assert.match(jsonPreview({ thinking: 'SECRET', command: 'ls' }).text, /ls/);
  assert.equal(jsonPreview({ thinking: 'SECRET', command: 'ls' }).text.includes('SECRET'), false);
});

test('mediaContent accepts only allowlisted, well-formed image blocks within the frame budget', () => {
  const png = { type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' };
  assert.deepEqual(mediaContent([{ type: 'text', text: 'captioned' }, png]), [{ mime: 'image/png', data: 'aGVsbG8=' }]);
  assert.deepEqual(mediaContent([png, { ...png, mimeType: 'image/gif' }], 2).map(image => image.mime), ['image/png', 'image/gif']);
  assert.equal(mediaContent([png], 1).length, 1);
  // Rejected: unlisted mime, non-base64 payload, oversized payload, missing fields, non-arrays.
  assert.deepEqual(mediaContent([{ ...png, mimeType: 'text/html' }]), []);
  assert.deepEqual(mediaContent([{ ...png, mimeType: 'image/svg+xml' }]), []);
  assert.deepEqual(mediaContent([{ ...png, data: 'aGVs<bG8+' }]), []);
  assert.deepEqual(mediaContent([{ ...png, data: 'A'.repeat(262_145) }]), []);
  assert.deepEqual(mediaContent([{ type: 'image', mimeType: 'image/png' }]), []);
  assert.deepEqual(mediaContent('image'), []);
  assert.deepEqual(mediaContent([{ type: 'toolResult', role: 'assistant' }]), []);
});

test('LiveCapture announces a preview once and keeps it off the text channels', () => {
  const rows: ContentRow[] = []; const images: { rowId: string; mime: string; data: string }[] = [];
  const capture = new LiveCapture(row => rows.push(row), (rowId, mime, data) => images.push({ rowId, mime, data }));
  const start = { id: 'e'.repeat(64), name: 'bash', phase: 'started' as const };
  const image = { type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' };
  capture.toolStart(start, { command: 'screenshot' });
  capture.toolUpdate(start.id, { content: [{ type: 'text', text: 'captured' }, image] }, { ...start, phase: 'ended', outcome: 'success', durationMs: 5 });
  assert.equal(images.length, 1); assert.equal(images[0].mime, 'image/png');
  const row = rows.at(-1)!; assert.equal(row.kind === 'tool' && row.media, 1);
  assert.equal(row.kind === 'tool' && row.output, 'captured');
  // The base64 payload never leaks into the textual preview fields.
  assert.equal(JSON.stringify(rows).includes('aGVsbG8='), false);
  // A second update for the same call does not resend the preview.
  capture.toolUpdate(start.id, { content: [{ type: 'text', text: 'captured' }, image] }, { ...start, phase: 'ended', outcome: 'success', durationMs: 5 });
  assert.equal(images.length, 1);
});

test('historyRows reconstructs a bounded session tail without thinking, images or raw ids', () => {
  const branch = [
    { type: 'message', id: 'entry-1', message: { role: 'user', timestamp: 1000, content: 'first request' } },
    { type: 'message', id: 'entry-2', message: { role: 'assistant', timestamp: 2000, content: [{ type: 'text', text: 'looking into it' }, { type: 'thinking', thinking: 'THINKING_SECRET', signature: 'SIGNATURE_SECRET' }] } },
    { type: 'message', id: 'entry-3', message: { role: 'assistant', timestamp: 2100, content: [{ type: 'toolCall', id: 'raw-call-id', name: 'bash', arguments: { command: 'echo useful' } }, { type: 'image', source: { data: 'AAAA' } }] } },
    { type: 'message', id: 'entry-4', message: { role: 'toolResult', timestamp: 2200, toolCallId: 'raw-call-id', toolName: 'bash', content: [{ type: 'text', text: 'useful-output' }, { type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' }], details: { provider_metadata: 'PROVIDER_SECRET' }, isError: false } },
    { type: 'compaction', id: 'entry-5' },
    { type: 'message', id: 'entry-6', message: { role: 'toolResult', timestamp: 2300, toolCallId: 'unknown-call', toolName: 'read', content: 'unpaired', isError: true } },
  ];
  const rows = historyRows(branch);
  assert.deepEqual(rows.map(entry => entry.row.kind), ['message', 'message', 'tool', 'tool']);
  for (const entry of rows) assert.ok(contentRow.safeParse(entry.row).success);
  assert.deepEqual(rows.map(entry => entry.at), [1000, 2000, 2200, 2300]);
  assert.equal(rows[0].row.kind === 'message' && rows[0].row.role, 'user');
  const tool = rows[2].row;
  assert.equal(tool.kind === 'tool' && tool.name, 'bash');
  assert.equal(tool.kind === 'tool' && tool.input.includes('echo useful'), true);
  assert.equal(tool.kind === 'tool' && tool.output, 'useful-output');
  assert.equal(tool.kind === 'tool' && tool.state, 'success');
  assert.equal(tool.id.length, 64);
  assert.equal(rows[3].row.kind === 'tool' && rows[3].row.state, 'error');
  const serialized = JSON.stringify(rows);
  for (const forbidden of ['THINKING_SECRET', 'SIGNATURE_SECRET', 'PROVIDER_SECRET', 'raw-call-id', 'aGVsbG8=']) assert.equal(serialized.includes(forbidden), false);
  assert.equal(new Set(rows.map(entry => entry.row.id)).size, rows.length);
  // Only the tail is kept, and non-message entries are ignored.
  const many = Array.from({ length: 40 }, (_, index) => ({ type: 'message', id: `bulk-${index}`, message: { role: 'user', timestamp: index, content: `message ${index}` } }));
  const tail = historyRows(many);
  assert.equal(tail.length, 30);
  const tailRow = tail.at(-1)!.row;
  assert.equal(tailRow.kind === 'message' && tailRow.text, 'message 39');
  assert.deepEqual(historyRows('nonsense'), []);
});

test('LiveCapture.seed publishes history once and keeps those ids out of the live stream', () => {
  const rows: { row: ContentRow; options?: { history?: boolean; at?: number } }[] = [];
  const capture = new LiveCapture((row, options) => rows.push({ row, options }));
  const tool: ContentRow = { id: 'a'.repeat(64), kind: 'tool', name: 'bash', input: '{}', output: 'done', details: '', state: 'success', truncated: false };
  const message: ContentRow = { id: randomUUID(), kind: 'message', role: 'assistant', text: 'earlier prose', state: 'complete', truncated: false };
  capture.seed([{ row: message, at: 1000 }, { row: tool, at: 2000 }]);
  assert.deepEqual(rows.map(entry => entry.options), [{ history: true, at: 1000 }, { history: true, at: 2000 }]);
  // A live update for a seeded row id updates it instead of duplicating it.
  capture.toolUpdate(tool.id, { content: [{ type: 'text', text: 'done' }] }, { id: tool.id, name: 'bash', phase: 'ended', outcome: 'success' });
  assert.equal(rows.length, 2);
  // Seeding the same entry twice is a no-op, and seeding is capped to the tail.
  capture.seed([{ row: message, at: 1000 }]);
  assert.equal(rows.length, 2);
});

test('offline inventory metadata is cached by lineage and refreshes after writes or pruning', () => {
  const dir = temp(); const db = new Store(dir); let loads = 0; const content = new LiveContentStore({ load: lineage => { loads++; return db.loadLineage(lineage); }, version: lineage => db.lineageVersion(lineage), save: (lineage, rows) => db.saveLineage(lineage, rows) });
  const lineage = 'machine/local'; const row = (text: string, at: number) => ({ at, row: { id: randomUUID(), kind: 'message', role: 'assistant', state: 'complete', text, truncated: false } });
  try {
    db.saveLineage(lineage, JSON.stringify([row('a', 1)]));
    assert.equal(content.meta('machine/runtime-a/local')?.rowCount, 1); assert.equal(content.meta('machine/runtime-b/local')?.rowCount, 1); assert.equal(loads, 1);
    const previousVersion = db.lineageVersion(lineage)!; db.saveLineage(lineage, JSON.stringify([row('b', 2), row('c', 3)])); assert.ok(db.lineageVersion(lineage)! > previousVersion); assert.equal(content.meta('machine/runtime-b/local')?.rowCount, 2); assert.equal(content.meta('machine/runtime-a/local')?.since, 2); assert.equal(loads, 2);
    db.db.prepare('DELETE FROM content_lineage WHERE lineage=?').run(lineage); assert.equal(content.meta('machine/runtime-a/local'), undefined); assert.equal(content.meta('machine/runtime-b/local'), undefined); assert.equal(loads, 2);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('persisted lineage tail survives disconnect, is capped, and answers for offline sessions', () => {
  const dir = temp(); const store = new Store(dir); const store2 = new Store(dir);
  const live = new LiveContentStore({ load: lineage => store.loadLineage(lineage), save: (lineage, rows) => store.saveLineage(lineage, rows) });
  const fallback = new LiveContentStore({ load: lineage => store2.loadLineage(lineage), save: (lineage, rows) => store2.saveLineage(lineage, rows) });
  try {
    const session = 'm/runtime-1/local-1';
    const generation = live.begin(session, 'live', 'm/local-1');
    const row = (id: string, text: string): ContentRow => ({ id, kind: 'message', role: 'user', text, state: 'complete', truncated: false });
    for (let index = 0; index < 35; index++) live.apply(session, generation, index + 1, 0, row(randomUUID(), `entry ${index}`));
    // Connected capture is capped by MAX_CONTENT_ROWS; the persisted tail by MAX_PERSISTED_ROWS.
    live.disconnect(session);
    // Another process/store instance sees the same tail for the now-offline session.
    const view = fallback.view(session)!;
    assert.equal(view.connected, false);
    assert.equal(view.rows.length, 30);
    assert.equal(view.rows[0].row.kind === 'message' && view.rows[0].row.text, 'entry 5');
    assert.equal(view.rows.at(-1)!.row.kind === 'message' && (view.rows.at(-1)!.row as { text: string }).text, 'entry 34');
    const meta = fallback.meta(session)!;
    assert.deepEqual({ ...meta, since: 0 }, { mode: 'live', connected: false, generation: 'persisted', since: 0, gaps: 0, evicted: 0, rowCount: 30 });
    assert.ok(Math.abs(meta.since - Date.now()) < 5000);
    // A session whose capture never shared anything has no lineage and no fallback view.
    assert.equal(fallback.view('m/runtime-1/local-never'), undefined);
    assert.equal(fallback.meta('m/runtime-1/local-2'), undefined);
    // Session ids that are not machine/runtime/local cannot resolve a lineage.
    assert.equal(fallback.view('odd-session'), undefined);
  } finally { store.close(); store2.close(); rmSync(dir, { recursive: true, force: true }); }
});
