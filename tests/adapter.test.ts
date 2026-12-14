import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { gitBranch, invokeControl } from '../packages/pi-extension/src/adapter.ts';
import remoteAgent from '../packages/pi-extension/src/index.ts';
import { writePrivate } from '../packages/protocol/src/local.ts';
import { harness, temp, until } from '../packages/test-fixtures/fakes.ts';
import { randomUUID } from 'node:crypto';

test('Pi adapter uses exact public APIs and honest invocation semantics', () => {
  let idle = true; let aborts = 0; const calls: unknown[][] = [];
  const changes: string[] = [];
  const model = { provider: 'fake', id: 'model' };
  const pi = { sendUserMessage: (...args: unknown[]) => calls.push(args), setSessionName: (name: string) => changes.push(`name:${name}`), setModel: async () => { changes.push('model'); return true; } };
  const ctx = { isIdle: () => idle, abort: () => { aborts++; }, hasPendingMessages: () => false, compact: () => changes.push('compact'), modelRegistry: { find: (provider: string, id: string) => provider === 'fake' && id === 'model' ? model : undefined, hasConfiguredAuth: () => true } } as unknown as Parameters<typeof invokeControl>[1];
  assert.equal(invokeControl(pi, ctx, { kind: 'prompt', text: 'hello' }), 'invoked');
  assert.deepEqual(calls[0], ['hello', { expandPromptTemplates: false }]);
  idle = false;
  assert.equal(invokeControl(pi, ctx, { kind: 'prompt', text: 'busy' }), 'rejected_busy'); assert.equal(calls.length, 1);
  invokeControl(pi, ctx, { kind: 'steer', text: '/extension-command' });
  invokeControl(pi, ctx, { kind: 'follow_up', text: 'later' });
  assert.deepEqual(calls[1], ['/extension-command', { deliverAs: 'steer', expandPromptTemplates: false }]);
  assert.deepEqual(calls[2], ['later', { deliverAs: 'followUp', expandPromptTemplates: false }]);
  idle = true; invokeControl(pi, ctx, { kind: 'follow_up', text: 'immediate when idle' });
  assert.equal(invokeControl(pi, ctx, { kind: 'abort' }), 'invoked'); assert.equal(aborts, 1);
  assert.equal(invokeControl(pi, ctx, { kind: 'model', provider: 'fake', modelId: 'unknown' }), 'rejected_model');
  assert.equal(invokeControl(pi, ctx, { kind: 'model', provider: 'fake', modelId: 'model' }), 'invoked');
  assert.equal(invokeControl(pi, ctx, { kind: 'rename', name: 'New session' }), 'invoked');
  assert.equal(invokeControl(pi, ctx, { kind: 'compact' }), 'invoked');
  assert.equal(invokeControl(pi, ctx, { kind: 'reload' }, () => changes.push('reload')), 'invoked');
  idle = false;
  assert.equal(invokeControl(pi, ctx, { kind: 'compact' }), 'rejected_busy');
  assert.equal(invokeControl(pi, ctx, { kind: 'reload' }, () => changes.push('reload')), 'rejected_busy');
  assert.deepEqual(changes, ['model', 'name:New session', 'compact', 'reload']);
});
test('model selection calls the public setter during work and with native messages queued', async () => {
  const selected: unknown[] = []; const model = { provider: 'fake', id: 'next' };
  const pi = { sendUserMessage: () => assert.fail('Model changes must not submit a prompt'), setModel: async (value: unknown) => { selected.push(value); return true; } };
  for (const [idle, pending] of [[false, false], [false, true], [true, true]]) {
    const ctx = { isIdle: () => idle, hasPendingMessages: () => pending, modelRegistry: { find: () => model, hasConfiguredAuth: () => true } } as unknown as Parameters<typeof invokeControl>[1];
    assert.equal(invokeControl(pi, ctx, { kind: 'model', provider: 'fake', modelId: 'next' }), 'invoked');
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(selected, [model, model, model]);
});

test('model selection restores the current thinking level after Pi applies the new model default', async () => {
  let level = 'high'; const calls: string[] = [];
  const pi = {
    sendUserMessage: () => {}, getThinkingLevel: () => level,
    setThinkingLevel: (next: string) => { level = next; calls.push(`thinking:${next}`); },
    setModel: async () => { calls.push('model'); level = 'low'; return true; },
  };
  const model = { provider: 'fake', id: 'next' };
  const ctx = { isIdle: () => true, hasPendingMessages: () => false, modelRegistry: { find: () => model, hasConfiguredAuth: () => true } } as unknown as Parameters<typeof invokeControl>[1];
  assert.equal(invokeControl(pi as Parameters<typeof invokeControl>[0], ctx, { kind: 'model', provider: 'fake', modelId: 'next' }), 'invoked');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(level, 'high');
  assert.deepEqual(calls, ['model', 'thinking:high']);
});

test('extension factory stays passive; original fake Pi TUI registers, controls, reloads, switches and forks', async () => {
  const h = await harness(1000); const dir = temp();
  const originalDir = process.env.STARCHOIR_AGENT_DIR; process.env.STARCHOIR_AGENT_DIR = dir;
  const handlers = new Map<string, (event: unknown, ctx: ExtensionContext) => unknown>();
  const commands = new Map<string, { handler: (args: string, ctx: ExtensionContext) => Promise<void> }>();
  const messages: unknown[][] = []; const statuses: string[] = []; let aborts = 0; let reloads = 0; let shutdowns = 0; let idle = true; let localId = 'original-local-id'; let thinking = 'medium';
  const eventHandlers = new Map<string, (data: unknown) => void>();
  const events = { on: (name: string, handler: (data: unknown) => void) => { eventHandlers.set(name, handler); return () => eventHandlers.delete(name); }, emit: (name: string, data: unknown) => eventHandlers.get(name)?.(data) };
  const ctx = { mode: 'tui', hasUI: true, cwd: '/full/private/workspace', model: { id: 'fake-model', provider: 'fake' }, modelRegistry: { getAvailable: () => [{ provider: 'fake', id: 'fake-model' }] }, sessionManager: { getSessionId: () => localId, getSessionFile: () => undefined }, isIdle: () => idle, hasPendingMessages: () => !idle, abort: () => { aborts++; }, shutdown: () => { shutdowns++; }, reload: async () => { reloads++; }, ui: { setStatus: (_key: string, text: string) => statuses.push(text), notify: () => {} } } as unknown as ExtensionContext;
  const pi = { events, on: (event: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => handlers.set(event, handler), registerCommand: (name: string, definition: never) => commands.set(name, definition), sendUserMessage: (...args: unknown[]) => messages.push(args), getSessionName: () => 'Original TUI', getThinkingLevel: () => thinking, setThinkingLevel: (level: string) => { thinking = level; } } as unknown as ExtensionAPI;
  const fire = async (event: string, value: unknown = {}) => { await handlers.get(event)!(value, { ...ctx }); };
  try {
    const config = await h.enroll(); writePrivate(join(dir, 'machine.json'), JSON.stringify({ url: config.url, machine: config.machine, privateKey: config.privateKey }));
    await h.login(); remoteAgent(pi); assert.equal(h.app.inventory().sessions.length, 0); assert.equal(statuses.length, 0);
    await fire('session_start', { reason: 'startup' }); await until(() => h.app.inventory().sessions.length === 1);
    const first = h.app.inventory().sessions[0]; assert.equal(first.summary.cwd, '/full/private/workspace');
    assert.equal(first.thinkingControls, true);
    assert.equal(first.summary.thinking, 'medium');
    await fire('ui_prompt_start', { kind: 'custom' });
    await until(() => h.app.inventory().sessions[0].summary.state === 'idle');
    const thinkingId = randomUUID();
    assert.equal((await h.request('/api/control', { id: thinkingId, session: first.id, requestedAt: Date.now(), control: { kind: 'thinking', level: 'high' } })).status, 202);
    await until(() => thinking === 'high' && h.app.inventory().sessions[0].summary.thinking === 'high');
    await until(() => h.app.inventory().commands.some(command => command.id === thinkingId && command.status === 'invoked'));
    thinking = 'low'; await fire('thinking_level_select');
    await until(() => h.app.inventory().sessions[0].summary.thinking === 'low');
    const request = { id: randomUUID(), questions: [{ question: 'Which?', header: 'Choice', multiSelect: false, options: [{ label: 'A', description: 'First' }, { label: 'B', description: 'Second' }] }] };
    let answer: unknown;
    events.on('rpiv:ask-user:remote-answer', value => { answer = value; });
    events.emit('rpiv:ask-user:remote-request', request);
    await until(() => h.app.inventory().sessions[0].question?.id === request.id);
    assert.equal((await h.request('/api/question-answer', { session: first.id, response: { id: request.id, cancelled: false, answers: [{ questionIndex: 0, selected: [0] }] } })).status, 202);
    await until(() => !!answer);
    assert.deepEqual(answer, { id: request.id, cancelled: false, answers: [{ questionIndex: 0, selected: [0] }] });
    events.emit('rpiv:ask-user:remote-cleared', { id: request.id });
    async function send(kind: string, session = h.app.inventory().sessions.find(s => s.status === 'online')!.id) {
      const id = randomUUID();
      const result = await h.request('/api/control', { id, session, requestedAt: Date.now(), control: ['abort', 'detach', 'end'].includes(kind) ? { kind } : { kind, text: kind === 'slash' ? '/reload' : 'test content' } });
      assert.equal(result.status, 202);
      await until(() => h.app.inventory().commands.some(c => c.id === id && c.status !== 'accepted'));
      return h.app.inventory().commands.find(c => c.id === id)!;
    }
    assert.equal((await send('prompt')).status, 'invoked'); assert.equal(messages.length, 1);
    idle = false; await fire('agent_start');
    await until(() => h.app.inventory().sessions[0].summary.state === 'working');
    assert.equal((await send('prompt')).status, 'rejected_busy');
    assert.equal((await send('end')).status, 'rejected_busy'); assert.equal(shutdowns, 0);
    assert.equal((await send('slash')).status, 'rejected_busy');
    assert.equal((await send('steer')).status, 'invoked'); assert.equal((await send('follow_up')).status, 'invoked');
    assert.equal((await send('abort')).status, 'invoked'); assert.equal(aborts, 1);
    await fire('tool_execution_start', { toolCallId: 'private-call-id', toolName: 'bash', args: { command: 'echo DO_NOT_TRANSMIT', nested: { role: 'assistant', content: 'DO_NOT_TRANSMIT' } } });
    await fire('tool_execution_update', { toolCallId: 'private-call-id', toolName: 'bash', partialResult: { content: [{ type: 'text', text: 'DO_NOT_TRANSMIT' }], details: { thinking: 'DO_NOT_TRANSMIT' } } });
    await fire('tool_execution_end', { toolCallId: 'private-call-id', toolName: 'bash', result: { content: [{ type: 'text', text: 'DO_NOT_TRANSMIT' }], details: { provider_metadata: 'DO_NOT_TRANSMIT' } }, isError: false });
    await fire('ui_prompt_start', { title: 'DO_NOT_TRANSMIT' });
    await until(() => h.app.inventory().sessions[0].summary.state === 'waiting_for_user');
    idle = true; await fire('agent_settled');
    await until(() => h.app.inventory().sessions[0].summary.state === 'idle');
    await fire('ui_prompt_end');
    assert.equal(JSON.stringify(h.app.inventory()).includes('DO_NOT_TRANSMIT'), false);
    // The live-content path must carry the tool facts without the payload markers either.
    await until(() => (h.app.liveContent.view(h.app.inventory().sessions[0].id)?.rows ?? []).some(entry => entry.row.kind === 'tool'));
    const contentRows = h.app.liveContent.view(h.app.inventory().sessions[0].id)?.rows ?? [];
    assert.ok(contentRows.some(entry => entry.row.kind === 'tool' && entry.row.name === 'bash'));
    assert.equal(JSON.stringify(contentRows).includes('private-call-id'), false);
    const reloadId = randomUUID();
    assert.equal((await h.request('/api/control', { id: reloadId, session: first.id, requestedAt: Date.now(), control: { kind: 'reload' } })).status, 202);
    await until(() => h.app.inventory().commands.some(c => c.id === reloadId && c.status === 'invoked'));
    idle = false; await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(messages.some(call => call[0] === '/starchoir-apply-reload'), false);
    await commands.get('starchoir-apply-reload')!.handler('', ctx); assert.equal(reloads, 0);
    idle = true; await fire('agent_settled');
    await until(() => messages.some(call => call[0] === '/starchoir-apply-reload' && (call[1] as { expandPromptTemplates?: boolean }).expandPromptTemplates === true));
    await commands.get('starchoir-apply-reload')!.handler('', ctx);
    assert.equal(reloads, 1);
    await commands.get('starchoir-apply-reload')!.handler('', ctx);
    assert.equal(reloads, 1);
    for (const reason of ['reload', 'resume', 'fork']) {
      await fire('session_shutdown', { reason });
      await until(() => h.app.inventory().sessions.every(s => s.status === 'offline'));
      if (reason !== 'reload') localId = randomUUID();
      await fire('session_start', { reason });
      await until(() => h.app.inventory().sessions.some(s => s.status === 'online'));
      const active = h.app.inventory().sessions.find(s => s.status === 'online')!;
      assert.notEqual(active.runtime, first.runtime); assert.equal(active.localId, localId);
      assert.equal((await h.request('/api/control', { id: randomUUID(), session: first.id, requestedAt: Date.now(), control: { kind: 'abort' } })).status, 409);
      assert.equal((await send('prompt', active.id)).status, 'invoked');
    }
    await commands.get('starchoir')!.handler('disconnect', ctx); await until(() => h.app.inventory().sessions.every(s => s.status === 'offline'));
    await commands.get('starchoir')!.handler('connect', ctx); await until(() => h.app.inventory().sessions.some(s => s.status === 'online'));
    const active = h.app.inventory().sessions.find(s => s.status === 'online')!;
    const sessionCount = h.app.inventory().sessions.length;
    const connectedCount = statuses.filter(s => s.includes('connected ·')).length;
    await commands.get('starchoir')!.handler('reconnect', ctx);
    await until(() => statuses.filter(s => s.includes('connected ·')).length > connectedCount);
    assert.equal(h.app.inventory().sessions.length, sessionCount);
    const reconnected = h.app.inventory().sessions.find(s => s.status === 'online')!;
    assert.equal(reconnected.id, active.id);
    assert.equal(reconnected.runtime, active.runtime);
    assert.equal((await send('prompt', active.id)).status, 'invoked');
    assert.equal((await send('end', active.id)).status, 'invoked'); idle = false;
    await new Promise(resolve => setTimeout(resolve, 300)); assert.equal(shutdowns, 0);
    idle = true; await fire('agent_settled'); assert.equal((await send('end', active.id)).status, 'invoked'); await until(() => shutdowns === 1);
    // The fake TUI never emits shutdown: model a tool that ignores cancellation.
    idle = false; await fire('agent_start');
    const forceId = randomUUID(); const beforeAbort = aborts;
    const originalExit = process.exit; let exited = false;
    try {
      process.exit = (() => { exited = true; }) as typeof process.exit;
      assert.equal((await h.request('/api/control', { id: forceId, session: active.id, requestedAt: Date.now(), control: { kind: 'end', force: true } })).status, 202);
      await until(() => shutdowns === 2 && aborts > beforeAbort);
      assert.equal(exited, false);
      await until(() => h.app.inventory().commands.some(c => c.id === forceId && c.status === 'invoked'));
      await new Promise(resolve => setTimeout(resolve, 3100));
      assert.equal(exited, true);
    } finally { process.exit = originalExit; }
  } finally { await fire('session_shutdown'); if (originalDir === undefined) delete process.env.STARCHOIR_AGENT_DIR; else process.env.STARCHOIR_AGENT_DIR = originalDir; await h.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('explicit disconnect and connect preserve runtime identity and ledger records', async () => {
  const h = await harness(100); const dir = temp();
  const originalDir = process.env.STARCHOIR_AGENT_DIR; process.env.STARCHOIR_AGENT_DIR = dir;
  const handlers = new Map<string, (event: unknown, ctx: ExtensionContext) => unknown>();
  let commandHandler: (args: string, ctx: ExtensionContext) => Promise<void>;
  const statuses: string[] = []; let calls = 0; let idle = true;
  const ctx = { mode: 'tui', hasUI: true, cwd: '/work/project', sessionManager: { getSessionId: () => 'local-session', getSessionFile: () => undefined }, isIdle: () => idle, hasPendingMessages: () => false,
    ui: { setStatus: (_key: string, text: string) => statuses.push(text) } } as unknown as ExtensionContext;
  const pi = { events: { on: () => () => {}, emit: () => {} }, on: (event: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => handlers.set(event, handler),
    registerCommand: (_name: string, definition: { handler: typeof commandHandler }) => { commandHandler = definition.handler; },
    sendUserMessage: () => { calls++; }, getSessionName: () => undefined } as unknown as ExtensionAPI;
  try {
    const config = await h.enroll(); writePrivate(join(dir, 'machine.json'), JSON.stringify({ url: config.url, machine: config.machine, privateKey: config.privateKey }));
    remoteAgent(pi); await handlers.get('session_start')!({}, ctx); await h.login();
    await until(() => h.app.inventory().sessions.some(s => s.status === 'online'));
    const session = h.app.inventory().sessions[0];
    const request = { id: randomUUID(), session: session.id, requestedAt: Date.now(), control: { kind: 'prompt', text: 'first invocation' } };
    assert.equal((await h.request('/api/control', request)).status, 202);
    await until(() => h.app.inventory().commands.some(c => c.id === request.id && c.status === 'invoked'));
    const { DatabaseSync } = await import('node:sqlite');
    const snapshot = () => {
      const db = new DatabaseSync(join(dir, 'ledger.sqlite'), { readOnly: true });
      try { return { ledger: db.prepare('SELECT * FROM ledger').all(), runtimes: db.prepare('SELECT * FROM runtimes').all() }; }
      finally { db.close(); }
    };
    const before = snapshot(); assert.equal(before.ledger.length, 1);
    idle = false; await handlers.get('agent_start')!({}, ctx);
    await commandHandler!('disconnect', ctx);
    await until(() => statuses.some(status => status.includes('disconnected')) && h.app.inventory().sessions[0].status === 'offline');
    await commandHandler!('connect', ctx);
    await until(() => h.app.inventory().sessions[0].status === 'online');
    assert.equal(h.app.inventory().sessions.length, 1);
    assert.equal(h.app.inventory().sessions[0].runtime, session.runtime);
    assert.deepEqual(snapshot(), before);
    assert.equal((await h.request('/api/control', request)).status, 200); assert.equal(calls, 1);
    const next = { ...request, id: randomUUID(), requestedAt: Date.now(), control: { kind: 'steer', text: 'next invocation while working' } };
    assert.equal((await h.request('/api/control', next)).status, 202);
    await until(() => calls === 2 && h.app.inventory().commands.some(c => c.id === next.id && c.status === 'invoked'));
    assert.equal(snapshot().ledger.length, 2);
    assert.equal((h.app.store.db.prepare('SELECT seq FROM commands WHERE id=?').get(next.id) as { seq: number }).seq, 2);
  } finally {
    await handlers.get('session_shutdown')?.({}, ctx);
    if (originalDir === undefined) delete process.env.STARCHOIR_AGENT_DIR; else process.env.STARCHOIR_AGENT_DIR = originalDir;
    await h.close(); rmSync(dir, { recursive: true, force: true });
  }
});

test('Pi redirect cancels the reported turn, then submits the correction once Pi settles', async () => {
  const h = await harness(100); const dir = temp();
  const originalDir = process.env.STARCHOIR_AGENT_DIR; process.env.STARCHOIR_AGENT_DIR = dir;
  const handlers = new Map<string, (event: unknown, ctx: ExtensionContext) => unknown>();
  const messages: unknown[][] = []; let idle = true; let aborts = 0;
  const ctx = { mode: 'tui', hasUI: true, cwd: '/work/project', sessionManager: { getSessionId: () => 'redirect-session', getSessionFile: () => undefined }, isIdle: () => idle, hasPendingMessages: () => false, abort: () => { aborts++; },
    ui: { setStatus: () => {}, notify: () => {} } } as unknown as ExtensionContext;
  const pi = { events: { on: () => () => {}, emit: () => {} }, on: (event: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => handlers.set(event, handler),
    registerCommand: () => {}, sendUserMessage: (...args: unknown[]) => messages.push(args), getSessionName: () => undefined } as unknown as ExtensionAPI;
  const fire = async (event: string) => { await handlers.get(event)!({}, ctx); };
  const redirect = async (expectedTurnId: string) => {
    const id = randomUUID(); const session = h.app.inventory().sessions[0].id;
    const response = await h.request('/api/control', { id, session, requestedAt: Date.now(), control: { kind: 'redirect', expectedTurnId, text: 'use the other approach' } });
    return { id, result: await response.json() as { status: string } };
  };
  const status = (id: string) => h.app.inventory().commands.find(c => c.id === id)?.status;
  try {
    const config = await h.enroll(); writePrivate(join(dir, 'machine.json'), JSON.stringify({ url: config.url, machine: config.machine, privateKey: config.privateKey }));
    remoteAgent(pi); await fire('session_start'); await h.login();
    await until(() => h.app.inventory().sessions.some(s => s.status === 'online'));
    assert.equal(h.app.inventory().sessions[0].turnRedirect, true);
    assert.equal(h.app.inventory().sessions[0].summary.activeTurnId, undefined);
    idle = false; await fire('agent_start');
    await until(() => !!h.app.inventory().sessions[0].summary.activeTurnId);
    const turn = h.app.inventory().sessions[0].summary.activeTurnId!;
    // The coordinator refuses a redirect aimed at a turn other than the reported one.
    const stale = await redirect('stale-turn');
    assert.equal(stale.result.status, 'rejected_scope'); assert.equal(aborts, 0);
    const { id } = await redirect(turn);
    await until(() => aborts === 1);
    await until(() => h.app.inventory().sessions[0].summary.activeTurnId === undefined);
    assert.equal(messages.length, 0);
    idle = true; await fire('agent_settled');
    await until(() => status(id) === 'invoked');
    assert.deepEqual(messages, [['use the other approach', { expandPromptTemplates: false }]]);
    // A new turn gets a new id; the redirected turn's id is refused once it no longer runs.
    idle = false; await fire('agent_start');
    await until(() => !!h.app.inventory().sessions[0].summary.activeTurnId && h.app.inventory().sessions[0].summary.activeTurnId !== turn);
    idle = true; await fire('agent_settled');
    await until(() => h.app.inventory().sessions[0].summary.state === 'idle');
    assert.equal((await redirect(turn)).result.status, 'rejected_scope');
    assert.equal(aborts, 1); assert.equal(messages.length, 1);
  } finally {
    await handlers.get('session_shutdown')?.({}, ctx);
    if (originalDir === undefined) delete process.env.STARCHOIR_AGENT_DIR; else process.env.STARCHOIR_AGENT_DIR = originalDir;
    await h.close(); rmSync(dir, { recursive: true, force: true });
  }
});

test('agent retries a 1008 denial without changing runtime identity', async () => {
  const { createServer } = await import('node:http'); const { WebSocketServer } = await import('ws'); const { generateKeyPairSync } = await import('node:crypto'); const { AgentClient } = await import('../packages/pi-extension/src/client.ts');
  const server = createServer(); const wss = new WebSocketServer({ server }); const keys = generateKeyPairSync('ed25519'); const runtime = randomUUID(); const hellos: string[] = []; const statuses: string[] = [];
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  wss.on('connection', ws => { ws.send(JSON.stringify({ v: 1, type: 'challenge', nonce: 'a'.repeat(64) })); ws.on('message', data => { const frame = JSON.parse(data.toString()); if (frame.type !== 'hello') return; hellos.push(frame.runtime); ws.send(JSON.stringify({ v: 1, type: 'registered', heartbeatMs: 1000 })); if (hellos.length === 1) setTimeout(() => ws.close(1008, 'test denial'), 20); }); });
  const client = new AgentClient({ config: { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, machine: randomUUID(), privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() }, runtime, summary: () => ({ localId: 'local', cwd: '/work', state: 'idle', pending: false }), execute: () => 'invoked', status: value => statuses.push(value) });
  try { client.start(); await until(() => hellos.length >= 2 && statuses.filter(value => value.startsWith('connected')).length >= 2, 6000); assert.deepEqual(hellos, [runtime, runtime]); assert.ok(statuses.some(value => value.includes('coordinator rejected'))); }
  finally { client.stop(); for (const ws of wss.clients) ws.terminate(); await new Promise<void>(resolve => wss.close(() => resolve())); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('git branch comes from .git/HEAD, follows worktree redirects, and stays silent otherwise', () => {
  const dir = mkdtempSync(join(tmpdir(), 'git-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    writeFileSync(join(dir, '.git', 'HEAD'), 'ref: refs/heads/feature/deep-name\n');
    assert.equal(gitBranch(dir), 'feature/deep-name');
    // Worktrees: .git is a file redirecting to the real gitdir.
    const gitdir = join(dir, 'wt.git'); mkdirSync(gitdir, { recursive: true });
    writeFileSync(join(gitdir, 'HEAD'), 'ref: refs/heads/wt-branch\n');
    mkdirSync(join(dir, 'wt'), { recursive: true });
    writeFileSync(join(dir, 'wt', '.git'), `gitdir: ${gitdir}\n`);
    assert.equal(gitBranch(join(dir, 'wt')), 'wt-branch');
    // Detached HEAD and missing repositories report no branch.
    writeFileSync(join(dir, '.git', 'HEAD'), '0123456789abcdef0123456789abcdef01234567\n');
    assert.equal(gitBranch(dir), undefined);
    assert.equal(gitBranch(join(dir, 'nope')), undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
