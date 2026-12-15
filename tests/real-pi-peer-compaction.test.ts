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
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { harness, temp, until } from '../packages/test-fixtures/fakes.ts';
import { writePrivate } from '../packages/protocol/src/local.ts';

const exec = promisify(execFile);
const executable = process.env.STARCHOIR_TEST_PI ?? resolve('node_modules/.bin/pi');
test('real Pi receives peer follow-ups sent during automatic and manual compaction exactly once', { skip: !existsSync('/usr/bin/tmux') || !existsSync(executable), timeout: 90_000 }, async () => {
  const h = await harness();
  const dir = temp();
  symlinkSync(resolve('node_modules'), join(dir, 'node_modules'), 'dir');
  const extension = join(dir, 'extension.mjs');
  await build({ entryPoints: [resolve('packages/pi-extension/src/index.ts')], outfile: extension, bundle: true, platform: 'node', target: 'node24', format: 'esm', packages: 'external', plugins: [bundleToolkit] });
  const agentDir = join(dir, 'agent');
  mkdirSync(agentDir, { mode: 0o700 });
  writeFileSync(join(agentDir, 'settings.json'), JSON.stringify({ compaction: { enabled: true, reserveTokens: 512, keepRecentTokens: 1 } }), { mode: 0o600 });
  const config = await h.enroll(); const senderConfig = await h.enroll('sender');
  writePrivate(join(dir, 'machine.json'), JSON.stringify({ url: config.url, machine: config.machine, privateKey: config.privateKey }));
  const requests: { body: Record<string, unknown>; response: ServerResponse }[] = [];
  const provider = createServer((request, response) => { let body = ''; request.on('data', chunk => { body += chunk; }); request.on('end', () => { requests.push({ body: JSON.parse(body), response }); }); });
  await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
  const port = (provider.address() as { port: number }).port;
  // A reported context near the window makes Pi compact automatically after the turn.
  function finish(response: ServerResponse, promptTokens = 100) {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: 'Fixture answer' }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: promptTokens, completion_tokens: 10, total_tokens: promptTokens + 10 } })}\n\ndata: [DONE]\n\n`);
  }
  const helper = join(dir, 'provider.ts');
  const identity = join(dir, 'identity.json');
  writeFileSync(helper, `import { writeFileSync } from 'node:fs';
  export default function(pi) {
    pi.on('session_start', (_, ctx) => writeFileSync(${JSON.stringify(identity)}, JSON.stringify({ file: ctx.sessionManager.getSessionFile(), pid: process.pid })));
    pi.registerProvider('fixture', {
      baseUrl: 'http://127.0.0.1:${port}/v1', api: 'openai-completions', apiKey: 'fixture-key',
      models: [{ id: 'one', name: 'one', reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 1024 }]
    });
  }\n`, { mode: 0o600 });
  const sender = new AgentClient({ config: senderConfig, runtime: randomUUID(), status: () => {}, peers: true, messageChannels: true, summary: () => ({ localId: 'sender', cwd: '/sender', name: 'Sender', state: 'idle', pending: false }), execute: () => 'invoked' });
  const socket = `starchoir-peer-compaction-${randomUUID()}`;
  const mentions = (request: typeof requests[number], text: string) => JSON.stringify(request.body.messages).split(text).length - 1;
  // Compaction may ask for more than one summary; answer every request until one carries the text.
  const finished = new Set<ServerResponse>();
  const answerUntil = async (text: string) => {
    await until(() => {
      for (const request of requests) if (!finished.has(request.response) && !mentions(request, text)) { finished.add(request.response); finish(request.response); }
      return requests.some(request => mentions(request, text) > 0);
    }, 15_000);
    const carrying = requests.find(request => mentions(request, text) > 0)!;
    assert.equal(mentions(carrying, text), 1);
    finished.add(carrying.response); finish(carrying.response);
  };
  const launch = async (file?: string) => {
    await exec('/usr/bin/tmux', ['-L', socket, '-f', '/dev/null', 'new-session', '-d', '-s', file ? 'resumed' : 'fixture', '-c', dir,
      '--', '/usr/bin/env', '-i', `PATH=${process.env.PATH}`, `HOME=${dir}`, 'TERM=xterm-256color',
      `PI_CODING_AGENT_DIR=${agentDir}`, `STARCHOIR_AGENT_DIR=${dir}`, 'STARCHOIR_CONTENT=on', 'STARCHOIR_LAUNCH_SESSION=',
      executable, '--offline', '--no-approve', '--no-context-files', '--no-extensions', '-e', helper, '-e', extension, '--model', 'fixture/one', ...(file ? ['--session', file] : [])], { timeout: 5000 });
    await until(() => h.app.inventory().sessions.some(session => session.status === 'online' && session.machine === config.machine), 20_000);
  };
  try {
    await launch();
    await h.login();
    for (const machine of [config.machine, senderConfig.machine]) assert.equal((await h.request('/api/peer-machines', { machine, enabled: true })).status, 200);
    sender.start();
    await until(() => h.app.inventory().sessions.some(session => session.status === 'online' && session.machine === senderConfig.machine));
    const target = h.app.inventory().sessions.find(session => session.status === 'online' && session.machine === config.machine)!;
    const state = () => h.app.inventory().sessions.find(session => session.id === target.id)!.summary;
    const send = async (text: string) => {
      const id = randomUUID();
      const result = await sender.peer({ method: 'send', id, machine: config.machine, localId: target.localId, mode: 'follow_up', text, requestedAt: Date.now() });
      assert.equal(result.kind, 'message'); if (result.kind !== 'message') throw new Error('Expected a message result');
      assert.ok(['accepted', 'invoked'].includes(result.status), result.status);
      return id;
    };
    const status = async (id: string) => (await sender.peer({ method: 'status', id }) as { status?: string }).status;
    const invoked = (id: string) => until(async () => await status(id) === 'invoked', 10_000);

    // Hold peer input outside Pi's in-memory turn queue even when compaction is automatic.
    assert.equal((await h.request('/api/control', { id: randomUUID(), session: target.id, requestedAt: Date.now(), control: { kind: 'prompt', text: 'First request' } })).status, 202);
    await until(() => requests.length === 1, 10_000); finish(requests[0].response, 8000);
    await until(() => requests.length === 2 && state().state === 'compacting', 10_000);
    const auto = 'peer follow-up during automatic compaction';
    const autoId = await send(auto);
    await until(() => state().pending === true, 5000);
    assert.equal(await status(autoId), 'accepted');
    finished.add(requests[0].response);
    await answerUntil(auto); await invoked(autoId);
    await until(() => state().state === 'idle' && !state().pending, 10_000);

    // Manual compaction keeps Pi busy outside a run; the extension holds the follow-up until it ends.
    const before = requests.length;
    assert.equal((await h.request('/api/control', { id: randomUUID(), session: target.id, requestedAt: Date.now(), control: { kind: 'compact' } })).status, 202);
    await until(() => requests.length > before && state().state === 'compacting', 10_000);
    const manual = 'peer follow-up during manual compaction';
    const manualId = await send(manual);
    await until(() => state().pending === true, 5000);
    assert.equal(await status(manualId), 'accepted');
    await answerUntil(manual); await invoked(manualId);
    await until(() => state().state === 'idle' && !state().pending, 10_000);
    assert.equal(requests.filter(request => !finished.has(request.response)).length, 0);

    const checkpoint = requests.length;
    assert.equal((await h.request('/api/control', { id: randomUUID(), session: target.id, requestedAt: Date.now(), control: { kind: 'compact' } })).status, 202);
    await until(() => requests.length > checkpoint && state().state === 'compacting', 10_000);
    const saved = 'pending peer input across process death';
    const savedId = await send(saved);
    await until(() => state().pending === true, 5000);
    assert.equal(await status(savedId), 'accepted');
    const { file, pid } = JSON.parse(readFileSync(identity, 'utf8'));
    assert.ok(existsSync(file)); process.kill(pid, 'SIGKILL');
    await until(async () => await status(savedId) === 'uncertain', 10_000);
    for (const request of requests) finished.add(request.response);
    await launch(file);
    const resumed = h.app.inventory().sessions.find(session => session.status === 'online' && session.machine === config.machine)!;
    assert.equal(resumed.localId, target.localId); assert.notEqual(resumed.runtime, target.runtime);
    await answerUntil(saved); await invoked(savedId);
    await until(() => h.app.inventory().sessions.some(session => session.id === resumed.id && session.summary.state === 'idle' && !session.summary.pending), 10_000);
    assert.equal(requests.filter(request => mentions(request, saved)).length, 1);
    assert.ok(!JSON.stringify(h.app.store.db.prepare('SELECT * FROM commands').all()).includes(saved));
  } finally {
    sender.stop();
    try { await exec('/usr/bin/tmux', ['-L', socket, 'kill-server']); } catch {}
    provider.closeAllConnections(); await new Promise<void>(resolve => provider.close(() => resolve()));
    await h.close(); rmSync(dir, { recursive: true, force: true });
  }
});
