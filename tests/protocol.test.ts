import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { agentFrame, serverFrame, command, browserControl, sessionKey, MAX_FRAME, MAX_MEDIA_FRAME } from '../packages/protocol/src/index.ts';
import { authorize, administrator } from '../apps/coordinator/src/auth.ts';
const fixtures = JSON.parse(readFileSync(new URL('../packages/test-fixtures/protocol-v1.json', import.meta.url), 'utf8'));
test('protocol-v1 fixtures, strict keys, version and size bounds', () => {
  assert.ok(serverFrame.parse(fixtures.challenge)); assert.ok(command.parse(fixtures.command));
  assert.ok(agentFrame.parse(fixtures.heartbeat)); assert.ok(agentFrame.parse(fixtures.result)); assert.ok(agentFrame.parse(fixtures.media));
  for (const bad of [{ ...fixtures.media, mime: 'text/html' }, { ...fixtures.media, data: 'not base64!' }, { ...fixtures.media, data: 'A'.repeat(MAX_MEDIA_FRAME + 1) }, { ...fixtures.media, rowId: 'short' }]) assert.equal(agentFrame.safeParse(bad).success, false);
  for (const bad of [{ ...fixtures.command, v: 2 }, { ...fixtures.command, surprise: true }, { ...fixtures.command, seq: -1 }, { ...fixtures.command, control: { kind: 'shell', text: 'x' } }]) assert.equal(serverFrame.safeParse(bad).success, false);
  assert.ok(serverFrame.parse({ ...fixtures.command, control: { kind: 'prompt', text: 'x'.repeat(MAX_FRAME) } }));
  assert.equal(browserControl.safeParse({ id: fixtures.command.id }).success, false);
  assert.notEqual(sessionKey('a', 'r', 'same'), sessionKey('b', 'r', 'same'));
});
test('Pi versions are informational and accept unlisted releases within label bounds', () => {
  const hello = { v: 1, type: 'hello', machine: fixtures.command.id, runtime: fixtures.command.id,
    signature: 'fixture', summary: { localId: 'session', cwd: '/fixture', state: 'idle', pending: false } };
  for (const piVersion of ['0.85.1', '0.87.1', '0.99.0', '0.99.1', '0.99.2', '0.85.0', '0.86.0', '0.87.2', '0.99.3', '1.0.0', '1.1.0-dev.1']) assert.equal(agentFrame.safeParse({ ...hello, piVersion }).success, true);
  for (const piVersion of [undefined, null, 99, '', 'a'.repeat(257), '0.99.3\n']) assert.equal(agentFrame.safeParse({ ...hello, piVersion }).success, false);
});
test('explicit principal permissions and ownership', () => {
  assert.equal(authorize(administrator, 'admin'), true);
  assert.equal(authorize({ id: 'local-admin', permissions: ['view'] }, 'control'), false);
  assert.equal(authorize(administrator, 'control', 'other'), false);
  assert.equal(authorize(undefined, 'view'), false);
});

test('tool metadata is optional for legacy events, bounded, strict and restricted to matching tool phases', () => {
  const tool = { id: 'a'.repeat(64), name: 'functions.bash', phase: 'started' };
  const start = { v: 1, type: 'event', event: 'tool_started', tool };
  assert.ok(agentFrame.parse(start));
  assert.ok(agentFrame.parse({ v: 1, type: 'event', event: 'tool_started' }));
  assert.ok(agentFrame.parse({ ...start, event: 'tool_ended', tool: { ...tool, phase: 'ended', outcome: 'error', durationMs: 420 } }));
  for (const bad of [
    { ...start, event: 'run_started' }, { ...start, event: 'tool_ended' },
    { ...start, tool: { ...tool, args: { secret: 'forbidden' } } },
    { ...start, tool: { ...tool, id: 'raw-pi-call-id' } },
    { ...start, tool: { ...tool, name: 'a'.repeat(65) } },
    { ...start, tool: { ...tool, name: 'bad\nname' } },
    ...[-1, 1.5, 86_400_001].map(durationMs => ({ ...start, event: 'tool_ended', tool: { ...tool, phase: 'ended', outcome: 'success', durationMs } })),
    { ...start, event: 'tool_ended', tool: { ...tool, phase: 'ended' } },
  ]) assert.equal(agentFrame.safeParse(bad).success, false);
});

test('live content accepts normalized text/tool snapshots only, not raw messages or arbitrary phase data', () => {
  const frame = { v: 1, type: 'content', generation: fixtures.command.id, seq: 1, dropped: 0, row: { id: fixtures.command.id, kind: 'message', role: 'assistant', text: 'Visible text', state: 'streaming', truncated: false } };
  assert.ok(agentFrame.parse(frame));
  assert.ok(agentFrame.parse({ ...frame, row: { id: 'a'.repeat(64), kind: 'tool', name: 'bash', input: '{"command":"echo fixture"}', output: 'fixture', details: '', state: 'success', durationMs: 40, truncated: false } }));
  for (const bad of [
    { ...frame, seq: 0 }, { ...frame, generation: 'bad' }, { ...frame, dropped: -1 },
    ...['thinking', 'system', 'toolResult'].map(role => ({ ...frame, row: { ...frame.row, role } })),
    { ...frame, row: { ...frame.row, thinking: 'forbidden' } },
    { ...frame, row: { ...frame.row, text: 'a'.repeat(24577) } },
    { ...frame, row: { ...frame.row, state: 'invoked' } },
    { ...frame, row: { ...frame.row, message: { content: [] } } },
  ]) assert.equal(agentFrame.safeParse(bad).success, false);
});

test('a native history tree pages past 2000 entries', async () => {
  const { treePage, treeRequestFrame } = await import('../packages/protocol/src/tree.ts');
  const node = { id: 'n4999', parent: 'n4998', depth: 4999, type: 'user', at: '', label: '', excerpt: 'latest', forkable: true };
  assert.equal(treePage.safeParse({ leaf: 'n4999', revision: 'a'.repeat(64), offset: 4960, total: 5000, truncated: false, nodes: [node] }).success, true);
  assert.equal(treeRequestFrame.safeParse({ v: 1, type: 'tree_request', id: '6f1c2f7e-2a5b-4c1d-9e3f-0a1b2c3d4e5f', offset: 4960 }).success, true);
});
