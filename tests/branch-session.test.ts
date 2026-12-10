import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { SessionManager, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { branchSession } from '../packages/pi-extension/src/branch-session.ts';
import { COMMAND_TTL, type Command } from '../packages/protocol/src/index.ts';
import { FakeAgent, harness, temp, until } from '../packages/test-fixtures/fakes.ts';
test('branching a working session creates a separate tmux and session through the selected entry without changing the original', async () => {
  const dir = temp(); const manager = SessionManager.create(dir, join(dir, 'sessions'));
  manager.appendMessage({ role: 'user', content: 'first request', timestamp: 1000 });
  const target = manager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'selected answer' }], timestamp: 2000 } as any);
  manager.appendMessage({ role: 'user', content: 'later request stays on the original', timestamp: 3000 }); manager.appendSessionInfo('Original');
  const source = manager.getSessionFile()!; const bytes = readFileSync(source); const originalId = manager.getSessionId(); const originalLeaf = manager.getLeafId(); const output = join(dir, 'launch.json'); const tmux = join(dir, 'tmux');
  writeFileSync(tmux, `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(output)},JSON.stringify(process.argv.slice(2))+'\\n');\n`, { mode: 0o700 });
  const context = { sessionManager: manager, cwd: dir, hasUI: true, isIdle: () => false, hasPendingMessages: () => true } as unknown as ExtensionContext;
  const runtime = randomUUID(); const id = randomUUID(); const at = Date.now(); const frame: Command = { v: 1, type: 'command', id, runtime, localId: originalId, seq: 1, issuedAt: at, expiresAt: at + COMMAND_TTL, control: { kind: 'branch_session', target, tmuxName: `pi-branch-${id}` } }; const scope = { runtime, localId: originalId, stateDir: join(dir, 'agent') };
  try {
    assert.equal(await branchSession(frame, context, scope, { enabled: true, tmuxExecutable: tmux }), 'invoked'); assert.equal(await branchSession(frame, context, scope, { enabled: true, tmuxExecutable: tmux }), 'invoked');
    assert.deepEqual(readFileSync(source), bytes); assert.equal(manager.getSessionId(), originalId); assert.equal(manager.getLeafId(), originalLeaf);
    const launches = readFileSync(output, 'utf8').trim().split('\n').map(line => JSON.parse(line) as string[]); assert.equal(launches.length, 1); const args = launches[0]; assert.equal(args[3], `pi-branch-${id}`); assert.ok(args.includes(`STARCHOIR_LAUNCH_ID=${id}`));
    const file = args[args.indexOf('--session') + 1]; assert.notEqual(file, source); assert.equal(statSync(file).mode & 0o777, 0o600); const fork = SessionManager.open(file); assert.notEqual(fork.getSessionId(), originalId); assert.equal(fork.getHeader()?.parentSession, source);
    const text = JSON.stringify(fork.getBranch()); assert.match(text, /first request/); assert.match(text, /selected answer/); assert.doesNotMatch(text, /later request/); assert.equal(fork.getSessionName(), 'Original (branch)');
    assert.equal(await branchSession({ ...frame, control: { ...frame.control, kind: 'branch_session', target: 'missing', tmuxName: `pi-branch-${id}` } }, context, scope, { enabled: true, tmuxExecutable: tmux }), 'rejected_scope');
    assert.equal(readdirSync(join(dir, 'sessions')).length, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('separate branching requires administrator launch permission, exact source capability and origin, and is idempotent while the original works', async () => {
  const h = await harness(500, { launchSessions: true }); const config = await h.enroll(); const agent = new FakeAgent(config, randomUUID(), { content: true, advancedControls: true, resumeSessions: true, branchSessions: true }); agent.summary = { ...agent.summary, state: 'working', pending: true };
  try {
    await until(() => agent.registered); const session = h.app.inventory().sessions[0].id; const data = { id: randomUUID(), session, target: 'selected-entry' };
    assert.equal((await h.request('/api/branch', data)).status, 401); await h.login(); assert.equal(h.app.inventory().sessions[0].branchSessions, true);
    assert.equal((await h.request('/api/branch', data, { Origin: 'https://evil.example' })).status, 403);
    const response = await h.request('/api/branch', data); assert.equal(response.status, 202); const result = await response.json(); assert.match(result.tmuxSession, /^pi-.*-[a-f0-9-]{36}$/);
    await until(() => agent.commands.length === 1); assert.equal(agent.commands[0].control.kind, 'branch_session'); assert.equal(agent.commands[0].runtime, agent.runtime); assert.equal(h.app.inventory().sessions[0].summary.state, 'working');
    assert.equal((await h.request('/api/branch', data)).status, 200); assert.equal(agent.commands.length, 1); assert.equal((await h.request('/api/branch', { ...data, target: 'different' })).status, 409);
    assert.equal((await h.request('/api/control', { id: randomUUID(), session, requestedAt: Date.now(), control: agent.commands[0].control })).status, 403);
    assert.equal((await h.request('/api/branch', { id: randomUUID(), session: 'missing' })).status, 404);
    agent.result(agent.commands[0]); await until(() => (h.app.store.db.prepare('SELECT status FROM launches WHERE id=?').get(data.id) as { status: string }).status === 'launched'); assert.equal(agent.closed, false);
  } finally { agent.close(); await h.close(); }
});
test('old agents and disabled launching do not expose separate branching', async () => {
  for (const enabled of [false, true]) {
    const h = await harness(500, { launchSessions: enabled }); const config = await h.enroll(); const agent = new FakeAgent(config, randomUUID(), { content: true, advancedControls: true, resumeSessions: true });
    try { await until(() => agent.registered); await h.login(); const session = h.app.inventory().sessions[0]; assert.equal(session.branchSessions, false); assert.equal((await h.request('/api/branch', { id: randomUUID(), session: session.id })).status, enabled ? 409 : 403); assert.equal(agent.commands.length, 0); }
    finally { agent.close(); await h.close(); }
  }
});
