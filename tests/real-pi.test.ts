process.env.STARCHOIR_AGENT_LIMITS = 'off';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import { build } from 'esbuild';
import { bundleToolkit } from '../scripts/bundle-toolkit.mjs';
import { JSDOM } from 'jsdom';
import { visibleWindow } from './dom-safety.ts';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { harness, temp, until } from '../packages/test-fixtures/fakes.ts';
import { writePrivate } from '../packages/protocol/src/local.ts';

const exec = promisify(execFile);
const executable = process.env.STARCHOIR_TEST_PI ?? resolve('node_modules/.bin/pi');
test('real Pi delivers browser-queued steers after compaction, reloads, and forks persisted sessions', { skip: !existsSync('/usr/bin/tmux') || !existsSync(executable), timeout: 60_000 }, async () => {
  const h = await harness();
  const dir = temp();
  symlinkSync(resolve('node_modules'), join(dir, 'node_modules'), 'dir');
  const extension = join(dir, 'extension.mjs');
  await build({ entryPoints: [resolve('packages/pi-extension/src/index.ts')], outfile: extension, bundle: true, platform: 'node', target: 'node24', format: 'esm', packages: 'external', plugins: [bundleToolkit] });
  const agentDir = join(dir, 'agent');
  mkdirSync(agentDir, { mode: 0o700 });
  writeFileSync(join(agentDir, 'settings.json'), JSON.stringify({ compaction: { enabled: false, reserveTokens: 512, keepRecentTokens: 1 } }), { mode: 0o600 });
  const config = await h.enroll();
  writePrivate(join(dir, 'machine.json'), JSON.stringify({ url: config.url, machine: config.machine, privateKey: config.privateKey }));
  const requests: { body: Record<string, unknown>; response: ServerResponse }[] = [];
  const provider = createServer((request, response) => { let body = ''; request.on('data', chunk => { body += chunk; }); request.on('end', () => { requests.push({ body: JSON.parse(body), response }); }); });
  await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
  const port = (provider.address() as { port: number }).port;
  function finish(response: ServerResponse) {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: 'Fixture answer' }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  }
  mkdirSync(join(dir, '.codex'));
  writeFileSync(join(dir, '.codex', 'models_cache.json'), JSON.stringify({ models: [{ slug: 'fixture-budget', context_window: 500000, max_context_window: 872000 }] }));
  const helper = join(dir, 'provider.ts'); const sessionFiles = join(dir, 'session-files.jsonl');
  writeFileSync(helper, `import { appendFileSync } from 'node:fs';
  export default function(pi) {
    pi.on('session_start', (event, ctx) => appendFileSync(${JSON.stringify(sessionFiles)}, JSON.stringify({ id: ctx.sessionManager.getSessionId(), file: ctx.sessionManager.getSessionFile(), reason: event.reason }) + '\\n')); 
    // No turns run on this model. Exercise Pi's actual model selection and context meter offline.
    pi.registerProvider('openai-codex', {
      baseUrl: 'https://chatgpt.com/backend-api', api: 'openai-codex-responses', apiKey: 'fixture-key',
      models: [{ id:'fixture-budget', name:'Budget fixture', reasoning:true, input:['text'],
        cost:{input:0,output:0,cacheRead:0,cacheWrite:0}, contextWindow:500000, maxTokens:128000 }]
    });
    pi.registerProvider('fixture', {
      baseUrl: 'http://127.0.0.1:${port}/v1', api: 'openai-completions', apiKey: 'fixture-key',
      models: ['one', 'two'].map(id => ({ id, name: id, reasoning: true, input: ['text'], compat: { supportsReasoningEffort: true },
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: id === 'one' ? 8192 : 16384, maxTokens: 1024 }))
    });
  }\n`, { mode: 0o600 });
  const socket = `starchoir-real-${randomUUID()}`;
  const launchId = randomUUID(); const launchedAt = Date.now();
  try {
    await exec('/usr/bin/tmux', ['-L', socket, '-f', '/dev/null', 'new-session', '-d', '-s', 'fixture', '-c', dir,
      '--', '/usr/bin/env', '-i', `PATH=${process.env.PATH}`, `HOME=${dir}`, 'TERM=xterm-256color',
      `PI_CODING_AGENT_DIR=${agentDir}`, `STARCHOIR_AGENT_DIR=${dir}`, 'STARCHOIR_CONTENT=on', `STARCHOIR_LAUNCH_ID=${launchId}`, 'STARCHOIR_LAUNCH_SESSION=',
      executable, '--offline', '--no-approve', '--no-context-files', '--no-extensions',
      '-e', helper, '-e', extension, '--model', 'fixture/one', '--name', 'Named fixture'], { timeout: 5000 });
    await until(() => h.app.inventory().sessions.some(session => session.status === 'online' && session.summary.createdAt !== undefined), 20_000);
    await h.login();
    const first = h.app.inventory().sessions.find(session => session.status === 'online')!;
    assert.equal(first.thinkingControls, true); assert.equal(first.thinkingWhileBusy, true); assert.equal(first.modelWhileBusy, true);
    assert.equal(first.summary.model, 'fixture/one'); assert.equal(first.summary.name, 'Named fixture');
    assert.equal(first.summary.launchId, launchId); assert.ok(first.summary.createdAt! >= launchedAt && first.summary.createdAt! <= Date.now());
    assert.ok(first.summary.thinking);
    async function control(value: unknown, session = first.id) {
      const id = randomUUID();
      assert.equal((await h.request('/api/control', { id, session, requestedAt: Date.now(), control: value })).status, 202);
      await until(() => h.app.inventory().commands.some(command => command.id === id && command.status === 'invoked'), 5000);
    }
    await control({ kind: 'thinking', level: 'high' });
    await until(() => h.app.inventory().sessions.find(session => session.id === first.id)?.summary.thinking === 'high');
    await control({ kind: 'thinking', level: 'low' });
    await until(() => h.app.inventory().sessions.find(session => session.id === first.id)?.summary.thinking === 'low');
    assert.deepEqual(h.app.inventory().sessions.find(s => s.id === first.id)?.summary.contextSettings, {kind: 'models', choices: [{model: 'fixture/two', capacity: 16384}]});
    const current = () => h.app.inventory().sessions.find(s => s.id === first.id)?.summary;
    await control({ kind: 'model', provider: 'openai-codex', modelId: 'fixture-budget' });
    await until(() => current()?.contextSettings?.kind === 'pi');
    const budget = { kind: 'context_budget', model: 'openai-codex/fixture-budget' };
    await control({ ...budget, tokens: 872000 });
    await until(() => current()?.context?.contextWindow === 872000);
    await control({ kind: 'model', provider: 'fixture', modelId: 'one' });
    await until(() => current()?.context?.contextWindow === 8192);
    await control({ kind: 'model', provider: 'openai-codex', modelId: 'fixture-budget' });
    await until(() => current()?.context?.contextWindow === 872000);
    await control({ ...budget, tokens: null });
    await until(() => current()?.context?.contextWindow === 500000);
    await control({ kind: 'model', provider: 'fixture', modelId: 'two' });
    await until(() => h.app.inventory().sessions.find(session => session.id === first.id)?.summary.model === 'fixture/two');
    assert.equal(requests.length, 0);
    assert.equal(h.app.inventory().sessions.find(s => s.id === first.id)?.summary.context?.contextWindow, 16384);
    await control({ kind: 'prompt', text: 'First request' });
    await until(() => requests.length === 1 && h.app.inventory().sessions.find(session => session.id === first.id)?.summary.state === 'working', 10_000);
    await control({ kind: 'follow_up', text: 'Next request' });
    await until(() => h.app.inventory().sessions.find(session => session.id === first.id)?.summary.pending === true);
    await control({ kind: 'thinking', level: 'high' });
    await until(() => h.app.inventory().sessions.find(session => session.id === first.id)?.summary.thinking === 'high');
    const reloadResponse = await h.request('/api/reloads', { id: randomUUID(), sessions: [first.id] });
    assert.equal(reloadResponse.status, 202);
    const reload = (await reloadResponse.json() as { jobs: { id: string; status: string }[] }).jobs[0];
    assert.equal(reload.status, 'waiting');
    await control({ kind: 'model', provider: 'fixture', modelId: 'one' });
    await until(() => h.app.inventory().sessions.find(session => session.id === first.id)?.summary.model === 'fixture/one');
    assert.equal(requests.length, 1); assert.equal(requests[0].body.model, 'two'); assert.equal(requests[0].body.reasoning_effort, 'low');
    assert.match(JSON.stringify(requests[0].body), /starchoir_file_previews/); assert.match(JSON.stringify(requests[0].body), /Bare paths and backticked paths/);
    assert.equal(h.app.inventory().sessions.find(session => session.id === first.id)?.summary.pending, true);
    finish(requests[0].response);
    await until(() => requests.length === 2, 10_000);
    assert.equal(requests[1].body.model, 'one'); assert.equal(requests[1].body.reasoning_effort, 'high'); assert.match(JSON.stringify(requests[1].body), /starchoir_file_previews/); finish(requests[1].response);
    await until(() => h.app.inventory().sessions.find(session => session.id === first.id)?.summary.state === 'idle');
    await until(() => h.app.inventory().sessions.some(session => session.id !== first.id && session.localId === first.localId && session.status === 'online'), 15_000);
    await until(() => h.app.inventory().reloads.find(job => job.id === reload.id)!.status === 'invoked');
    const reloaded = h.app.inventory().sessions.find(session => session.id !== first.id && session.status === 'online')!;
    assert.equal(reloaded.thinkingControls, true); assert.equal(reloaded.modelWhileBusy, true);
    assert.equal(reloaded.summary.thinking, 'high'); assert.equal(reloaded.summary.name, 'Named fixture');
    assert.equal(reloaded.summary.launchId, launchId); assert.equal(reloaded.summary.createdAt, first.summary.createdAt);
    await control({ kind: 'compact' }, reloaded.id);
    await until(() => requests.length > 2 && h.app.inventory().sessions.find(session => session.id === reloaded.id)?.summary.state === 'compacting', 10000);
    // Pi holds steering sent during compaction itself and delivers it once compaction ends.
    const held = await h.request('/api/control', { id: randomUUID(), session: reloaded.id, requestedAt: Date.now(), control: { kind: 'steer', text: 'held through compaction' } });
    assert.equal(held.status, 202);
    await until(() => h.app.inventory().sessions.find(session => session.id === reloaded.id)?.summary.pending === true, 5000);
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: `${h.origin}/s/${encodeURIComponent(reloaded.id)}` });
    visibleWindow(dom.window as unknown as Window & typeof globalThis);
    const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, fetch: globalThis.fetch };
    Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
    globalThis.fetch = (path, init) => String(path).startsWith('/api/') ? original.fetch(new URL(String(path), h.origin), { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), Origin: h.origin, Cookie: h.cookie } }) : original.fetch(path, init);
    const React = await import('react'); const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react'); const { App } = await import('../apps/web/src/App.tsx');
    try {
      const ui = render(React.createElement(App)); const message = await waitFor(() => ui.getByLabelText('Message'));
      const text = 'browser steer survives compaction';
      fireEvent.change(message, { target: { value: text } }); fireEvent.click(ui.getByRole('button', { name: 'Send' }));
      await waitFor(() => assert.equal(ui.getByRole('button', { name: 'Queued message 1, click to edit' }).textContent, text));
      const before = h.app.inventory().commands.filter(command => command.kind === 'steer').length;
      await new Promise(resolve => setTimeout(resolve, 2300));
      assert.equal(h.app.inventory().commands.filter(command => command.kind === 'steer').length, before);
      const completed = new Set<ServerResponse>();
      const isSteer = (request: typeof requests[number]) => JSON.stringify(request.body.messages).includes(text);
      await until(() => {
        for (const request of requests.slice(2)) if (!isSteer(request) && !completed.has(request.response)) { completed.add(request.response); finish(request.response); }
        return requests.some(isSteer);
      }, 15000);
      const delivered = requests.filter(isSteer); assert.equal(delivered.length, 1);
      const heldDeliveries = requests.flatMap(request => (request.body.messages as { role: string; content: unknown }[]).filter(message => message.role === 'user' && JSON.stringify(message.content).includes('held through compaction')).length ? [request] : []);
      assert.ok(heldDeliveries.length >= 1);
      assert.equal((heldDeliveries.at(-1)!.body.messages as { role: string; content: unknown }[]).filter(message => message.role === 'user' && JSON.stringify(message.content).includes('held through compaction')).length, 1);
      assert.equal((delivered[0].body.messages as { role: string; content: unknown }[]).filter(message => message.role === 'user' && JSON.stringify(message.content).includes(text)).length, 1);
      await until(() => h.app.inventory().commands.some(command => command.session === reloaded.id && command.kind === 'steer' && command.status === 'invoked'), 5000);
      finish(delivered[0].response);
      await until(() => h.app.inventory().sessions.find(session => session.id === reloaded.id)?.summary.state === 'idle');
    } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, original); dom.window.close(); }
    const tree = (await (await h.request('/api/tree', { session: reloaded.id, offset: 0 })).json()).page;
    const forkAt = tree.nodes.find((node: { type: string; excerpt: string }) => node.type === 'user' && node.excerpt === 'First request');
    assert.ok(forkAt?.forkable, JSON.stringify(tree));
    const forkId = randomUUID();
    assert.equal((await h.request('/api/control', { id: forkId, session: reloaded.id, requestedAt: Date.now(), control: { kind: 'fork', target: forkAt.id, leaf: tree.leaf } })).status, 202);
    await until(() => h.app.inventory().sessions.some(session => session.localId !== first.localId && session.status === 'online' && session.navigation?.command === forkId), 15_000);
    const forked = h.app.inventory().sessions.find(session => session.status === 'online' && session.navigation?.command === forkId)!;
    assert.notEqual(forked.localId, first.localId); assert.equal(forked.navigation!.source, first.localId);
    assert.equal(forked.summary.launchId, undefined);
    const files = readFileSync(sessionFiles, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    const sourceFile = files.find(row => row.id === first.localId).file; const forkFile = files.find(row => row.id === forked.localId).file;
    assert.notEqual(forkFile, sourceFile); assert.ok(existsSync(sourceFile)); assert.ok(existsSync(forkFile));
    const sourceManager = SessionManager.open(sourceFile); const forkManager = SessionManager.open(forkFile);
    assert.equal(forkManager.getHeader()!.parentSession, sourceFile);
    assert.equal(forkManager.getLeafId(), forkAt.id);
    assert.ok(forkManager.getEntry(forkAt.id));
    assert.ok(sourceManager.getEntries().some(entry => entry.type === 'message' && entry.message.role === 'user' && JSON.stringify(entry.message.content).includes('Next request')));
    assert.equal(forkManager.getEntries().some(entry => entry.type === 'message' && entry.message.role === 'user' && JSON.stringify(entry.message.content).includes('Next request')), false);
    assert.equal(forked.lifecycle?.clearContext, true);
    await control({ kind: 'rename', name: 'Keep my name' }, forked.id);
    await control({ kind: 'model', provider: 'fixture', modelId: 'one' }, forked.id);
    await control({ kind: 'thinking', level: 'high' }, forked.id);
    const clearId = randomUUID();
    assert.equal((await h.request('/api/control', { id: clearId, session: forked.id, requestedAt: Date.now(), control: { kind: 'clear_context' } })).status, 202);
    const clearedSession = () => h.app.inventory().sessions.find(s => s.status === 'online' && s.navigation?.command === clearId);
    await until(() => !!clearedSession(), 10_000);
    const cleared = clearedSession()!;
    assert.equal(cleared.localId, forked.localId); assert.equal(cleared.summary.name, 'Keep my name');
    assert.equal(cleared.summary.model, 'fixture/one'); assert.equal(cleared.summary.thinking, 'high');
    const saved = SessionManager.open(forkFile);
    assert.ok(saved.getEntry(forkAt.id)); assert.ok(!saved.getBranch().some(entry => entry.type === 'message'));
    const count = requests.length;
    await control({ kind: 'prompt', text: 'After clearing' }, cleared.id);
    await until(() => requests.length > count, 10_000);
    const payload = JSON.stringify(requests[count].body.messages);
    assert.match(payload, /After clearing/); assert.doesNotMatch(payload, /First request|Next request/);
    finish(requests[count].response);
    await until(() => clearedSession()?.summary.state === 'idle');
    assert.equal((await h.request('/api/control', { id: randomUUID(), session: cleared.id, requestedAt: Date.now(), control: { kind: 'new_session' } })).status, 202);
    await until(() => h.app.inventory().sessions.some(session => ![first.localId, forked.localId].includes(session.localId) && session.status === 'online'), 10_000);
    const fresh = h.app.inventory().sessions.find(session => ![first.localId, forked.localId].includes(session.localId) && session.status === 'online')!;
    assert.equal(fresh.summary.launchId, undefined); assert.ok(fresh.summary.createdAt! > first.summary.createdAt!);
  } finally {
    try { await exec('/usr/bin/tmux', ['-L', socket, 'kill-server']); } catch {}
    provider.closeAllConnections(); await new Promise<void>(resolve => provider.close(() => resolve()));
    await h.close(); rmSync(dir, { recursive: true, force: true });
  }
});
