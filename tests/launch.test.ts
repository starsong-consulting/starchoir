process.env.STARCHOIR_AGENT_LIMITS = 'off';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { Store } from '../apps/coordinator/src/store.ts';
import { FakeAgent, harness, temp, until } from '../packages/test-fixtures/fakes.ts';
import { createCoordinator } from '../apps/coordinator/src/server.ts';
import { resumeSession } from '../packages/pi-extension/src/resume.ts';
import { launchPi } from '../apps/coordinator/src/launch.ts';
// Native hosts default to the operator's real Pi intercom broker; tests must never join it.
process.env.STARCHOIR_NATIVE_INTERCOM_SOCKET ??= 'off';

test('launching requires opt-in, administrator authentication and same origin', async () => {
  const h = await harness();
  try {
    const request = { id: randomUUID(), cwd: h.dir };
    assert.equal((await h.request('/api/launch', request)).status, 401);
    assert.equal((await h.request('/api/launch-paths')).status, 401);
    await h.login();
    assert.equal(h.app.inventory().launchSessions, false);
    assert.equal((await h.request('/api/launch-paths')).status, 403);
    assert.equal((await h.request('/api/launch', request)).status, 403);
    assert.equal((await h.request('/api/launch', request, { Origin: 'https://evil.example' })).status, 403);
  } finally { await h.close(); }
});

test('tmux launch uses literal argv, durable deduplication, bounded requests and no shell controls', async () => {
  const dir = temp();
  const output = join(dir, 'args.jsonl');
  const executable = join(dir, 'fake-tmux');
  writeFileSync(executable, `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(output)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`, { mode: 0o700 });
  const cwd = join(dir, "project ' ; $(touch INJECTED)");
  mkdirSync(cwd);
  const pi = join(dir, 'pi executable');
  writeFileSync(pi, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const h = await harness(500, { launchSessions: true, tmuxExecutable: executable, piExecutable: pi });
  try {
    await h.login();
    assert.equal(h.app.inventory().launchSessions, true);
    for (const bad of ['relative', '~other/src', '/tmp\n', '/tmp\0']) {
      assert.equal((await h.request('/api/launch', { id: randomUUID(), cwd: bad })).status, 400);
    }
    assert.equal((await h.request('/api/launch', { id: randomUUID(), cwd, command: 'sh' })).status, 400);
    const request = { id: randomUUID(), cwd };
    const responses = await Promise.all([h.request('/api/launch', request), h.request('/api/launch', request)]);
    assert.ok(responses.every(response => [200, 202].includes(response.status)));
    const result = await (await h.request('/api/launch', request)).json();
    assert.equal(result.status, 'launched');
    assert.match(result.tmuxSession, new RegExp(`^pi-project-touch-injected-${request.id}$`));
    const args = JSON.parse(readFileSync(output, 'utf8').trim());
    assert.deepEqual(args.slice(0, 11), ['new-session', '-d', '-s', result.tmuxSession, '-c', cwd, '-x', '120', '-y', '40', '-e']);
    assert.deepEqual(args.slice(-3), ['--', '/usr/bin/env', pi]);
    assert.ok(args.includes(`STARCHOIR_LAUNCH_ID=${request.id}`)); assert.ok(args.includes('STARCHOIR_LAUNCH_SESSION='));
    assert.equal((await h.request('/api/launch', { ...request, cwd: dir })).status, 409);
    const launch = async () => (await h.request('/api/launch', { id: randomUUID(), cwd })).status;
    assert.equal(await launch(), 429);
    const db = h.app.store.db;
    db.prepare('UPDATE launches SET created=? WHERE id=?').run(Date.now() - 5_000, request.id);
    for (let i = 2; i <= 24; i++) db.prepare('INSERT INTO launches VALUES (?,?,?,?,?)').run(randomUUID(), 'x', `prior-${i}`, Date.now() - i * 5_000, 'launched');
    assert.equal(await launch(), 202);
    db.exec('UPDATE launches SET created=created-5000');
    assert.equal(await launch(), 429);
    db.prepare('UPDATE launches SET created=? WHERE tmuxSession=?').run(Date.now() - 180_000, 'prior-24');
    assert.equal(await launch(), 202);
    assert.equal(readFileSync(output, 'utf8').trim().split('\n').length, 3);
    assert.deepEqual(await (await h.request('/api/launch-paths')).json(), { paths: [cwd] });
    const reopened = new Store(h.dir); try { assert.equal((reopened.db.prepare('SELECT count(*) AS n FROM launch_paths').get() as { n: number }).n, 1); } finally { reopened.close(); }
  } finally { await h.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('missing Pi executable fails before starting tmux', async () => {
  const dir = temp();
  try {
    await assert.rejects(launchPi(dir, 'missing-pi', { piExecutable: join(dir, 'missing'), tmuxExecutable: join(dir, 'tmux') }), /Unable to start/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('tmux runs a fresh terminal process in the literal directory', { skip: !existsSync('/usr/bin/tmux') }, async () => {
  const dir = temp();
  const socket = `starchoir-test-${randomUUID()}`;
  const launchId = randomUUID(); const name = `starchoir-${launchId}`;
  const output = join(dir, 'started.json');
  const cwd = join(dir, "project ' ; $(touch INJECTED)");
  mkdirSync(cwd);
  const pi = join(dir, 'fake pi');
  writeFileSync(pi, `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(output)}, JSON.stringify({ cwd: process.cwd(), tty: process.stdout.isTTY, args: process.argv.slice(2), launchId: process.env.STARCHOIR_LAUNCH_ID, launchSession: process.env.STARCHOIR_LAUNCH_SESSION })); setInterval(() => {}, 1000);\n`, { mode: 0o700 });
  const tmux = join(dir, 'isolated-tmux');
  writeFileSync(tmux, `#!/bin/sh\nexec /usr/bin/tmux -L ${socket} -f /dev/null "$@"\n`, { mode: 0o700 });
  try {
    await launchPi(cwd, name, { piExecutable: pi, tmuxExecutable: tmux, launchId, sessionName: "Task ' ; $(touch INJECTED)" });
    await until(() => { try { JSON.parse(readFileSync(output, 'utf8')); return true; } catch { return false; } });
    assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), { cwd, tty: true, args: ['--name', "Task ' ; $(touch INJECTED)"], launchId, launchSession: '' });
    const localId = randomUUID();
    await launchPi(cwd, `${name}-resume`, { piExecutable: pi, tmuxExecutable: tmux, launchId, localId });
    await until(() => { try { return JSON.parse(readFileSync(output, 'utf8')).args[0] === '--session'; } catch { return false; } });
    assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), { cwd, tty: true, args: ['--session', localId], launchId, launchSession: '' });
    await assert.rejects(launchPi(cwd, `${name}-resume`, { piExecutable: pi, tmuxExecutable: tmux, launchId: randomUUID(), localId }), /tmux session with this name already exists/);
    await assert.rejects(launchPi(cwd, `${name}-readable`, { piExecutable: pi, tmuxExecutable: tmux, launchId: randomUUID(), localId, legacyResumeName: `${name}-resume` }));
    assert.throws(() => execFileSync('/usr/bin/tmux', ['-L', socket, 'has-session', '-t', `=${name}-readable`], { stdio: 'ignore' }));
    execFileSync('/usr/bin/tmux', ['-L', socket, 'kill-session', '-t', `=${name}-resume`]);
    await launchPi(cwd, `${name}-readable`, { piExecutable: pi, tmuxExecutable: tmux, launchId: randomUUID(), localId, legacyResumeName: `${name}-resume` });
    assert.equal(existsSync(join(cwd, 'INJECTED')), false);
    assert.equal(execFileSync('/usr/bin/tmux', ['-L', socket, 'display-message', '-p', '-t', name, '#{session_name}']).toString().trim(), name);
  } finally {
    try { execFileSync('/usr/bin/tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore' }); } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});

test('connected-machine launch preserves host-relative paths, deduplicates and never falls back locally', async () => {
  const h = await harness(500, { launchSessions: true, tmuxExecutable: '/must/not/run' });
  const config = await h.enroll('Remote host');
  const agent = new FakeAgent(config, randomUUID(), { launchSessions: true, advancedControls: true });
  try {
    await h.login(); await until(() => agent.registered);
    assert.deepEqual(h.app.inventory().launchTargets.map(row => ({ ...row })),  [{ id: config.machine, label: 'Remote host', named: false, migration: false }]);
    const request = { id: randomUUID(), machine: config.machine, cwd: '~/project' };
    assert.equal((await h.request('/api/launch', request)).status, 202);
    await until(() => agent.commands.length === 1);
    assert.deepEqual(agent.commands[0].control, { kind: 'launch_session', cwd: '~/project' });
    assert.equal((await (await h.request('/api/launch', request)).json()).status, 'accepted');
    assert.equal(agent.commands.length, 1);
    assert.equal((await h.request('/api/launch', { ...request, machine: randomUUID() })).status, 409);
    agent.result(agent.commands[0], 'invoked');
    await until(() => h.app.store.db.prepare('SELECT status FROM launches WHERE id=?').get(request.id)?.status === 'launched');
    agent.close(); await until(() => h.app.inventory().launchTargets.length === 0);
    assert.equal((await h.request('/api/launch', { ...request, id: randomUUID() })).status, 409);
  } finally { agent.close(); await h.close(); }
});
test('coordinator-only deployments disable local launches without disabling connected-machine launching', async () => {
  const h = await harness(500, { launchSessions: true, localLaunchSessions: false, tmuxExecutable: '/must/not/run' });
  const config = await h.enroll('Client');
  const agent = new FakeAgent(config, randomUUID(), { launchSessions: true, advancedControls: true });
  try {
    await h.login(); await until(() => agent.registered);
    assert.equal(h.app.inventory().launchSessions, true); assert.equal(h.app.inventory().localLaunchSessions, false);
    assert.equal((await h.request('/api/launch', { id: randomUUID(), cwd: h.dir })).status, 403);
    const request = { id: randomUUID(), machine: config.machine, cwd: '~/project' };
    assert.equal((await h.request('/api/launch', request)).status, 202);
    await until(() => agent.commands.length === 1);
    assert.deepEqual(agent.commands[0].control, { kind: 'launch_session', cwd: '~/project' });
    assert.equal(agent.commands[0].id, request.id);
  } finally { agent.close(); await h.close(); }
});
test('remote launcher starts a new conversation with durable deduplication', async () => {
  const dir = temp(); const output = join(dir, 'args'); const tmux = join(dir, 'tmux');
  writeFileSync(tmux, `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(output)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`, { mode: 0o700 });
  const runtime = randomUUID(); const localId = randomUUID(); const id = randomUUID();
  const issuedAt = Date.now();
  const command = { v: 1 as const, type: 'command' as const, runtime, localId, id, seq: 1, issuedAt, expiresAt: issuedAt + 30000, control: { kind: 'launch_session' as const, cwd: dir, name: "Remote task ' $(touch INJECTED)" } };
  try {
    const scope = { runtime, localId, machine: randomUUID(), stateDir: dir };
    assert.equal(await resumeSession(command, scope, { tmuxExecutable: tmux }), 'invoked');
    assert.equal(await resumeSession(command, scope, { tmuxExecutable: tmux }), 'invoked');
    const args = JSON.parse(readFileSync(output, 'utf8').trim());
    assert.equal(args[3], `starchoir-${id}`); assert.ok(!args.includes('--session')); assert.deepEqual(args.slice(-2), ['--name', command.control.name]);
    assert.equal(readFileSync(output, 'utf8').trim().split('\n').length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('restart preserves completed launches and makes interrupted launches uncertain', async () => {
  const h = await harness();
  h.app.store.db.prepare('INSERT INTO launches VALUES (?,?,?,?,?)').run(randomUUID(), 'hash', 'starchoir-completed', Date.now(), 'launched');
  h.app.store.db.prepare('INSERT INTO launches VALUES (?,?,?,?,?)').run(randomUUID(), 'hash', 'starchoir-interrupted', Date.now(), 'launching');
  await h.app.close();
  const app = createCoordinator({ dir: h.dir, origin: h.origin });
  try {
    assert.deepEqual(app.store.db.prepare('SELECT status FROM launches ORDER BY tmuxSession').all().map(row => row.status), ['launched', 'uncertain']);
  } finally { await app.close(); rmSync(h.dir, { recursive: true, force: true }); }
});

test('directory and missing executable failures are definitive without replay', async () => {
  const h = await harness(500, { launchSessions: true, tmuxExecutable: '/missing/tmux' });
  try {
    await h.login();
    for (const [cwd, expected] of [[h.dir, 'rejected_launcher'], [join(h.dir, 'missing'), 'rejected_directory'], [join(h.dir, 'admin-token'), 'rejected_directory']]) {
      const request = { id: randomUUID(), cwd };
      assert.equal((await (await h.request('/api/launch', request)).json()).status, expected);
      assert.equal((await h.request('/api/launch', request)).status, 200);
      h.app.store.db.prepare('UPDATE launches SET created=created-5000 WHERE id=?').run(request.id);
    }
    assert.equal(h.app.store.db.prepare("SELECT count(*) AS n FROM launches WHERE status='uncertain'").get()?.n, 0);
  } finally { await h.close(); }
});
