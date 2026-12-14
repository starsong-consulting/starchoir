import test from 'node:test';
import './dom-safety.ts';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import type { Duplex } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { bundleToolkit } from '../scripts/bundle-toolkit.mjs';
import { createRequire } from 'node:module';
import { temp, until, type harness } from '../packages/test-fixtures/fakes.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import type { resumeSession } from '../packages/pi-extension/src/resume.ts';
import { detached } from './fixtures/conversation-records.ts';
import { writePrivate } from '../packages/protocol/src/local.ts';
// Native hosts default to the operator's real Pi intercom broker; tests must never join it.
process.env.STARCHOIR_NATIVE_INTERCOM_SOCKET ??= 'off';

// Bundle into an isolated installation so the actual tmux launcher finds its sibling bridge.
async function fixture(real?: string, kind: 'codex' | 'agy' | 'claude' = 'codex', messaging = false) {
  const dir = temp(), home = join(dir, 'home'), agent = join(dir, 'agent'), cwd = join(dir, 'work');
  mkdirSync(home); mkdirSync(cwd); writeFileSync(join(cwd, 'fixture'), 'synthetic'); symlinkSync(resolve('node_modules'), join(dir, 'node_modules'));
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  const coordinatorRequire = createRequire(resolve('apps/coordinator/package.json'));
  await build({ alias: { 'parse5-html-rewriting-stream': coordinatorRequire.resolve('parse5-html-rewriting-stream'), 'parse5-sax-parser': createRequire(coordinatorRequire.resolve('parse5-html-rewriting-stream')).resolve('parse5-sax-parser') }, entryPoints: { launcher: 'packages/pi-extension/src/resume.ts', fixtures: 'packages/test-fixtures/fakes.ts', 'native-host': 'packages/harness-host/main.ts' }, outdir: dir, bundle: true, platform: 'node', format: 'esm', packages: 'external', plugins: [bundleToolkit] });
  const tmux = join(dir, 'tmux'), socket = join(dir, 'socket');
  writeFileSync(tmux, `#!/bin/sh\nexec env -i HOME='${home}' CODEX_HOME='${home}/.codex' PATH='${dirname(process.execPath)}:/usr/bin:/bin' /usr/bin/tmux -S '${socket}' -f /dev/null "$@"\n`, { mode: 0o700 });
  const binary = join(dir, kind);
  const script = kind === 'codex' ? 'codex-app-server.cjs' : kind === 'claude' ? 'claude-stream.cjs' : 'antigravity-acp.cjs';
  writeFileSync(binary, `#!/bin/sh\nexec '${process.execPath}' '${resolve('tests/fixtures', script)}' "$@"\n`, { mode: 0o700 });
  const make: typeof harness = (await import(pathToFileURL(join(dir, 'fixtures.js')).href)).harness;
  const remote = kind === 'agy';
  const h = await make(500, { launchSessions: true, localLaunchSessions: !remote, localAgentDir: agent, tmuxExecutable: tmux });
  await h.login(); const { machine, url, privateKey } = await h.enroll(); writePrivate(join(agent, 'machine.json'), JSON.stringify({ machine, url, privateKey }));
  const restore = ['STARCHOIR_NATIVE_PEERS', 'STARCHOIR_NATIVE_INTERCOM_SOCKET','PI_INTERCOM_SCOPE_ID'].map(k => [k,process.env[k]] as const);
  process.env.STARCHOIR_NATIVE_PEERS = messaging ? '1' : '0'; process.env.STARCHOIR_NATIVE_INTERCOM_SOCKET = 'off'; process.env.PI_INTERCOM_SCOPE_ID = 'synthetic';
  const key = `STARCHOIR_${kind.toUpperCase()}_BIN`; const prev = process.env[key]; process.env[key] = real ?? binary;
  let connection: Duplex | undefined; h.app.server.on('upgrade', (_req, socket) => { connection = socket; });
  let broker: AgentClient | undefined;
  if (remote) {
    const runtime = randomUUID(), localId = randomUUID();
    const launchNative: typeof resumeSession = (await import(pathToFileURL(join(dir, 'launcher.js')).href)).resumeSession;
    broker = new AgentClient({ config: { machine, url, privateKey }, runtime, peers: true, harnesses: [kind], namedLaunchSessions: true, descriptiveTmux: true, resumeSessions: true,
      summary: () => ({ localId, cwd, state: 'idle', pending: false }), status() {}, execute: frame => launchNative(frame, { runtime, localId, machine, stateDir: agent }, { tmuxExecutable: tmux }),
    }); broker.start(); await until(() => h.app.inventory().launchTargets.some(t => t.harnesses?.includes(kind)));
  }
  const launch = async (choice = kind) => {
    const id = randomUUID(); const result = await (await h.request('/api/launch', { id, cwd, ...(remote ? { machine } : {}), harness: choice, name: 'Fixture' })).json(); assert.equal(result.status, remote ? 'accepted' : 'launched');
    await until(() => h.app.inventory().sessions.some(row => row.summary.launchId === id), 15_000);
    // Allow the fixture to exercise a subsequent launch or resume without waiting for the cooldown.
    h.app.store.db.prepare('UPDATE launches SET created=created-5000 WHERE id=?').run(id);
    return h.app.inventory().sessions.find(row => row.summary.launchId === id)!;
  };
  const command = (session: string, text: string) => ({ id: randomUUID(), session, requestedAt: Date.now(), control: { kind: 'prompt', text } });
  return { h, home, agent, cwd, launch, command, tmux, machine, binary, disconnect: () => connection!.destroy(), async close() {
    for (const [k,v] of restore) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    broker?.stop(); if (prev === undefined) delete process.env[key]; else process.env[key] = prev;
    try { execFileSync(tmux, ['kill-server'], { stdio: 'ignore' }); } catch {} await h.close(); rmSync(dir, { recursive: true, force: true });
  } };
}


test('Codex launch, scoped approval, reconnect, exact resume and uncertain delivery through the coordinator', { skip: !existsSync('/usr/bin/tmux') }, async () => {
  const f = await fixture(); const { h } = f;
  try {
    const row = await f.launch(); assert.match(row.localId, /^codex:/); assert.equal(row.advancedControls, true);
    assert.equal(row.summary.usage, undefined); assert.equal(row.summary.context, undefined);
    const { usage: allowance } = await (await h.request('/api/provider-usage', { session: row.id })).json();
    assert.equal(allowance.provider, 'codex'); assert.equal(allowance.model, 'fixture');
    assert.deepEqual(allowance.windows, [{ kind: 'primary', seconds: 604800, usedPercent: 0, resetsAt: 1800000000000 }]);
    assert.equal(existsSync(join(f.cwd, 'calls')), false);
    const rename={...f.command(row.id,'unused'),control:{kind:'rename',name:'Named native session'}};
    assert.equal((await h.request('/api/control',rename)).status,202);
    await until(()=>h.app.inventory().sessions.find(s=>s.id===row.id)?.summary.name==='Named native session');
    const prompt = f.command(row.id, 'first'); assert.equal((await h.request('/api/control', prompt)).status, 202);
    const current = () => h.app.inventory().sessions.find(s => s.id === row.id)!;
    await until(() => !!current().question);
    const firstApproval = current().question!.id;
    await until(() => !!h.app.liveContent.view(row.id)?.rows.some(({ row }) => row.kind === 'message' && row.state === 'streaming'));
    f.disconnect(); await until(() => existsSync(join(f.cwd, 'decisions'))); await until(() => current().controllable && !current().question);
    assert.equal((await h.request('/api/question-answer', { session: row.id, response: { id: firstApproval, answers: [{ questionIndex: 0, selected: [1] }], cancelled: false } })).status, 409);
    await until(() => !!h.app.liveContent.view(row.id)?.rows.some(({ row }) => row.kind === 'message' && row.text === 'fixture: decline'));
    await h.request('/api/control', prompt); assert.equal(readFileSync(join(f.cwd, 'calls'), 'utf8'), 'first\n');
    for (const index of [0, 1]) {
      await h.request('/api/control', f.command(row.id, `approve-${index}`)); await until(() => !!current().question);
      assert.equal((await h.request('/api/question-answer', { session: row.id, response: { id: current().question!.id, answers: [{ questionIndex: 0, selected: [index] }], cancelled: false } })).status, 202);
      await until(() => !current().question && current().summary.state === 'idle');
    }
    assert.equal(readFileSync(join(f.cwd, 'decisions'), 'utf8'), 'decline\ndecline\naccept\n');
    const totals = { input: 45, output: 25, cacheRead: 30, total: 100 };
    assert.deepEqual(current().summary.usage, totals); assert.deepEqual(current().summary.context, { tokens: 15, contextWindow: 256 });
    const setMode = (mode:string) => h.request('/api/control', {...f.command(row.id,''),control:{kind:'approval_mode',mode}});
    assert.equal((await setMode('untrusted')).status,409);
    assert.equal((await setMode('never')).status,202);
    await until(() => current().summary.approvalModes?.current === 'never');
    const title = current().summary.name;
    const lost = f.command(row.id, 'drop'); await h.request('/api/control', lost); await until(() => !current().controllable);
    assert.equal((await (await h.request('/api/control', lost)).json()).status, 'uncertain');
    const id = randomUUID(); assert.equal((await (await h.request('/api/resume', { session: row.id, id })).json()).status, 'launched');
    await until(() => h.app.inventory().sessions.some(s => s.summary.launchId === id && s.localId === row.localId && s.runtime !== row.runtime));
    await until(() => h.app.inventory().sessions.find(s => s.summary.launchId === id)?.summary.approvalModes?.current === 'never');
    assert.deepEqual(h.app.inventory().sessions.find(s => s.summary.launchId === id)!.summary.usage, totals);
    assert.equal(h.app.inventory().sessions.find(s => s.summary.launchId === id)!.summary.name, title);
    assert.equal(readFileSync(join(f.cwd, 'calls'), 'utf8'), 'first\napprove-0\napprove-1\ndrop\n');
  } finally { await f.close(); }
});

for (const kind of ['codex', 'agy'] as const) test(`${kind}: next turns wait through permission, keep FIFO and receipt IDs; steer never becomes a prompt`, { skip: !existsSync('/usr/bin/tmux') }, async () => {
  const f = await fixture(undefined, kind); const { h } = f;
  try {
    const row = await f.launch(); const session = row.id;
    const current = () => h.app.inventory().sessions.find(s => s.id === session)!;
    const receipt = (id: string) => h.app.store.db.prepare('SELECT status FROM commands WHERE id=?').get(id)?.status;
    const post = async (command: ReturnType<typeof f.command>) => (await h.request('/api/control', command)).json();
    const calls = () => readFileSync(join(f.cwd, 'calls'), 'utf8').trim().split('\n');
    const answer = async () => {
      const id = current().question!.id;
      assert.equal((await h.request('/api/question-answer', { session, response: { id, answers: [{ questionIndex: 0, selected: [0] }], cancelled: false } })).status, 202);
      await until(() => current().question?.id !== id);
    };
    assert.ok(current().summary.nativeQueue);
    await post(f.command(session, 'initial')); await until(() => !!current().question && (kind !== 'codex' || !!current().summary.activeTurnId));
    const turn = current().summary.activeTurnId;
    const steer = { ...f.command(session, ''), control: { kind: 'steer', text: 'redirect', expectedTurnId: turn ?? 'absent' } };
    if (kind === 'codex') {
      assert.ok(turn); assert.equal((await post(steer)).status, 'accepted');
      await until(() => receipt(steer.id) === 'invoked'); assert.equal((await post(steer)).status, 'invoked');
      assert.deepEqual(JSON.parse(readFileSync(join(f.cwd, 'steers'), 'utf8')), { threadId: row.localId.slice(6), expectedTurnId: turn, input: [{type:'text',text:'redirect',text_elements:[]}] });
    } else assert.equal((await post(steer)).status, 'rejected_unsupported');
    const first = f.command(session, kind === 'codex' ? 'fast' : 'one');
    const second = { ...f.command(session, 'two'), control: { kind: 'follow_up', text: 'two' } };
    for (const cmd of [first, second, first]) assert.equal((await post(cmd)).status, 'accepted');
    await until(() => current().summary.pending); assert.deepEqual(calls(), ['initial']);
    await answer();
    const expected = kind === 'agy' ? ['initial', 'Message 1:', 'one', '', 'Message 2:', 'two'] : ['initial',first.control.text,'two'];
    await until(() => !!current().question && receipt(second.id) === 'invoked');
    assert.equal(receipt(first.id), 'invoked'); assert.deepEqual(calls(), expected);
    if (kind === 'codex') {
      const stale = { ...steer, id: randomUUID() }; assert.equal((await post(stale)).status, 'accepted');
      await until(() => receipt(stale.id) === 'rejected_scope');
      assert.equal(readFileSync(join(f.cwd, 'steers'), 'utf8').trim().split('\n').length, 1);
    }
    const disconnected = f.command(session, 'do not replay'); await post(disconnected); await until(() => current().summary.pending);
    f.disconnect(); await until(() => current().controllable && !current().question && current().summary.state === 'idle');
    await h.request('/api/command-receipts', { commands: [{ id: disconnected.id, session, created: disconnected.requestedAt }] });
    await until(() => receipt(disconnected.id) === 'rejected_scope');
    assert.equal((await post(disconnected)).status, 'rejected_scope'); assert.deepEqual(calls(), expected);
  } finally { await f.close(); }
});

test('Antigravity ACP delivery, cancel, denial, coordinator reconnect and exact session resume', { skip: !existsSync('/usr/bin/tmux') }, async () => {
  const f = await fixture(undefined, 'agy'); const { h } = f;
  try {
    assert.equal((await h.request('/api/launch', { id: randomUUID(), machine: f.machine, cwd: f.cwd, harness: 'codex' })).status, 409);
    const row = await f.launch(); assert.match(row.localId, /^agy:/); assert.equal(row.tree, false); assert.equal(row.branchSessions, false);
    const current = () => h.app.inventory().sessions.find(s => s.id === row.id)!;
    const ask = async (text: string) => { const data = f.command(row.id, text); assert.equal((await h.request('/api/control', data)).status, 202); return data; };
    const receipt = (id: string) => h.app.store.db.prepare('SELECT status FROM commands WHERE id=?').get(id)?.status;
    const cancel = await ask('cancel'); await until(() => receipt(cancel.id) === 'invoked');
    const abort = { ...f.command(row.id, ''), control: { kind: 'abort' } }; await h.request('/api/control', abort); await until(() => receipt(abort.id) === 'invoked');
    await ask('exec'); await until(() => !!current().question); const execQuestion=current().question!;
    assert.match(execQuestion.questions[0].question,/execute:/);
    assert.equal((await h.request('/api/question-answer',{session:row.id,response:{id:execQuestion.id,answers:[{questionIndex:0,selected:[0]}],cancelled:false}})).status,202);
    await until(() => !!h.app.liveContent.view(row.id)?.rows.some(({ row }) => row.kind === 'message' && row.text === 'ACP cancelled'));
    await ask('disconnect'); await until(() => !!current().question); f.disconnect();
    await until(() => readFileSync(join(f.cwd, 'decisions'), 'utf8') === 'cancelled\ncancelled\n'); await until(() => current().controllable && !current().question && current().summary.state === 'idle');
    await ask('read'); await until(() => !!current().question); const id = current().question!.id;
    assert.equal((await h.request('/api/question-answer', { session: row.id, response: { id, answers: [{ questionIndex: 0, selected: [1] }], cancelled: false } })).status, 202);
    await until(() => !!h.app.liveContent.view(row.id)?.rows.some(({ row }) => row.kind === 'message' && row.text === 'ACP once' && row.state === 'complete'));
    assert.ok(current().providerUsage);
    const { usage: allowance } = await (await h.request('/api/provider-usage', { session: row.id })).json();
    assert.equal(allowance.model, 'gemini-pro');
    assert.deepEqual(allowance.windows, [{ kind: 'primary', seconds: 18000, usedPercent: 100, resetsAt: Date.parse('2026-11-25T15:11:26Z') }, { kind: 'secondary', seconds: 604800, usedPercent: 37.5, resetsAt: Date.parse('2026-12-01T10:00:00Z') }]);
    assert.deepEqual(current().summary.context, { tokens: 64, contextWindow: 128 });
    const totals = { input: 60, output: 30, cacheRead: 15, cacheWrite: 0, total: 90 };
    await until(() => current().summary.usage?.total === 90); assert.deepEqual(current().summary.usage, totals);
    const quotaMessage = '⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h16m21s.';
    await ask(`fixture-link:${quotaMessage}`);
    await until(() => current().summary.providerIssue?.kind === 'usage_limit');
    const issue = current().summary.providerIssue!;
    assert.equal(issue.retryAt, issue.at + 4_581_000);
    const drop = await ask('drop'); await until(() => receipt(drop.id) === 'uncertain'); assert.equal((await (await h.request('/api/control', drop)).json()).status, 'uncertain');
    const resume = randomUUID(); assert.equal((await (await h.request('/api/resume', { session: row.id, id: resume })).json()).status, 'accepted');
    await until(() => h.app.inventory().sessions.some(s => s.summary.launchId === resume && s.localId === row.localId && s.runtime !== row.runtime));
    assert.deepEqual(h.app.inventory().sessions.find(s => s.summary.launchId === resume)!.summary.usage, totals);
    assert.deepEqual(h.app.inventory().sessions.find(s => s.summary.launchId === resume)!.summary.providerIssue, issue);
    assert.equal(readFileSync(join(f.cwd, 'calls'), 'utf8'), `cancel\nexec\ndisconnect\nread\nfixture-link:${quotaMessage}\ndrop\n`);
  } finally { await f.close(); }
});

function toolDriver(f: Awaited<ReturnType<typeof fixture>>) {
  let count = 0;
  return async (session: string, name: string, args: object, extra = {}) => {
    const command = f.command(session, `tool:${JSON.stringify({name, args, ...extra})}`);
    assert.equal((await f.h.request('/api/control', command)).status, 202);
    const path = join(f.cwd, 'tool-results');
    await until(() => existsSync(path) && readFileSync(path,'utf8').trim().split('\n').length > count && f.h.app.inventory().sessions.find(s => s.id === session)?.summary.state === 'idle');
    return JSON.parse(readFileSync(path,'utf8').trim().split('\n')[count++]);
  };
}

for (const kind of ['codex','agy','claude'] as const) test(`${kind}: native peer tools use workspace approval, authenticated replies, idle receipts and dedup`, { skip: !existsSync('/usr/bin/tmux') }, async () => {
  const f = await fixture(undefined, kind, true); const { h } = f;
  try {
    const source = await f.launch(), target = await f.launch(), call = toolDriver(f);
    assert.equal((await call(source.id, 'remote_sessions', {})).error, 'denied');
    assert.equal((await h.request('/api/peer-machines', {machine:f.machine,enabled:true})).status, 200);
    const address = {session:target.id,runtime:target.runtime,localId:target.localId};
    assert.ok((await call(source.id, 'remote_sessions', {})).entries.some((s:any) => s.session === target.id));
    assert.equal((await call(source.id, 'remote_message', {...address, text:'wrong sender', from:target.id})).error, 'invalid');
    if (kind === 'codex') assert.equal((await call(source.id, 'remote_sessions', {}, {otherTurn:randomUUID()})).error,'unavailable');
    if (kind === 'codex') { const [instructions] = readFileSync(join(f.cwd, 'developer-instructions'), 'utf8').trim().split('\n').map(line => JSON.parse(line)); assert.match(instructions, /remote_sessions/); assert.match(instructions, /Starchoir hosts this conversation/); }
    const scope = (await (await h.request('/api/workspaces',{action:'create',name:'Other'})).json()).workspaces.find((w:any) => w.name === 'Other').id;
    assert.equal((await h.request('/api/workspaces',{action:'assign',session:target.id,previous:'default',workspaceId:scope})).status,200);
    assert.ok(!(await call(source.id, 'remote_sessions', {})).entries.some((s:any) => s.session === target.id));
    const message = {...address,id:randomUUID(),text:'synthetic task'};
    const approve = async () => { const {approvals} = await (await h.request('/api/workspace-approvals')).json(); assert.equal(approvals.length,1); assert.equal((await h.request('/api/workspace-approvals',{id:approvals[0].id,approve:true})).status,200); };
    assert.equal((await call(source.id, 'remote_message', message)).status,'approval_pending');
    assert.equal(h.app.inventory().sessions.find(s=>s.id===target.id)?.question,undefined);
    await approve();
    const current = () => h.app.inventory().sessions.find(s=>s.id===target.id)!;
    await until(() => !!current().question);
    assert.equal((await call(source.id, 'remote_message_status', {id:message.id})).status,'invoked');
    const peerRow = () => h.app.liveContent.view(target.id)?.rows.map(x=>x.row).find(r=>r.kind==='message' && r.provenance?.source==='coordinator');
    await until(()=>!!peerRow()); const row=peerRow()!; assert.ok(row.kind==='message'); assert.equal(row.role,'custom'); assert.equal(row.provenance!.sender.id,source.id);
    assert.equal((await call(source.id, 'remote_message', message)).status,'invoked');
    const peerApproval = current().question!.id;
    const human = { ...f.command(target.id, ''), control: { kind: 'follow_up', text: 'operator next turn' } };
    assert.equal((await h.request('/api/control', human)).status, 202);
    await until(() => current().summary.pending);
    const busy = {...message, id:randomUUID(),text:'busy task'};
    assert.equal((await call(source.id, 'remote_message', busy)).status,'approval_pending'); await approve();
    assert.equal((await call(source.id, 'remote_message_status', {id:busy.id})).status,'accepted');
    assert.equal(current().question!.id, peerApproval);
    const deny = (id: string) => h.request('/api/question-answer',{session:target.id,response:{id,answers:[{questionIndex:0,selected:[0]}],cancelled:false}});
    await deny(peerApproval);
    await until(() => !!current().question && current().question!.id !== peerApproval);
    await until(() => !!h.app.liveContent.view(target.id)?.rows.some(({row}) => row.id === human.id && row.kind === 'message' && row.role === 'user' && !row.provenance));
    assert.ok(!existsSync(join(f.cwd, 'steers')));
    const humanApproval = current().question!.id;
    await deny(humanApproval);
    await until(() => !!current().question && current().question!.id !== humanApproval);
    assert.equal((await call(source.id, 'remote_message_status', {id:busy.id})).status,'invoked');
    await deny(current().question!.id); await until(()=>current().summary.state==='idle');
    const reply = await call(target.id, 'remote_reply', {replyTo:row.provenance!.id,text:'synthetic answer'});
    assert.equal(reply.status,'approval_pending'); await approve(); await until(()=>!!h.app.inventory().sessions.find(s=>s.id===source.id)?.question);
    assert.equal((await call(target.id,'remote_message_status',{id:reply.id})).status,'invoked');
    const calls=readFileSync(join(f.cwd,kind === 'claude' ? 'claude-input' : 'calls'),'utf8');
    assert.ok(calls.includes(`reply with remote_reply, replyTo=${row.provenance!.id}`));
    await until(() => !!h.app.liveContent.view(source.id)?.rows.some(({row:r}) => r.kind==='message' && r.provenance?.source==='coordinator' && r.provenance.sender.id===target.id && r.provenance.replyTo===row.provenance!.id));
    assert.equal(calls.split('via Starchoir (reply with remote_reply').length-1,3);
  } finally { await f.close(); }
});

test('Claude Code: scoped permission, streamed and paged reply, reconnect, command receipts and exact resume', { skip: !existsSync('/usr/bin/tmux') }, async () => {
  const f = await fixture(undefined, 'claude', true); const { h } = f;
  const log = (file: string) => readFileSync(join(f.cwd, file), 'utf8').trim().split('\n').map(s => JSON.parse(s));
  try {
    const row = await f.launch(), id = row.localId.slice('claude:'.length);
    const [args] = log('claude-argv'), path = args[args.indexOf('--mcp-config') + 1], orientation = args[args.indexOf('--append-system-prompt') + 1];
    assert.match(orientation,/remote_sessions/); assert.doesNotMatch(orientation,/Intercom/);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.match(row.localId, /^claude:[a-f0-9-]{36}$/); assert.deepEqual(log('claude-argv'), [[
      '-p', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json', '--include-partial-messages', '--replay-user-messages',
      ...(process.getuid?.() !== 0 ? ['--allow-dangerously-skip-permissions'] : []), '--permission-mode', 'auto', '--permission-prompt-tool', 'stdio', '--strict-mcp-config', '--mcp-config', path, '--append-system-prompt', orientation, '--session-id', id,
    ]]);
    assert.equal(existsSync(join(f.cwd, 'claude-input')), false);
    assert.equal(row.agySkip, undefined); assert.equal(row.thinkingControls, true); assert.equal(row.messageChannels, true);
    assert.equal(row.summary.model, 'claude/default'); assert.deepEqual(h.app.inventory().modelLists[`${row.machine}/claude`],['claude/default','claude/other[1m]','claude/fixture-a','claude/fixture-b']); assert.equal(row.summary.context, undefined); assert.equal(row.summary.usage, undefined);
    const current = () => h.app.inventory().sessions.find(s => s.id === row.id)!;
    const rows = () => (h.app.liveContent.view(row.id)?.rows ?? []).map(e => e.row);
    const cmd = (text: string) => f.command(row.id, text);
    const status = (id: string) => h.app.store.db.prepare('SELECT status FROM commands WHERE id=?').get(id)?.status;
    const control = (control: object) => h.request('/api/control', { ...cmd(''), control });
    const stale = { ...cmd(''), control: { kind: 'steer', text: 'never sent', expectedTurnId: 'fake' } }; await h.request('/api/control', stale); await until(() => status(stale.id) === 'rejected_scope');
    const apply = async (c: object, expected = 'invoked') => {
      const request = { ...cmd(''), control: c }; await h.request('/api/control', request); await until(() => status(request.id) === expected);
    };
    await until(() => current().summary.approvalModes?.current === 'auto');
    assert.deepEqual(current().summary.approvalModes?.choices, ['default','acceptEdits','auto','dontAsk','plan','bypassPermissions']);
    assert.equal(current().claudeBusyModes,true);
    if (process.getuid?.() !== 0) {
      await apply({kind:'approval_mode',mode:'bypassPermissions'}); await until(() => current().summary.approvalModes?.current === 'bypassPermissions');
      await apply({kind:'approval_mode',mode:'default'});
    }
    await apply({kind:'model',provider:'claude',modelId:'other[1m]'}); await apply({kind:'thinking',level:'high'});
    await until(() => current().summary.model === 'claude/other[1m]' && current().summary.thinking === 'high');
    const readUsage = async () => (await (await h.request('/api/provider-usage', {session:row.id,refresh:true})).json()).usage;
    assert.equal((await readUsage()).status, 'unavailable');
    const first = cmd('first'); await h.request('/api/control', first);
    await until(() => rows().some(r => r.kind === 'message' && r.state === 'streaming' && r.text.trim() === 'Synthetic'));
    writeFileSync(join(f.cwd, 'continue-stream'), '');
    await until(() => !!current().question && status(first.id) === 'invoked');
    const pendingForm = current().question!.id;
    await apply({kind:'approval_mode',mode:'bypassPermissions'});
    assert.equal(current().question!.id, pendingForm); assert.ok(!existsSync(join(f.cwd, 'claude-decisions')));
    await apply({kind:'approval_mode',mode:'auto'}); assert.equal(current().question!.id, pendingForm);
    const q = current().question!; assert.deepEqual(q.questions[0].options.map(o => o.label), ['Deny', 'Allow once']); assert.match(q.questions[0].question, /Bash.*\n\{"command":"echo fixture"\}/);
    f.disconnect(); await until(() => existsSync(join(f.cwd, 'claude-decisions'))); await until(() => current().controllable && !current().question && current().summary.state === 'idle');
    const answer = (id: string) => h.request('/api/question-answer', { session: row.id, response: { id, answers: [{ questionIndex: 0, selected: [1] }], cancelled: false } });
    assert.equal((await answer(q.id)).status, 409); assert.equal(log('claude-decisions')[0].behavior, 'deny');
    await until(() => rows().some(r => r.kind === 'tool' && r.name === 'Bash' && r.state === 'error'));
    const bashRow = rows().find(r => r.kind === 'tool' && r.name === 'Bash')!;
    const detail = (await (await h.request(`/api/tool-detail?session=${encodeURIComponent(row.id)}&row=${bashRow.id}`)).json()).row;
    assert.match(detail.input, /"command": "echo fixture"/); assert.equal(detail.output, 'deny');
    const messages = rows().filter(r => r.kind === 'message' && r.role === 'assistant'); assert.equal(messages.length, 1);
    const body = messages[0]; assert.ok(body.kind === 'message' && body.body && body.state === 'complete');
    const full = 'Synthetic ' + 'readable 🌱 '.repeat(10000); let text = body.text; assert.ok(text.length < full.length);
    while (text.length < full.length) {
      const query = new URLSearchParams({ session: row.id, rowId: body.id, version: body.body.version, offset: String(text.length) });
      const page = await (await h.request(`/api/message-body?${query}`)).json(); assert.ok(page.text); text += page.text;
    }
    assert.equal(text, full); await h.request('/api/control', first); assert.deepEqual(log('claude-input'), ['first']);
    await h.request('/api/control', cmd('second')); await until(() => !!current().question); await answer(current().question!.id);
    await until(() => current().summary.state === 'idle'); assert.deepEqual(log('claude-decisions')[1], { behavior: 'allow', updatedInput: { command: 'echo fixture' } });
    await h.request('/api/control', cmd('long concurrent tools')); await until(() => !!current().question);
    const write = current().question!; const desc = write.questions[0].question;
    assert.ok(desc.length <= 2048); assert.match(desc,/Allow Write once/); assert.match(desc,/report.txt/); assert.match(desc,/Partial preview.*FULL input/);
    const inputBody = write.native?.inputBody; assert.ok(inputBody && inputBody.length > 4 * 1024 * 1024);
    const readInput = (offset: number) => h.request(`/api/message-body?${new URLSearchParams({session:row.id,rowId:write.id,version:inputBody.version,offset:String(offset)})}`);
    const start = await (await readInput(0)).json(); assert.ok(start.text.startsWith('{"tool":"Write","cwd":')); assert.ok(start.text.length < inputBody.length);
    const tail = await (await readInput(inputBody.length - 25)).json(); assert.match(tail.text,/\\u202eend/); assert.equal(tail.offset+tail.text.length,inputBody.length);
    await answer(write.id); await until(() => !!current().question && current().question!.id !== write.id);
    assert.equal((await readInput(0)).status,404);
    const bash = current().question!; assert.match(bash.questions[0].question,/Allow Bash once/);
    assert.equal((await answer(write.id)).status,409); // A stale answer cannot transfer to the queued tool.
    await h.request('/api/question-answer',{session:row.id,response:{id:bash.id,answers:[{questionIndex:0,selected:[0]}],cancelled:false}});
    await until(() => current().summary.state === 'idle');
    assert.deepEqual(log('claude-decisions')[2],{behavior:'allow',updatedInput:{file_path:'report.txt',content:'abc'.repeat(1500000)+'\u202eend'}});
    assert.deepEqual(log('claude-decisions')[3],{behavior:'deny',message:'Starchoir denied: operator selected Deny'});
    await until(() => rows().some(r=>r.kind==='message' && r.approvalToolId && /permission receipt: Bash .*sent Deny.*operator selected Deny/.test(r.text)));
    assert.ok(rows().some(r=>r.kind==='message' && r.approvalToolId && r.permissionReceipt?.outcome==='allow' && /permission receipt: Write .*sent Allow once.*operator confirmed/.test(r.text)));
    assert.match(log('claude-decisions')[0].message,/disconnected/);
    await until(() => current().summary.context?.tokens === 15);
    assert.deepEqual(current().summary.usage,{input:23,output:5,cacheRead:12,cacheWrite:1,total:41,cost:.031});
    await h.request('/api/control', cmd('ask')); await until(() => current().question?.native?.kind === 'form');
    const ask = current().question!; assert.deepEqual(ask.questions.map(q => q.question), ['Which color?', 'Toppings?']); assert.equal(ask.questions[0].options[1].description, 'Blue: Cool');
    assert.equal(ask.native?.notes, true);
    assert.equal((await h.request('/api/question-answer',{session:row.id,response:{id:ask.id,answers:[{questionIndex:0,selected:[1],notes:'Dark blue'},{questionIndex:1,selected:[0,1],custom:'Basil',notes:'Fresh basil'}],globalNote:'For Friday',cancelled:false}})).status,202);
    await until(() => current().question?.native?.kind === 'confirm'); const plan = current().question!; assert.match(plan.questions[0].question, /Allow ExitPlanMode once/);
    await answer(plan.id); await until(() => current().summary.state === 'idle');
    assert.deepEqual(log('claude-decisions')[4].updatedInput.answers, {'Which color?':'Blue','Toppings?':'Cheese, Olives, Basil'});
    assert.deepEqual(log('claude-decisions')[4].updatedInput.annotations, {'Which color?':{notes:'General note: For Friday\nDark blue'},'Toppings?':{notes:'Fresh basil'}});
    assert.deepEqual(log('claude-decisions')[5], {behavior:'allow',updatedInput:{plan:'Step one'}});
    await apply({kind:'approval_mode',mode:'acceptEdits'});
    const interrupt = cmd('interrupt me'); await h.request('/api/control', interrupt); await until(() => status(interrupt.id) === 'invoked');
    const abort = { ...cmd(''), control: { kind: 'abort' } }; await h.request('/api/control', abort); await until(() => status(abort.id) === 'invoked' && current().summary.state === 'idle');
    const lost = cmd('lost before ack'); await h.request('/api/control', lost); await until(() => !current().controllable);
    assert.equal((await (await h.request('/api/control', lost)).json()).status, 'uncertain');
    process.env.STARCHOIR_NATIVE_PEERS = '0'; // The exact resume gets this launcher's current opt-ins.
    const resume = randomUUID(); await h.request('/api/resume', { session: row.id, id: resume });
    await until(() => h.app.inventory().sessions.some(s => s.summary.launchId === resume && s.localId === row.localId && s.runtime !== row.runtime), 15_000);
    const restarted = h.app.inventory().sessions.find(s => s.summary.launchId === resume)!;
    await until(() => h.app.inventory().sessions.find(s => s.id === restarted.id)?.summary.approvalModes?.current === 'acceptEdits');
    assert.equal(restarted.summary.thinking,'high'); assert.equal(restarted.summary.model,'claude/other[1m]');
    assert.equal(restarted.summary.name,'Fixture');
    assert.equal(existsSync(path),false); assert.equal(restarted.messageChannels,false);
    assert.ok(!log('claude-tool-catalog')[1].includes('remote_message'));
    assert.deepEqual(await toolDriver(f)(restarted.id,'conversation_record',{action:'list'}),detached);
    assert.deepEqual(log('claude-argv').map(args => args.slice(-2)), [['--session-id', id], ['--resume', id]]);
    assert.deepEqual(log('claude-input'), ['first', 'second', 'long concurrent tools', 'ask', 'interrupt me', 'lost before ack', 'tool:'+JSON.stringify({name:'conversation_record',args:{action:'list'}})]);
  } finally { await f.close(); }
});

test('Claude Code: ask_form shows the form on the dashboard and returns the validated values to the tool call', { skip: !existsSync('/usr/bin/tmux') }, async () => {
  const f = await fixture(undefined, 'claude'); const { h } = f;
  try {
    const row = await f.launch();
    const args = { title: 'Audit findings', fields: [{ type: 'table', name: 'findings', columns: [{ name: 'title', type: 'text', readOnly: true }, { name: 'verdict', type: 'radio', required: true, options: [{ value: 'ok' }, { value: 'change' }, { value: 'remove' }] }, { name: 'note', type: 'textarea' }],
      rows: Array.from({ length: 60 }, (_, i) => ({ id: `f${i}`, cells: { title: `Finding ${i}` }, detail: 'Finding detail with **Markdown**. '.repeat(20) })) }] };
    assert.equal((await h.request('/api/control', f.command(row.id, `tool:${JSON.stringify({ name: 'ask_form', args })}`))).status, 202);
    const current = () => h.app.inventory().sessions.find(s => s.id === row.id)!;
    // The host sends the form and the updated summary in separate frames.
    await until(() => { const s = current(); return !!s.question?.form && s.summary.state === 'waiting_for_user'; }, 15_000);
    const q = current().question!; assert.equal(q.form!.fields[0].rows!.length, 60);
    const values = { findings: q.form!.fields[0].rows!.map(r => ({ id: r.id, verdict: r.id === 'f7' ? 'remove' : 'ok', note: r.id === 'f7' ? 'Duplicate' : '' })) };
    const answer = (form: object) => h.request('/api/question-answer', { session: row.id, response: { id: q.id, answers: [], cancelled: false, form } });
    assert.equal((await answer({ action: 'submit', values: { findings: values.findings.slice(1) } })).status, 400);
    assert.equal((await answer({ action: 'submit', values })).status, 202);
    const path = join(f.cwd, 'tool-results');
    await until(() => existsSync(path) && readFileSync(path, 'utf8').trim() !== '', 15_000);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8').trim()), { action: 'submit', values });
    await until(() => !current().question);
  } finally { await f.close(); }
});
