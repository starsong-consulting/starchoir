import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clawMessage, readClawMessage, boundedClawReply } from '../packages/protocol/src/claw.ts';
import { callClaw } from '../packages/pi-extension/src/claw.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { ClawBridge, type ClawRequest } from '../packages/openclaw-extension/src/bridge.ts';
import plugin from '../packages/openclaw-extension/src/index.ts';
import { normalizeCompatibilityConfig } from '../packages/openclaw-extension/src/doctor-contract-api.ts';
import { clawConversationConfig, requireClawConversation } from '../packages/openclaw-extension/src/scope.ts';
import { harness, until, sleep } from '../packages/test-fixtures/fakes.ts';
import type { Command } from '../packages/protocol/src/index.ts';

test('Claw request intent and UTF-8 reply bounds preserve content and quiet reply defaults', () => {
  assert.deepEqual(readClawMessage(clawMessage('Question', true)), { text: 'Question', expectReply: true });
  assert.deepEqual(readClawMessage(clawMessage('FYI', false)), { text: 'FYI', expectReply: false });
  assert.equal(readClawMessage('A reply', true).expectReply, false); assert.equal(readClawMessage('A request').expectReply, true);
  assert.throws(() => clawMessage('😀'.repeat(2100), true)); assert.throws(() => clawMessage(' ', true));
  const reply = boundedClawReply('😀'.repeat(3000)); assert.ok(Buffer.byteLength(reply) <= 8192); assert.equal(reply.includes('\ufffd'), false); assert.match(reply, /reply shortened/);
});

test('Claw declares a consistent minimum OpenClaw version without an upper bound', () => {
  const manifest = JSON.parse(readFileSync(new URL('../packages/openclaw-extension/package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.openclaw.compat.pluginApi, '>=2026.10.9');
  assert.equal(manifest.peerDependencies.openclaw, manifest.openclaw.compat.pluginApi);
});

test('Claw doctor inspection preserves existing configuration', () => {
  const cfg = { channels: { 'starchoir': { enabled: true } }, plugins: { entries: { 'starchoir': { enabled: true } } } };
  assert.deepEqual(normalizeCompatibilityConfig({ cfg }), { config: cfg, changes: [] });
});

test('Claw routes cannot reuse personal main-session scope and leave authored config unchanged', () => {
  const original = { session: { dmScope: 'main', reset: { mode: 'idle' } }, other: true }; const cfg = clawConversationConfig(original);
  assert.equal(cfg.session.dmScope, 'per-channel-peer'); assert.equal(original.session.dmScope, 'main'); assert.equal(cfg.session.reset, original.session.reset);
  assert.throws(() => requireClawConversation('agent:main:main')); assert.doesNotThrow(() => requireClawConversation('agent:main:starchoir:direct:sender'));
});

test('invalid persisted Claw identity is never reset or overwritten', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-claw-identity-')); const path = join(dir, 'identity.json'); const text = '{"localId":"invalid"}'; writeFileSync(path, text, { mode: 0o600 });
  try {
    assert.throws(() => new ClawBridge({ config: { url: 'http://127.0.0.1:1234', machine: randomUUID(), privateKey: 'unused' }, stateDir: dir, workspace: '/private/claw', version: '2026.10.5', dispatch: async () => {} }));
    assert.equal(readFileSync(path, 'utf8'), text); assert.equal(existsSync(join(dir, 'ledger.sqlite')), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Claw bridge exchanges authenticated asynchronous requests/replies with stable identity, dedupe and no acknowledgment loops', async () => {
  const h = await harness(); const configs = await Promise.all(['Pi', 'Claw'].map(name => h.enroll(name))); const dir = mkdtempSync(join(tmpdir(), 'pi-claw-test-'));
  const received: Command[] = []; const requests: ClawRequest[] = []; let connected = false;
  const source = new AgentClient({ config: configs[0], runtime: randomUUID(), peers: true, messageChannels: true, summary: () => ({ localId: 'pi-conversation', cwd: '/private/pi', name: 'Pi', state: 'idle', pending: false }), execute: command => { received.push(command); return 'invoked'; }, status: value => { connected = value.startsWith('connected'); } });
  const bridge = new ClawBridge({ config: configs[1], stateDir: dir, workspace: '/private/claw', version: '2026.10.5', dispatch: async request => { requests.push(request); request.deliver('Useful Claw answer'); } });
  try {
    source.start(); bridge.start(); await until(() => connected && h.app.inventory().sessions.length === 2); await h.login();
    for (const config of configs) assert.equal((await h.request('/api/peer-machines', { machine: config.machine, enabled: true })).status, 200);
    const target = { machine: configs[1].machine, localId: bridge.localId }; const id = randomUUID();
    const result = await callClaw(target, { text: 'A bounded question', id }, (operation, signal) => source.peer(operation, signal)); assert.equal(result.kind, 'message');
    await until(() => received.length === 1); assert.equal(requests.length, 1); assert.equal(requests[0].text, 'A bounded question'); assert.equal(requests[0].conversation, `${configs[0].machine}/pi-conversation`); assert.equal(received[0].control.kind, 'follow_up'); assert.equal(received[0].peer?.sender.machine, configs[1].machine); assert.ok(received[0].peer?.replyTo);
    await callClaw(target, { text: 'A bounded question', id }, operation => source.peer(operation)); await sleep(100); assert.equal(requests.length, 1);
    await callClaw(target, { action: 'notify', text: 'An informational update' }, operation => source.peer(operation)); await until(() => requests.length === 2); await sleep(100); assert.equal(received.length, 1); assert.equal(requests[1].expectReply, false);
    const response = await source.peer({ method: 'reply', id: randomUUID(), replyTo: received[0].peer!.id, mode: 'follow_up', text: 'The requested result', requestedAt: Date.now() }); assert.equal(response.kind, 'message'); await until(() => requests.length === 3); await sleep(100); assert.equal(received.length, 1); assert.equal(requests[2].expectReply, false);
    const info = h.app.inventory().sessions.find(row => row.machine === configs[1].machine)!; assert.equal(info.advancedControls, false); assert.equal(info.files, false); assert.equal(info.migration, false);
    assert.equal((await callClaw({ ...target, localId: randomUUID() }, { text: 'Wrong identity' }, operation => source.peer(operation))).kind, 'error'); assert.equal(requests.length, 3);
    await h.request('/api/peer-machines', { machine: configs[1].machine, enabled: false }); assert.equal((await callClaw(target, { text: 'Must be denied' }, operation => source.peer(operation))).kind, 'error');
    const localId = bridge.localId; bridge.stop(); const replacement = new ClawBridge({ config: configs[1], stateDir: dir, workspace: '/private/claw', version: '2026.10.5', dispatch: async () => {} }); assert.equal(replacement.localId, localId); assert.notEqual(replacement.runtime, bridge.runtime); replacement.stop();
  } finally { source.stop(); bridge.stop(); await h.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('OpenClaw registration exposes bounded tools and channel metadata without starting sockets', async () => {
  const tools: any[] = []; const channels: any[] = []; const dir = mkdtempSync(join(tmpdir(), 'pi-claw-plugin-'));
  try {
    plugin.register({ pluginConfig: { stateDir: dir }, config: {}, runtime: { version: '2026.10.5' }, registerTool: tool => tools.push(tool), registerChannel: channel => channels.push(channel), logger: { warn: () => {} } });
    assert.deepEqual(tools.map(tool => tool.name), ['remote_history', 'remote_read_file', 'remote_sessions', 'remote_message', 'remote_reply', 'open_session', 'resume_session', 'dispatcher_result', 'notify_user', 'mark_file_changed', 'search_sessions', 'end_session', 'remote_message_status', 'thread_create', 'thread_family', 'thread_message', 'thread_report', 'thread_answer', 'switch_session', 'archive_session', 'thread_move', 'thread_rename', 'agent_mail']); assert.equal(channels.length, 1); assert.equal(channels[0].plugin.id, 'starchoir'); assert.equal(channels[0].plugin.config.isConfigured(), false);
    const manifest = JSON.parse(readFileSync(new URL('../packages/openclaw-extension/openclaw.plugin.json', import.meta.url), 'utf8')); assert.deepEqual(manifest.channelConfigs['starchoir'].schema, channels[0].plugin.configSchema.schema);
    const result = await tools.find(tool => tool.name === 'remote_sessions').execute('test', {}); assert.deepEqual(result.details, { kind: 'error', error: 'unavailable' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
