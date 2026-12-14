process.env.STARCHOIR_AGENT_LIMITS = 'off';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FakeAgent, harness, temp, until } from '../packages/test-fixtures/fakes.ts';
import { privateDir, writePrivate } from '../packages/protocol/src/local.ts';
import { sessionKey } from '../packages/protocol/src/index.ts';
import { resumeSession } from '../packages/pi-extension/src/resume.ts';
// Native hosts default to the operator's real Pi intercom broker; tests must never join it.
process.env.STARCHOIR_NATIVE_INTERCOM_SOCKET ??= 'off';

async function fixture(enabled = true, extra: Parameters<typeof harness>[1] = {}) {
  const dir = temp();
  const agentDir = join(dir, 'agent'); privateDir(agentDir);
  const output = join(dir, 'args.jsonl');
  const tmux = join(dir, 'tmux');
  writeFileSync(tmux, `#!${process.execPath}\nif(process.argv[2]==='has-session') process.exit(require('node:fs').existsSync(${JSON.stringify(join(dir, 'legacy-exists'))}) ? 0 : 1);\nif(require('node:fs').existsSync(${JSON.stringify(join(dir, 'duplicate-exists'))})) { console.error('duplicate session: ' + process.argv[5]); process.exit(1); }\nrequire('node:fs').appendFileSync(${JSON.stringify(output)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`, { mode: 0o700 });
  const h = await harness(500, { launchSessions: enabled, localAgentDir: agentDir, tmuxExecutable: tmux, ...extra });
  const { machine, privateKey, url } = await h.enroll();
  const config = { machine, privateKey, url };
  writePrivate(join(agentDir, 'machine.json'), JSON.stringify(config));
  const localId = randomUUID(); const runtime = randomUUID(); const session = sessionKey(config.machine, runtime, localId);
  const summary = { localId, cwd: dir, state: 'idle' as const, pending: false };
  h.app.store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)').run(session, config.machine, runtime, localId, JSON.stringify(summary), Date.now(), 'offline');
  const fillLaunchRate = () => { for (let i = 1; i <= 25; i++) h.app.store.db.prepare('INSERT INTO launches VALUES (?,?,?,?,?)').run(randomUUID(), 'x', `other-${i}`, Date.now() - i * 5_000, 'launched'); };
  return { h, dir, agentDir, output, tmux, config, localId, session, summary, fillLaunchRate, async close() { await h.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('resume requires opt-in, administrator authentication and same origin', async () => {
  const f = await fixture(false);
  try {
    const data = { id: randomUUID(), session: f.session };
    assert.equal((await f.h.request('/api/resume', data)).status, 401);
    await f.h.login();
    assert.equal(f.h.app.inventory().sessions[0].resumable, false);
    assert.equal((await f.h.request('/api/resume', data)).status, 403);
    assert.equal((await f.h.request('/api/resume', data, { Origin: 'https://evil.example' })).status, 403);
  } finally { await f.close(); }
});

test('resume uses persisted cwd and literal session argv with durable request deduplication', async () => {
  const f = await fixture();
  try {
    await f.h.login();
    assert.equal(f.h.app.inventory().sessions[0].resumable, true);
    assert.equal((await f.h.request('/api/resume', { id: randomUUID(), session: f.session, cwd: '/tmp' })).status, 400);
    assert.equal((await f.h.request('/api/resume', { id: randomUUID(), session: 'missing' })).status, 404);
    const data = { id: randomUUID(), session: f.session };
    const responses = await Promise.all([f.h.request('/api/resume', data), f.h.request('/api/resume', data)]);
    assert.ok(responses.every(response => [200, 202].includes(response.status)));
    const result = await (await f.h.request('/api/resume', data)).json();
    assert.equal(result.status, 'launched');
    const args = JSON.parse(readFileSync(f.output, 'utf8').trim());
    assert.deepEqual(args.slice(-5), ['--', '/usr/bin/env', 'pi', '--session', f.localId]);
    assert.equal(args[5], f.dir);
    assert.ok(args.includes(`STARCHOIR_LAUNCH_ID=${data.id}`));
    assert.equal(readFileSync(f.output, 'utf8').trim().split('\n').length, 1);
    assert.equal((await f.h.request('/api/resume', { ...data, session: 'different' })).status, 409);
    assert.equal((await f.h.request('/api/launch', { id: data.id, cwd: f.dir })).status, 409);
  } finally { await f.close(); }
});

test('readable resume names remain stable across renames and refuse an existing legacy tmux session', async () => {
  const f = await fixture();
  try {
    await f.h.login(); f.h.app.store.db.prepare('UPDATE sessions SET summary=? WHERE id=?').run(JSON.stringify({ ...f.summary, name: 'Scooter repairs' }), f.session);
    writeFileSync(join(f.dir, 'legacy-exists'), 'yes'); const first = { id: randomUUID(), session: f.session };
    const blocked = await (await f.h.request('/api/resume', first)).json(); assert.equal(blocked.status, 'rejected_existing'); assert.match(blocked.tmuxSession, /^pi-scooter-repairs-[a-f0-9]{32}$/); assert.equal((await (await f.h.request('/api/resume', first)).json()).tmuxSession, blocked.tmuxSession);
    f.h.app.store.db.prepare('UPDATE launches SET created=created-5000 WHERE id=?').run(first.id);
    rmSync(join(f.dir, 'legacy-exists')); f.h.app.store.db.prepare('UPDATE sessions SET summary=? WHERE id=?').run(JSON.stringify({ ...f.summary, name: 'Renamed project', cwd: f.dir }), f.session);
    const next = await (await f.h.request('/api/resume', { id: randomUUID(), session: f.session })).json(); assert.equal(next.status, 'launched'); assert.equal(next.tmuxSession, blocked.tmuxSession); const args = JSON.parse(readFileSync(f.output, 'utf8').trim()); assert.equal(args[3], next.tmuxSession);
  } finally { await f.close(); }
});

test('resume reports an existing tmux session without claiming an uncertain launch', async () => {
  const f = await fixture();
  try {
    await f.h.login();
    writeFileSync(join(f.dir, 'duplicate-exists'), 'yes');
    const result = await (await f.h.request('/api/resume', { id: randomUUID(), session: f.session })).json();
    assert.equal(result.status, 'rejected_existing');
  } finally { await f.close(); }
});

test('resume rejects remote, revoked, mismatched and unsafe local identities', async () => {
  const f = await fixture();
  try {
    await f.h.login();
    const data = () => ({ id: randomUUID(), session: f.session });
    const { machine, privateKey, url } = await f.h.enroll('remote');
    const remote = { machine, privateKey, url };
    writePrivate(join(f.agentDir, 'machine.json'), JSON.stringify(remote));
    assert.equal(f.h.app.inventory().sessions[0].resumable, false);
    assert.equal((await f.h.request('/api/resume', data())).status, 409);
    writePrivate(join(f.agentDir, 'machine.json'), JSON.stringify({ ...f.config, privateKey: remote.privateKey }));
    assert.equal((await f.h.request('/api/resume', data())).status, 409);
    writePrivate(join(f.agentDir, 'machine.json'), JSON.stringify({ ...f.config, url: 'https://other.example' }));
    assert.equal((await f.h.request('/api/resume', data())).status, 409);
    writePrivate(join(f.agentDir, 'machine.json'), JSON.stringify(f.config));
    f.h.app.store.db.prepare('UPDATE machines SET revoked=1 WHERE id=?').run(f.config.machine);
    assert.equal((await f.h.request('/api/resume', data())).status, 409);
    f.h.app.store.db.prepare('UPDATE machines SET revoked=0 WHERE id=?').run(f.config.machine);
    for (const localId of ['--print', '../other.jsonl', '/tmp/other', 'abc\n']) {
      f.h.app.store.db.prepare('UPDATE sessions SET localId=? WHERE id=?').run(localId, f.session);
      assert.equal(f.h.app.inventory().sessions[0].resumable, false);
      assert.equal((await f.h.request('/api/resume', data())).status, 409);
    }
  } finally { await f.close(); }
});

test('a live replacement runtime prevents resuming an offline conversation', async () => {
  const f = await fixture(); let agent: FakeAgent | undefined;
  try {
    await f.h.login();
    agent = new FakeAgent(f.config); agent.summary = f.summary;
    await until(() => agent!.registered);
    assert.equal(f.h.app.inventory().sessions.find(row => row.id === f.session)?.resumable, false);
    assert.equal((await f.h.request('/api/resume', { id: randomUUID(), session: f.session })).status, 409);
    agent.close();
    await until(() => f.h.app.inventory().sessions.find(row => row.id === f.session)?.resumable === true);
    assert.equal((await f.h.request('/api/resume', { id: randomUUID(), session: f.session })).status, 202);
  } finally { agent?.close(); await f.close(); }
});


test('a connected remote client resumes another conversation without disturbing its own work', async () => {
  const f = await fixture(); let agent: FakeAgent | undefined;
  try {
    rmSync(join(f.agentDir, 'machine.json'));
    await f.h.login();
    assert.equal(f.h.app.inventory().sessions[0].resumable, false);
    assert.match(f.h.app.inventory().sessions[0].resumeUnavailable!, /No client is connected/);
    agent = new FakeAgent(f.config, randomUUID(), { resumeSessions: true, advancedControls: true });
    agent.summary = { ...f.summary, localId: randomUUID(), state: 'working', pending: true };
    await until(() => agent!.registered);
    assert.equal(f.h.app.inventory().sessions.find(row => row.id === f.session)?.resumable, true);
    const request = { id: randomUUID(), session: f.session };
    assert.equal((await f.h.request('/api/resume', request)).status, 202);
    await until(() => agent!.commands.length === 1);
    const command = agent.commands[0];
    assert.deepEqual(command.control, { kind: 'resume_session', cwd: f.dir, targetId: f.localId });
    assert.equal(command.runtime, agent.runtime);
    assert.equal(command.localId, agent.summary.localId);
    assert.equal((await (await f.h.request('/api/resume', request)).json()).status, 'accepted');
    assert.equal(agent.commands.length, 1);
    assert.equal((await f.h.request('/api/control', { id: randomUUID(), session: sessionKey(f.config.machine, agent.runtime, agent.summary.localId), requestedAt: Date.now(), control: command.control })).status, 403);
    const scope = { runtime: agent.runtime, localId: agent.summary.localId, machine: f.config.machine, stateDir: f.agentDir };
    const outcome = await resumeSession(command, scope, { tmuxExecutable: f.tmux });
    assert.equal(outcome, 'invoked');
    assert.equal(await resumeSession(command, scope, { tmuxExecutable: f.tmux }), 'invoked');
    assert.equal(readFileSync(f.output, 'utf8').trim().split('\n').length, 1);
    const args = JSON.parse(readFileSync(f.output, 'utf8').trim());
    assert.deepEqual(args.slice(-2), ['--session', f.localId]);
    assert.ok(args.includes(`STARCHOIR_LAUNCH_ID=${request.id}`));
    agent.result(command, outcome);
    await until(() => f.h.app.store.db.prepare('SELECT status FROM launches WHERE id=?').get(request.id)?.status === 'launched');
    const result = await (await f.h.request('/api/resume', request)).json();
    assert.equal(result.status, 'launched');
    assert.equal(args[3], result.tmuxSession);
    assert.equal(agent.summary.state, 'working');
  } finally { agent?.close(); await f.close(); }
});

test('readable remote resume is capability-gated, matches the agent and never falls back to an old agent', async () => {
  const f = await fixture(); let agent: FakeAgent | undefined; let legacy: FakeAgent | undefined;
  try {
    rmSync(join(f.agentDir, 'machine.json')); await f.h.login();
    agent = new FakeAgent(f.config, randomUUID(), { resumeSessions: true, advancedControls: true, descriptiveTmux: true }); agent.summary = { ...f.summary, localId: randomUUID() }; await until(() => agent!.registered);
    const request = { id: randomUUID(), session: f.session }; assert.equal((await f.h.request('/api/resume', request)).status, 202); await until(() => agent!.commands.length === 1);
    const frame = agent.commands[0]; assert.equal(frame.control.kind, 'resume_session'); if (frame.control.kind !== 'resume_session') throw Error('Unexpected control'); assert.match(frame.control.tmuxName!, /^pi-[a-z0-9-]+-[a-f0-9]{32}$/);
    assert.equal(await resumeSession(frame, { runtime: agent.runtime, localId: agent.summary.localId, machine: f.config.machine, stateDir: f.agentDir }, { tmuxExecutable: f.tmux }), 'invoked'); const args = JSON.parse(readFileSync(f.output, 'utf8').trim()); assert.equal(args[3], frame.control.tmuxName); agent.result(frame, 'invoked'); await until(() => f.h.app.store.db.prepare('SELECT status FROM launches WHERE id=?').get(request.id)?.status === 'launched'); assert.equal((await (await f.h.request('/api/resume', request)).json()).tmuxSession, args[3]);
    agent.close(); await until(() => agent!.closed); legacy = new FakeAgent(f.config, randomUUID(), { resumeSessions: true, advancedControls: true }); legacy.summary = { ...f.summary, localId: randomUUID() }; await until(() => legacy!.registered); assert.equal((await f.h.request('/api/resume', { id: randomUUID(), session: f.session })).status, 409); assert.equal(legacy.commands.length, 0);
  } finally { agent?.close(); legacy?.close(); await f.close(); }
});

test('remote resume is unavailable without a capable client and never reroutes uncertain requests', async () => {
  const f = await fixture(); let agent: FakeAgent | undefined;
  try {
    rmSync(join(f.agentDir, 'machine.json'));
    await f.h.login();
    agent = new FakeAgent(f.config);
    await until(() => agent!.registered);
    assert.equal(f.h.app.inventory().sessions.find(row => row.id === f.session)?.resumable, false);
    assert.equal((await f.h.request('/api/resume', { id: randomUUID(), session: f.session })).status, 409);
    agent.close(); await until(() => agent!.closed);
    agent = new FakeAgent(f.config, randomUUID(), { resumeSessions: true, advancedControls: true });
    await until(() => agent!.registered);
    const request = { id: randomUUID(), session: f.session };
    assert.equal((await f.h.request('/api/resume', request)).status, 202);
    await until(() => agent!.commands.length === 1);
    agent.close();
    await until(() => f.h.app.store.db.prepare('SELECT status FROM launches WHERE id=?').get(request.id)?.status === 'uncertain');
    assert.equal((await (await f.h.request('/api/resume', request)).json()).status, 'uncertain');
    assert.equal(agent.commands.length, 1);
  } finally { agent?.close(); await f.close(); }
});

test('session PID lock blocks duplicate resume launches and clears stale locks; resumeCommand prefers sessionFile', async () => {
  const { acquireSessionLock, activeSessionLock, launchPi, LaunchSessionExistsError } = await import('../packages/protocol/src/launch.ts');
  const { resumeCommand } = await import('../apps/web/src/ResumeSession.tsx');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'pi-lock-'));
  try {
    const release = acquireSessionLock(dir, 'sess-1', process.pid);
    assert.deepEqual(activeSessionLock(dir, 'sess-1'), { pid: process.pid });
    await assert.rejects(() => launchPi(dir, 'pi-test-lock', { localId: 'sess-1', lockStateDir: dir }), LaunchSessionExistsError);
    release();
    assert.equal(activeSessionLock(dir, 'sess-1'), undefined);
    acquireSessionLock(dir, 'sess-stale', 999_999_999);
    assert.equal(activeSessionLock(dir, 'sess-stale'), undefined);
    assert.equal(resumeCommand('/work', 'sess-1', '/custom/dir/sess-1.jsonl'), "cd -- '/work' && pi --session '/custom/dir/sess-1.jsonl'");
    assert.equal(resumeCommand('/work', 'sess-1'), "cd -- '/work' && pi --session 'sess-1'");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('resume_session resumes on the coordinator without a dashboard tab, past the launch rate, and holds the request for one', async () => {
  const f = await fixture();
  const { AgentClient } = await import('../packages/pi-extension/src/client.ts');
  let connected = false;
  const caller = new AgentClient({ config: f.config, runtime: randomUUID(), peers: true, summary: () => ({ localId: 'caller', cwd: f.dir, state: 'working', pending: false }), execute: () => 'invoked', status: status => { connected = status.startsWith('connected'); } });
  try {
    await f.h.login(); await f.h.request('/api/peer-machines', { machine: f.config.machine, enabled: true });
    caller.start(); await until(() => connected);
    f.fillLaunchRate();
    const result = await caller.peer({ method: 'dashboard', action: 'resume', localId: f.localId });
    assert.equal(result.kind, 'dashboard'); if (result.kind !== 'dashboard') return;
    assert.equal(result.held, true);
    await until(() => { try { return readFileSync(f.output, 'utf8').includes(`STARCHOIR_LAUNCH_ID=${result.id}`); } catch { return false; } });
    assert.deepEqual(f.h.app.inventory().dashboardRequests.map((request: { id: string; launched?: true }) => [request.id, request.launched]), [[result.id, true]]);
    const opened = await caller.peer({ method: 'dashboard', action: 'open', localId: f.localId });
    assert.equal(opened.kind, 'dashboard');
    assert.equal(f.h.app.inventory().dashboardRequests.length, 1, 'the latest request per session is kept');
  } finally { caller.stop(); await f.close(); }
});

test('notify_user holds notifications beside other requests and resume_session with show: notify asks for a ready notice', async () => {
  const f = await fixture();
  const { AgentClient } = await import('../packages/pi-extension/src/client.ts');
  let connected = false;
  const caller = new AgentClient({ config: f.config, runtime: randomUUID(), peers: true, summary: () => ({ localId: 'caller', cwd: f.dir, state: 'working', pending: false }), execute: () => 'invoked', status: status => { connected = status.startsWith('connected'); } });
  try {
    await f.h.login(); await f.h.request('/api/peer-machines', { machine: f.config.machine, enabled: true });
    caller.start(); await until(() => connected);
    const resumed = await caller.peer({ method: 'dashboard', action: 'resume', localId: f.localId, show: 'notify' });
    assert.equal(resumed.kind, 'dashboard', JSON.stringify(resumed)); if (resumed.kind !== 'dashboard') return;
    const plain = await caller.peer({ method: 'notify', text: 'Build finished.' });
    assert.equal(plain.kind, 'notified'); if (plain.kind !== 'notified') return;
    assert.equal(plain.session, undefined); assert.equal(plain.pushed, false);
    const linked = await caller.peer({ method: 'notify', text: 'Look at this one.', localId: f.localId });
    assert.equal(linked.kind, 'notified'); if (linked.kind !== 'notified') return;
    assert.equal(linked.session, resumed.session);
    assert.deepEqual(await caller.peer({ method: 'notify', text: 'Nobody.', localId: randomUUID() }), { kind: 'error', error: 'not_found' });
    type Request = { id: string; action: string; session: string; show?: string; text?: string };
    assert.deepEqual(f.h.app.inventory().dashboardRequests.map((request: Request) => [request.id, request.action, request.show ?? request.text]),
      [[resumed.id, 'resume', 'notify'], [plain.id, 'notify', 'Build finished.'], [linked.id, 'notify', 'Look at this one.']], 'a notification for a session keeps its resume request');
    await f.h.request('/api/dashboard-requests/done', { id: plain.id });
    assert.deepEqual(f.h.app.inventory().dashboardRequests.map((request: Request) => request.id), [resumed.id, linked.id]);
  } finally { caller.stop(); await f.close(); }
});

test('resume_session resumes a conversation Starchoir has never seen in the directory its transcript records', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdirSync } = await import('node:fs');
  const { AgentClient } = await import('../packages/pi-extension/src/client.ts');
  const { transcriptFileDirectory } = await import('../apps/coordinator/src/transcript-directory.ts');
  const indexDir = temp(); const db = join(indexDir, 'sessions.db');
  const f = await fixture(true, { ccrider: { db } });
  let connected = false;
  const caller = new AgentClient({ config: f.config, runtime: randomUUID(), peers: true, summary: () => ({ localId: 'caller', cwd: '/', state: 'working', pending: false }), execute: () => 'invoked', status: status => { connected = status.startsWith('connected'); } });
  try {
    const claude = join(f.dir, 'claude.jsonl'); writeFileSync(claude, [{ type: 'summary', summary: 'Old work' }, { type: 'user', cwd: '/srv/claude-work' }].map(row => JSON.stringify(row)).join('\n'));
    const codex = join(f.dir, 'rollout.jsonl'); writeFileSync(codex, JSON.stringify({ type: 'session_meta', payload: { id: 'x', cwd: '/srv/codex-work' } }));
    assert.deepEqual([await transcriptFileDirectory(claude), await transcriptFileDirectory(codex)], ['/srv/claude-work', '/srv/codex-work']);
    const unknown = randomUUID(); const work = join(f.dir, 'old-work'); mkdirSync(work);
    const index = new DatabaseSync(db);
    index.exec("CREATE TABLE sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT UNIQUE NOT NULL, project_path TEXT NOT NULL, cwd TEXT, provider TEXT DEFAULT 'claude')");
    index.prepare('INSERT INTO sessions(session_id, provider, project_path, cwd) VALUES (?,?,?,?)').run(`2026-11-01T10-00-00-000Z_${unknown}`, 'pi', work, null);
    index.close();
    await f.h.login(); await f.h.request('/api/peer-machines', { machine: f.config.machine, enabled: true });
    caller.start(); await until(() => connected);
    assert.deepEqual(await caller.peer({ method: 'dashboard', action: 'resume', localId: randomUUID() }), { kind: 'error', error: 'not_found' });
    const result = await caller.peer({ method: 'dashboard', action: 'resume', localId: unknown });
    assert.equal(result.kind, 'dashboard', JSON.stringify(result)); if (result.kind !== 'dashboard') return;
    await until(() => { try { return readFileSync(f.output, 'utf8').includes(`STARCHOIR_LAUNCH_ID=${result.id}`); } catch { return false; } });
    const args = JSON.parse(readFileSync(f.output, 'utf8').trim().split('\n').at(-1)!);
    assert.equal(args[5], work);
    assert.deepEqual(args.slice(-2), ['--session', unknown]);
  } finally { caller.stop(); await f.close(); rmSync(indexDir, { recursive: true, force: true }); }
});

test('a message to an ended thread asks the operator, then resumes the thread past the launch rate and delivers it', async () => {
  const f = await fixture();
  const { AgentClient } = await import('../packages/pi-extension/src/client.ts');
  const clients: InstanceType<typeof AgentClient>[] = []; const received: { text?: string }[] = [];
  const connect = async (localId: string) => {
    let connected = false;
    const client = new AgentClient({ config: f.config, runtime: randomUUID(), peers: true, messageChannels: true, summary: () => ({ localId, cwd: f.dir, state: 'idle', pending: false }), execute: command => { if (localId === f.localId) received.push(command.control as { text?: string }); return 'invoked'; }, status: status => { connected = status.startsWith('connected'); } });
    clients.push(client); client.start(); await until(() => connected); return client;
  };
  try {
    await f.h.login(); await f.h.request('/api/peer-machines', { machine: f.config.machine, enabled: true });
    const parent = await connect('parent');
    f.h.app.store.db.prepare('INSERT INTO threads(machine,localId,parentMachine,parentLocalId,created) VALUES (?,?,?,?,?)').run(f.config.machine, f.localId, f.config.machine, 'parent', Date.now());
    const message = (text: string) => ({ method: 'thread_message' as const, id: randomUUID(), to: f.localId, mode: 'follow_up' as const, text, requestedAt: Date.now() });
    const offers = () => f.h.app.inventory().threadResumeOffers as { id: string; excerpt: string }[];

    const declined = message('Never mind');
    assert.deepEqual(await parent.peer(declined), { kind: 'message', id: declined.id, status: 'approval_pending' });
    assert.equal((await f.h.request('/api/thread-resume-offers', { id: offers()[0].id, resume: false })).status, 200);
    assert.deepEqual(await parent.peer({ method: 'status', id: declined.id }), { kind: 'message', id: declined.id, status: 'rejected_scope' });

    const wanted = message('Pick the work up again');
    assert.deepEqual(await parent.peer(wanted), { kind: 'message', id: wanted.id, status: 'approval_pending' });
    assert.deepEqual(offers().map(offer => offer.excerpt), ['Pick the work up again']);
    f.fillLaunchRate();
    assert.equal((await f.h.request('/api/thread-resume-offers', { id: offers()[0].id, resume: true })).status, 200);
    await until(() => { try { return readFileSync(f.output, 'utf8').includes(f.localId); } catch { return false; } });
    await connect(f.localId);
    await until(() => received.some(control => control.text?.includes('Pick the work up again')), 10_000);
    await until(async () => { const status = await parent.peer({ method: 'status', id: wanted.id }); return status.kind === 'message' && status.status === 'invoked'; });
  } finally { for (const client of clients) client.stop(); await f.close(); }
});

test('a thread resume offer survives a coordinator restart and its decline window outlasts the reconnect', async () => {
  const f = await fixture();
  const { AgentClient } = await import('../packages/pi-extension/src/client.ts');
  const { createCoordinator } = await import('../apps/coordinator/src/server.ts');
  let connected = false, app: ReturnType<typeof createCoordinator> | undefined;
  const parent = new AgentClient({ config: f.config, runtime: randomUUID(), peers: true, messageChannels: true, summary: () => ({ localId: 'parent', cwd: f.dir, state: 'idle', pending: false }), execute: () => 'invoked', status: status => { connected = status.startsWith('connected'); } });
  try {
    await f.h.login(); await f.h.request('/api/peer-machines', { machine: f.config.machine, enabled: true });
    parent.start(); await until(() => connected);
    f.h.app.store.db.prepare('INSERT INTO threads(machine,localId,parentMachine,parentLocalId,created) VALUES (?,?,?,?,?)').run(f.config.machine, f.localId, f.config.machine, 'parent', Date.now());
    const id = randomUUID();
    assert.deepEqual(await parent.peer({ method: 'thread_message', id, to: f.localId, mode: 'follow_up', text: 'Pick it up later', requestedAt: Date.now() }), { kind: 'message', id, status: 'approval_pending' });
    const [offer] = f.h.app.inventory().threadResumeOffers as { id: string; excerpt: string; dueAt: number }[];
    parent.stop(); await f.h.app.close();
    const restarted = Date.now();
    app = createCoordinator({ dir: f.h.dir, origin: f.h.origin });
    const restored = app.inventory().threadResumeOffers as { id: string; excerpt: string; dueAt: number }[];
    assert.deepEqual(restored.map(row => [row.id, row.excerpt]), [[offer.id, 'Pick it up later']]);
    assert.ok(restored[0].dueAt >= restarted + 60_000);
  } finally { parent.stop(); await app?.close(); await f.close(); }
});
