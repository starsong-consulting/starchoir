import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { peerTools } from '../packages/pi-extension/src/peers.ts';
import { nativeMessaging } from '../packages/harness-host/messaging.ts';
import { acpMcp } from '../packages/harness-host/acp-mcp.ts';
import { claudeToolkit } from '../packages/harness-host/claude-toolkit.ts';
import { codex } from '../packages/harness-host/codex.ts';
import { starchoirCapabilities } from '../packages/protocol/src/tool-catalog.ts';
import { THREAD_CREATION_GUIDANCE } from '../packages/protocol/src/threads.ts';
import { STARCHOIR_USAGE_GUIDANCE } from '../packages/pi-extension/src/starchoir-usage.ts';
import { wakeupTools } from '../packages/pi-extension/src/wakeups.ts';
import { harness, temp, until } from '../packages/test-fixtures/fakes.ts';

const require = createRequire(import.meta.url);
type McpClient = ((call: { name: string; args: unknown }) => Promise<string>) & { names: string[] };
const mcpClient: (descriptor: object) => Promise<McpClient> = require('./fixtures/native-mcp.cjs');

// Each projection sees one catalog: Pi/OpenClaw tools, Codex dynamicTools, the
// Antigravity MCP bridge and Claude Code's MCP config. The coordinator stays the
// authority for peer access, so a machine without opt-in is denied through every one.
test('one Starchoir tool definition drives Pi, Codex, Antigravity and Claude projections and keeps peer denial', async () => {
  const h = await harness(); const configs = await Promise.all(['source', 'target', 'private'].map(label => h.enroll(label))); const connected = new Set<string>();
  const clients = configs.map((config, index) => new AgentClient({ config, runtime: randomUUID(), peers: true, summary: () => ({ localId: 'local-' + index, cwd: '/workspace/' + index, name: 'Session ' + index, state: 'idle', pending: false }), execute: () => 'invoked', status: status => { if (status.startsWith('connected')) connected.add(config.machine); } }));
  const cwd = temp(), binary = join(cwd, 'codex');
  writeFileSync(binary, `#!/bin/sh\nexec '${process.execPath}' '${resolve('tests/fixtures/codex-app-server.cjs')}' "$@"\n`, { mode: 0o700 });
  const closers: (() => void)[] = [];
  try {
    clients.forEach(client => client.start()); await until(() => connected.size === 3);
    const projections = (client: AgentClient) => {
      const pi: any[] = []; peerTools({ registerTool: (tool: unknown) => pi.push(tool) } as never, (op, signal) => client.peer(op, signal));
      const native = nativeMessaging({ active: () => true, peer: op => client.peer(op) });
      return { pi, native };
    };
    const source = projections(clients[0]);
    const definitions = starchoirCapabilities({ peer: async () => ({ kind: 'error', error: 'unavailable' }), peerReads: true });
    const byName = new Map(definitions.map(def => [def.name, def]));

    // Pi registers exactly the catalog definitions.
    assert.deepEqual(source.pi.map(tool => tool.name), definitions.map(def => def.name));
    for (const tool of source.pi) assert.deepEqual([tool.description, tool.parameters], [byName.get(tool.name)!.description, byName.get(tool.name)!.inputSchema]);
    // Native harnesses get the same definitions for the tools they host.
    assert.deepEqual(source.native.specs.map(spec => spec.name), ['remote_sessions', 'remote_message', 'remote_reply', 'open_session', 'resume_session', 'dispatcher_result', 'notify_user', 'mark_file_changed', 'search_sessions', 'end_session', 'remote_message_status', 'thread_create', 'thread_family', 'thread_message', 'thread_report', 'thread_answer', 'switch_session', 'archive_session', 'thread_move', 'thread_rename']);
    for (const spec of source.native.specs) assert.deepEqual([spec.description, spec.inputSchema], [byName.get(spec.name)!.description, byName.get(spec.name)!.inputSchema]);

    const mcp = await acpMcp(source.native); closers.push(mcp.close);
    const agy = await mcpClient(mcp.descriptor);
    const claudeArgs = await claudeToolkit(source.native, () => true); closers.push(claudeArgs.close);
    assert.ok(byName.get('thread_create')!.description.includes(THREAD_CREATION_GUIDANCE));
    assert.ok(STARCHOIR_USAGE_GUIDANCE.includes(THREAD_CREATION_GUIDANCE));
    assert.ok(claudeArgs.args[claudeArgs.args.indexOf('--append-system-prompt') + 1].includes(THREAD_CREATION_GUIDANCE));
    const config = JSON.parse(readFileSync(claudeArgs.args[claudeArgs.args.indexOf('--mcp-config') + 1], 'utf8'));
    const [[name, server]] = Object.entries(config.mcpServers) as [string, any][];
    const claude = await mcpClient({ name, ...server });
    assert.deepEqual(agy.names, source.native.specs.map(spec => spec.name)); assert.deepEqual(claude.names, agy.names);

    let settled = 0;
    const thread = await codex(binary, cwd, { messaging: source.native, telemetry() {}, text() {}, tool() {}, settled() { settled++; }, lost() {}, approve: async () => false }); closers.push(thread.close);
    const dynamicTools = JSON.parse(readFileSync(join(cwd, 'dynamic-tools'), 'utf8').trim());
    assert.deepEqual(dynamicTools, source.native.specs.map(spec => ({ type: 'function', ...spec })));
    const viaCodex = async (tool: string, args: object) => {
      const before = settled; await thread.prompt(`tool:${JSON.stringify({ name: tool, args })}`); await until(() => settled > before);
      return JSON.parse(readFileSync(join(cwd, 'tool-results'), 'utf8').trim().split('\n').at(-1)!);
    };
    const viaPi = async (tool: string, args: object) => { const result = await source.pi.find(t => t.name === tool).execute('call', args); return { value: result.details, isError: result.isError }; };
    const everywhere = async (tool: string, args: object) => [
      (await viaPi(tool, args)).value, await source.native.call(tool, args),
      JSON.parse(await agy({ name: tool, args })), JSON.parse(await claude({ name: tool, args })), await viaCodex(tool, args),
    ];

    // Before administrator opt-in the coordinator denies the source machine in every projection.
    for (const value of await everywhere('remote_sessions', {})) assert.deepEqual(value, { kind: 'error', error: 'denied' });
    assert.equal((await viaPi('remote_sessions', {})).isError, true);
    // Invalid input fails in the shared toolkit validation, not per harness.
    for (const value of (await everywhere('remote_message_status', { id: 'not-a-uuid' })).slice(1)) assert.deepEqual(value, { kind: 'error', error: 'invalid' });

    await h.login();
    for (const config of configs.slice(0, 2)) assert.equal((await h.request('/api/peer-machines', { machine: config.machine, enabled: true })).status, 200);
    for (const value of await everywhere('remote_sessions', {})) {
      assert.equal(value.kind, 'sessions'); assert.deepEqual(value.entries.map((entry: { machine: string }) => entry.machine), [configs[1].machine]);
    }
    // The machine without opt-in stays denied through the same definitions.
    const outsider = projections(clients[2]);
    assert.deepEqual(await outsider.native.call('remote_sessions', {}), { kind: 'error', error: 'denied' });
    assert.deepEqual((await outsider.pi.find(t => t.name === 'remote_sessions').execute('call', {})).details, { kind: 'error', error: 'denied' });
    const target = (await source.native.call('remote_sessions', {}) as { entries: { session: string; runtime: string; localId: string }[] }).entries[0];
    const sent = await outsider.native.call('remote_message', { session: target.session, runtime: target.runtime, localId: target.localId, text: 'not allowed' }, randomUUID()) as { kind: string; error?: string; id?: string };
    assert.equal(sent.kind, 'error'); assert.ok(sent.id);
  } finally { for (const close of closers) close(); clients.forEach(client => client.stop()); await h.close(); rmSync(cwd, { recursive: true, force: true }); }
});

test('native harnesses get the wake-up tools from the shared definitions', async () => {
  const row = { id: randomUUID(), dueAt: Date.now() + 3_600_000, status: 'pending', end: false, note: 'check the build' };
  const requests: object[] = [];
  const client = { wakeups: async (request: object) => { requests.push(request); return { wakeup: row, active: [row] }; } };
  const native = nativeMessaging({ active: () => true, wakeups: () => client as never, archive: () => ({ entries: [] }) });
  const pi: any[] = []; wakeupTools({ registerTool: (tool: unknown) => pi.push(tool) } as never, () => client as never);
  for (const name of ['schedule_wakeup', 'wakeups']) assert.deepEqual(native.specs.find(spec => spec.name === name)?.inputSchema, pi.find(tool => tool.name === name).parameters);
  const scheduled = await native.call('schedule_wakeup', { delay: '1h', note: 'check the build', end: false }) as { id: string; text: string };
  assert.equal(scheduled.id, row.id); assert.match(scheduled.text, /stays running/);
  assert.equal((requests[0] as { note: string }).note, 'check the build');
  assert.deepEqual(await native.call('schedule_wakeup', { delay: 'soon' }), { error: 'invalid', text: 'Could not read "soon" as a duration. Use forms like 3d, 36h, 90m or 1d12h.' });
  const viaPi = await pi.find(tool => tool.name === 'schedule_wakeup').execute('call', { delay: '1h' });
  assert.match(viaPi.content[0].text, /^Wake-up .* scheduled/); assert.equal(viaPi.details.id, row.id);
});
