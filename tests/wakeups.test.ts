import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { Store } from '../apps/coordinator/src/store.ts';
import { Wakeups, WakeupError, type WakeTarget } from '../apps/coordinator/src/wakeups.ts';
import { wakeupText } from '../packages/protocol/src/wakeups.ts';
import { parseWakeupDelay, parseWakeupTime, wakeupRemaining, wakeupTools } from '../packages/pi-extension/src/wakeups.ts';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { FakeAgent, harness, temp, until } from '../packages/test-fixtures/fakes.ts';

const DAY = 86_400_000;
function fixture() {
  const dir = temp(); const store = new Store(dir);
  store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)').run('machine/r/l', 'machine', 'r', 'l', JSON.stringify({ localId: 'l', cwd: '/work', state: 'idle', pending: false, name: 'acme quarterly review' }), 1, 'online');
  let clock = 1_000_000;
  const ends: string[] = []; const prompts: { session: string; text: string }[] = []; const commands = new Map<string, string>();
  let target: WakeTarget | undefined = { session: 'machine/r/l', runtime: 'r', machine: 'machine', localId: 'l', connected: true, ready: true, endSupported: true, seen: 1, name: 'acme quarterly review' };
  let resume: { status: string; reason?: string } = { status: 'accepted' }; let resumes = 0;
  // Dispatches land in the real command ledger, which is what the scheduler reads back.
  const record = (id: string, session: string, kind: string) => store.db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, session, 'r', 1, kind, '', 0, clock, clock + 60_000, 'accepted', id, 'admin');
  const wakeups = new Wakeups(store, {
    conversation: () => target,
    end: (session, id) => { ends.push(id); record(id, session, 'end'); return { status: 'accepted' }; },
    resume: () => { resumes++; return resume; },
    prompt: (session, id, _owner, text) => { prompts.push({ session, text }); record(id, session, 'prompt'); return { status: 'accepted' }; },
  }, 'admin', () => clock);
  return {
    dir, store, wakeups, ends, prompts,
    settle: (id: string, status: string) => { store.db.prepare('UPDATE commands SET status=? WHERE id=?').run(status, id); },
    command: (id: string) => (store.db.prepare('SELECT command FROM wakeups WHERE id=?').get(id) as { command: string }).command,
    get resumes() { return resumes; }, get clock() { return clock; },
    advance: (ms: number) => { clock += ms; },
    setTarget: (value: WakeTarget | undefined) => { target = value; },
    setResume: (value: { status: string; reason?: string }) => { resume = value; },
    status: (id: string) => (store.db.prepare('SELECT status FROM wakeups WHERE id=?').get(id) as { status: string }).status,
    reason: (id: string) => (store.db.prepare('SELECT reason FROM wakeups WHERE id=?').get(id) as { reason: string | null }).reason,
    close() { store.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

test('the wake-up tool only invites long waits or an explicit user request', () => {
  const tools: { name: string; description: string }[] = [];
  wakeupTools({ registerTool: (tool: { name: string; description: string }) => { tools.push(tool); } } as unknown as ExtensionAPI, () => undefined);
  const schedule = tools.find(tool => tool.name === 'schedule_wakeup');
  assert.ok(schedule);
  assert.match(schedule.description, /several hours/);
  assert.match(schedule.description, /explicitly asks/);
  assert.match(schedule.description, /cannot interact/);
});

test('wake-up durations and ISO times are parsed strictly', () => {
  assert.equal(parseWakeupDelay('3d'), 3 * DAY);
  assert.equal(parseWakeupDelay('1d12h'), DAY + 12 * 3_600_000);
  assert.equal(parseWakeupDelay(' 90M '), 90 * 60_000);
  assert.equal(parseWakeupDelay('2w'), 14 * DAY);
  assert.equal(parseWakeupDelay('3 days'), undefined);
  assert.equal(parseWakeupDelay('d'), undefined);
  assert.equal(parseWakeupDelay('3d4'), undefined);
  assert.equal(parseWakeupDelay('3d 4h'), undefined);
  assert.equal(parseWakeupDelay(''), undefined);
  assert.ok(parseWakeupTime('2030-01-02T03:04:05Z'));
  assert.equal(parseWakeupTime('soon'), undefined);
  assert.equal(wakeupRemaining(3 * DAY + 5 * 3_600_000), '3d 5h');
  assert.equal(wakeupRemaining(-5), 'due now');
  assert.equal(wakeupText({ note: '  ' }), 'Scheduled wake-up reached. Continue the task you suspended.');
  assert.equal(wakeupText({ note: ' Check for follow-ups. ' }), 'Check for follow-ups.');
});

test('a wake-up ends the idle session, resumes it at the due time and delivers the note once', () => {
  const f = fixture();
  try {
    const id = randomUUID(); const dueAt = f.clock + 3 * DAY;
    const created = f.wakeups.submit('machine/r/l', { id, dueAt, note: 'Check for follow-ups.' }, 'admin');
    assert.equal(created.wakeup.status, 'ending'); assert.equal(created.active.length, 1);
    assert.equal(created.active[0]!.dueAt, dueAt);
    f.wakeups.tick();
    assert.equal(f.ends.length, 1, 'the session is ended before the due time');
    assert.equal(f.status(id), 'ending');
    // A busy Pi refuses the end until it settles; the dispatch is retried rather than lost.
    f.settle(f.ends[0]!, 'rejected_busy'); f.wakeups.tick();
    f.wakeups.tick();
    assert.equal(f.ends.length, 2);
    f.settle(f.ends[1]!, 'invoked'); f.wakeups.tick();
    assert.equal(f.status(id), 'waiting');
    f.wakeups.tick(); assert.equal(f.resumes, 0, 'nothing resumes before the due time');
    f.advance(3 * DAY);
    f.setTarget(undefined);
    f.wakeups.tick();
    assert.equal(f.resumes, 1); assert.equal(f.status(id), 'resuming');
    // The relaunched conversation connects and is prompted once it is idle.
    f.setTarget({ session: 'machine/r2/l', runtime: 'r2', machine: 'machine', localId: 'l', connected: true, ready: false, endSupported: true, seen: 2, name: 'acme quarterly review' });
    f.wakeups.tick(); assert.equal(f.prompts.length, 0, 'a busy resumed session is not prompted');
    f.setTarget({ session: 'machine/r2/l', runtime: 'r2', machine: 'machine', localId: 'l', connected: true, ready: true, endSupported: true, seen: 3, name: 'acme quarterly review' });
    f.wakeups.tick();
    assert.equal(f.prompts.length, 1); assert.equal(f.prompts[0]!.text, 'Check for follow-ups.'); assert.equal(f.prompts[0]!.session, 'machine/r2/l');
    assert.equal(f.status(id), 'delivering');
    f.settle(f.command(id), 'invoked'); f.wakeups.tick();
    assert.equal(f.status(id), 'done');
    // A delivered wake-up is inert: further ticks neither resume nor prompt again.
    f.wakeups.tick();
    assert.equal(f.resumes, 1); assert.equal(f.prompts.length, 1);
  } finally { f.close(); }
});

test('a wake-up degrades when Pi cannot be ended, and re-prompting follows busy states', () => {
  const f = fixture();
  try {
    f.setTarget({ session: 'machine/r/l', runtime: 'r', machine: 'machine', localId: 'l', connected: true, ready: true, endSupported: false, seen: 1, name: 'CoC' });
    const id = randomUUID();
    f.wakeups.submit('machine/r/l', { id, dueAt: f.clock + DAY, note: 'Look again.' }, 'admin');
    f.wakeups.tick();
    assert.equal(f.ends.length, 0, 'no end is attempted when Pi cannot be ended');
    assert.equal(f.status(id), 'waiting');
    assert.match(f.reason(id)!, /cannot be ended remotely/);
    f.advance(2 * DAY);
    f.wakeups.tick();
    assert.equal(f.prompts.length, 1, 'the still-running session is prompted in place');
    assert.equal(f.resumes, 0);
    // The prompt is refused while the session is busy, then retried.
    f.settle(f.command(id), 'rejected_busy'); f.wakeups.tick();
    assert.equal(f.status(id), 'waiting');
    f.wakeups.tick();
    assert.equal(f.prompts.length, 2);
    f.settle(f.command(id), 'invoked'); f.wakeups.tick();
    assert.equal(f.status(id), 'done');
  } finally { f.close(); }
});

test('wake-ups survive a coordinator restart, refuse bad input, and cancel cleanly', () => {
  const f = fixture();
  try {
    assert.throws(() => f.wakeups.submit('missing', { id: randomUUID(), dueAt: f.clock + DAY }, 'admin'), WakeupError);
    assert.throws(() => f.wakeups.submit('machine/r/l', { id: randomUUID(), dueAt: f.clock - 1 }, 'admin'), WakeupError);
    assert.throws(() => f.wakeups.submit('machine/r/l', { id: randomUUID(), dueAt: f.clock + 400 * DAY }, 'admin'), WakeupError);
    const ids = Array.from({ length: 20 }, () => randomUUID());
    for (const id of ids) f.wakeups.submit('machine/r/l', { id, dueAt: f.clock + DAY, end: false }, 'admin');
    assert.throws(() => f.wakeups.submit('machine/r/l', { id: randomUUID(), dueAt: f.clock + DAY, end: false }, 'admin'), (error: unknown) => error instanceof WakeupError && error.status === 429);
    // Reopening the store keeps the queue: the coordinator owns scheduling, not the Pi process.
    const reopen = new Wakeups(new Store(f.dir), {
      conversation: () => undefined,
      end: () => ({ status: 'accepted' }),
      resume: () => ({ status: 'rejected_offline', reason: 'No client is connected on this machine.' }),
      prompt: () => ({ status: 'accepted' }),
    }, 'admin', () => f.clock + 2 * DAY);
    assert.equal(reopen.list().length, 20);
    reopen.tick();
    assert.equal(reopen.list()[0]!.status, 'waiting');
    assert.match(reopen.list()[0]!.reason!, /No client is connected/);
    assert.deepEqual(f.wakeups.cancel('machine/r/l', { all: true }, 'admin').cancelled.sort(), [...ids].sort());
    assert.equal(f.wakeups.activeFor('machine/r/l').length, 0);
    assert.throws(() => f.wakeups.cancel('machine/r/l', { ids: [randomUUID()] }, 'admin'), WakeupError);
  } finally { f.close(); }
});

test('a restarted host lists and cancels the wake-ups its conversation filed before', () => {
  const f = fixture();
  try {
    const kept = randomUUID(), dropped = randomUUID(), retried = randomUUID();
    f.wakeups.submit('machine/r/l', { id: kept, dueAt: f.clock + DAY, end: false }, 'admin');
    f.wakeups.submit('machine/r/l', { id: dropped, dueAt: f.clock + DAY, end: false }, 'admin');
    // The host restarts with a new runtime; the conversation (machine and localId) stays the same.
    f.store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)').run('machine/r2/l', 'machine', 'r2', 'l', JSON.stringify({ localId: 'l', cwd: '/work', state: 'idle', pending: false }), 2, 'online');
    f.store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)').run('machine/r3/other', 'machine', 'r3', 'other', JSON.stringify({ localId: 'other', cwd: '/work', state: 'idle', pending: false }), 3, 'online');
    assert.deepEqual(f.wakeups.activeFor('machine/r2/l').map(row => row.id).sort(), [kept, dropped].sort());
    // A retried submit from the new runtime is the same wake-up, not a conflict.
    assert.equal(f.wakeups.submit('machine/r2/l', { id: kept, dueAt: f.clock + DAY, end: false }, 'admin').wakeup.id, kept);
    // Another conversation sees none of them and cannot cancel them.
    assert.equal(f.wakeups.activeFor('machine/r3/other').length, 0);
    assert.throws(() => f.wakeups.cancel('machine/r3/other', { ids: [kept] }, 'admin'), WakeupError);
    assert.throws(() => f.wakeups.submit('machine/r3/other', { id: kept, dueAt: f.clock + DAY, end: false }, 'admin'), WakeupError);
    assert.deepEqual(f.wakeups.cancel('machine/r2/l', { ids: [dropped] }, 'admin').cancelled, [dropped]);
    f.wakeups.submit('machine/r2/l', { id: retried, dueAt: f.clock + 2 * DAY, end: false }, 'admin');
    assert.deepEqual(f.wakeups.activeFor('machine/r/l').map(row => row.id).sort(), [kept, retried].sort());
    // The cancelled wake-up never fires; the kept one still does.
    f.setTarget({ session: 'machine/r2/l', runtime: 'r2', machine: 'machine', localId: 'l', connected: true, ready: true, endSupported: true, seen: 4, name: 'acme quarterly review' });
    f.advance(DAY + 1); f.wakeups.tick();
    assert.equal(f.status(dropped), 'cancelled');
    assert.equal(f.prompts.length, 1); assert.equal(f.prompts[0]!.session, 'machine/r2/l');
    assert.equal(f.status(kept), 'delivering');
  } finally { f.close(); }
});
test('a connected session files and cancels wake-ups through the coordinator', async () => {
  const h = await harness();
  const config = await h.enroll(); const agent = new FakeAgent(config, randomUUID(), { wakeups: true, advancedControls: true, content: false });
  try {
    await until(() => h.app.inventory().sessions.length === 1); await h.login();
    const id = randomUUID(); const dueAt = Date.now() + 3 * DAY;
    agent.send({ v: 1, type: 'wakeup_request', id, dueAt, note: 'Check for follow-ups.', end: false });
    await until(() => agent.wakeupReplies.length === 1);
    const reply = agent.wakeupReplies[0];
    assert.equal(reply.id, id); assert.equal(reply.wakeup.status, 'waiting'); assert.equal(reply.wakeup.end, false);
    assert.equal(reply.wakeup.note, 'Check for follow-ups.'); assert.equal(reply.active.length, 1);
    assert.equal((h.app.inventory() as { wakeups: { id: string }[] }).wakeups.length, 1);
    agent.send({ v: 1, type: 'wakeup_cancel_request', id: randomUUID(), all: true });
    await until(() => agent.wakeupReplies.length === 2);
    assert.deepEqual(agent.wakeupReplies[1].cancelled, [id]);
    assert.equal((h.app.inventory() as { wakeups: unknown[] }).wakeups.length, 0, 'the inventory ships only wake-ups that can still fire');
    assert.equal(agent.commands.length, 0, 'the coordinator sent no control for end:false');
    assert.equal((h.app.store.db.prepare('SELECT status FROM wakeups WHERE id=?').get(id) as { status: string }).status, 'cancelled');
  } finally { agent.close(); await h.close(); }
});

test('a suspended session is relaunched on its machine and woken with the recorded note', async () => {
  const h = await harness(300, { launchSessions: true });
  const config = await h.enroll();
  const session = new FakeAgent(config, randomUUID(), { wakeups: true, advancedControls: true, lifecycle: { detach: true, end: true } });
  session.summary = { localId: 'coc-session', cwd: '/full/workspace', state: 'idle', pending: false, name: 'acme quarterly review' };
  const broker = new FakeAgent(config, randomUUID(), { resumeSessions: true, launchSessions: true, descriptiveTmux: true, advancedControls: true });
  broker.summary = { localId: 'broker', cwd: '/full/workspace', state: 'idle', pending: false, name: 'launcher' };
  try {
    await until(() => h.app.inventory().sessions.length === 2);
    const id = randomUUID();
    session.send({ v: 1, type: 'wakeup_request', id, dueAt: Date.now() + 1_500, note: 'Check for follow-ups.', end: true });
    await until(() => session.wakeupReplies.length === 1);
    assert.equal(session.wakeupReplies[0].wakeup.end, true);
    // The coordinator ends the idle session, then relaunches it from the broker on the same machine.
    await until(() => session.commands.some(command => command.control.kind === 'end'));
    const end = session.commands.find(command => command.control.kind === 'end')!; session.result(end); session.close();
    await until(() => broker.commands.some(command => command.control.kind === 'resume_session'), 6_000);
    const resume = broker.commands.find(command => command.control.kind === 'resume_session')!;
    const control = resume.control;
    assert.equal(control.kind, 'resume_session');
    if (control.kind !== 'resume_session') throw new Error('unreachable');
    assert.equal(control.targetId, 'coc-session'); assert.equal(control.cwd, '/full/workspace');
    broker.result(resume);
    // The relaunched Pi registers as the same conversation and receives the note as its waking prompt.
    const relaunched = new FakeAgent(config, randomUUID(), { wakeups: true, advancedControls: true });
    relaunched.summary = { localId: 'coc-session', cwd: '/full/workspace', state: 'idle', pending: false, name: 'acme quarterly review' };
    await until(() => relaunched.commands.some(command => command.control.kind === 'prompt'), 6_000);
    const prompt = relaunched.commands.find(command => command.control.kind === 'prompt')!;
    assert.equal(prompt.control.kind, 'prompt');
    if (prompt.control.kind !== 'prompt') throw new Error('unreachable');
    assert.equal(prompt.control.text, 'Check for follow-ups.');
    relaunched.result(prompt);
    await until(() => (h.app.store.db.prepare('SELECT status FROM wakeups WHERE id=?').get(id) as { status: string }).status === 'done');
    relaunched.close();
  } finally { session.close(); broker.close(); await h.close(); }
});

const HOUR = 3_600_000;
test('a repeating wake-up keeps one row and re-arms after each delivered run until its runs are used up', () => {
  const f = fixture();
  try {
    const id = randomUUID(), first = f.clock + HOUR;
    const created = f.wakeups.submit('machine/r/l', { id, dueAt: first, note: 'Check the pull requests.', end: false, repeat: { everyMs: 6 * HOUR, count: 3 } }, 'admin');
    assert.deepEqual(created.wakeup.repeat, { everyMs: 6 * HOUR, runs: 0, left: 3 });
    f.advance(HOUR); f.wakeups.tick();
    assert.equal(f.prompts.length, 1); assert.equal(f.status(id), 'delivering');
    f.settle(f.command(id), 'invoked'); f.wakeups.tick();
    let row = f.wakeups.active()[0]!;
    assert.equal(f.wakeups.list().length, 1);
    assert.deepEqual([row.id, row.status, row.dueAt, row.repeat], [id, 'waiting', first + 6 * HOUR, { everyMs: 6 * HOUR, runs: 1, left: 2 }]);
    f.wakeups.tick(); assert.equal(f.prompts.length, 1, 'nothing runs before the next due time');
    // A run refused by a busy session is retried and does not use up a run.
    f.advance(6 * HOUR); f.wakeups.tick();
    f.settle(f.command(id), 'rejected_busy'); f.wakeups.tick(); f.wakeups.tick();
    assert.equal(f.prompts.length, 3); assert.deepEqual(f.wakeups.active()[0]!.repeat, { everyMs: 6 * HOUR, runs: 1, left: 2 });
    assert.equal(f.prompts[2].text, 'Check the pull requests.');
    // Delivery confirmed 20 hours late: the runs missed meanwhile are not replayed, the schedule keeps its grid and the next prompt reports them.
    f.advance(20 * HOUR); f.settle(f.command(id), 'invoked'); f.wakeups.tick();
    row = f.wakeups.active()[0]!;
    assert.deepEqual([row.status, row.dueAt, row.repeat], ['waiting', first + 30 * HOUR, { everyMs: 6 * HOUR, runs: 2, left: 1 }]);
    f.advance(4 * HOUR); f.wakeups.tick();
    assert.equal(f.prompts.length, 4);
    assert.match(f.prompts[3].text, /^\[Starchoir wake-up\] 3 earlier runs of this repeating wake-up were missed[^]*\n\nCheck the pull requests\.$/);
    f.settle(f.command(id), 'invoked'); f.wakeups.tick();
    assert.equal(f.status(id), 'done'); assert.equal(f.wakeups.active().length, 0);
    assert.deepEqual(f.wakeups.list()[0]!.repeat, { everyMs: 6 * HOUR, runs: 3 });
    f.advance(DAY); f.wakeups.tick(); assert.equal(f.prompts.length, 4);
  } finally { f.close(); }
});

test('a repeating wake-up ends the session again each cycle, stops at its end time and cancels as one row', () => {
  const f = fixture();
  try {
    const id = randomUUID(), first = f.clock + HOUR;
    assert.throws(() => f.wakeups.submit('machine/r/l', { id: randomUUID(), dueAt: first, repeat: { everyMs: DAY, until: first - 1 } }, 'admin'), WakeupError);
    f.wakeups.submit('machine/r/l', { id, dueAt: first, repeat: { everyMs: DAY } }, 'admin');
    f.wakeups.tick(); f.settle(f.ends[0]!, 'invoked'); f.wakeups.tick();
    f.advance(HOUR); f.setTarget(undefined); f.wakeups.tick();
    assert.equal(f.status(id), 'resuming');
    const resumed: WakeTarget = { session: 'machine/r2/l', runtime: 'r2', machine: 'machine', localId: 'l', connected: true, ready: true, endSupported: true, seen: 2, name: 'CoC' };
    f.setTarget(resumed); f.wakeups.tick();
    f.settle(f.command(id), 'invoked'); f.wakeups.tick();
    // Re-armed against the relaunched runtime, so the next end goes to the session that is running now.
    const stored = f.store.db.prepare('SELECT status,dueAt,session,runtime FROM wakeups WHERE id=?').get(id);
    assert.deepEqual({ ...stored }, { status: 'ending', dueAt: first + DAY, session: 'machine/r2/l', runtime: 'r2' });
    f.wakeups.tick(); assert.equal(f.ends.length, 2);
    assert.deepEqual(f.wakeups.cancelAny([id], 'admin'), [id]);
    assert.equal(f.wakeups.active().length, 0);
    f.advance(2 * DAY); f.wakeups.tick(); assert.equal(f.prompts.length, 1, 'a cancelled series never runs again');
    // No run is scheduled past the end time.
    const bounded = randomUUID(), start = f.clock + HOUR;
    f.wakeups.submit('machine/r/l', { id: bounded, dueAt: start, end: false, repeat: { everyMs: DAY, until: start + DAY - 1 } }, 'admin');
    f.advance(HOUR); f.wakeups.tick(); f.settle(f.command(bounded), 'invoked'); f.wakeups.tick();
    assert.equal(f.status(bounded), 'done');
  } finally { f.close(); }
});

test('repeating wake-ups reach only agents that announced support for them', async () => {
  const h = await harness();
  const config = await h.enroll();
  const current = new FakeAgent(config, randomUUID(), { wakeups: true, wakeupRepeat: true, advancedControls: true, content: false });
  const older = new FakeAgent(config, randomUUID(), { wakeups: true, advancedControls: true, content: false });
  try {
    await until(() => current.registered && older.registered);
    older.send({ v: 1, type: 'wakeup_request', id: randomUUID(), dueAt: Date.now() + HOUR, end: false, repeat: { everyMs: HOUR } });
    await until(() => older.wakeupReplies.length === 1);
    assert.equal(older.wakeupReplies[0].error, 'invalid'); assert.equal(older.wakeupReplies[0].wakeup, null);
    const id = randomUUID();
    current.send({ v: 1, type: 'wakeup_request', id, dueAt: Date.now() + HOUR, end: false, repeat: { everyMs: HOUR, count: 2 } });
    await until(() => current.wakeupReplies.length === 1);
    assert.deepEqual(current.wakeupReplies[0].wakeup.repeat, { everyMs: HOUR, runs: 0, left: 2 });
    // Both agents are the same conversation; the older one lists the wake-up without the field it would reject.
    older.send({ v: 1, type: 'wakeup_cancel_request', id: randomUUID() });
    await until(() => older.wakeupReplies.length === 2);
    assert.deepEqual(older.wakeupReplies[1].active.map((row: { id: string; repeat?: unknown }) => [row.id, row.repeat]), [[id, undefined]]);
  } finally { current.close(); older.close(); await h.close(); }
});

test('a repeating wake-up delivered late reports the runs that fell due meanwhile, once', () => {
  const f = fixture();
  try {
    const id = randomUUID(), first = f.clock + HOUR;
    f.wakeups.submit('machine/r/l', { id, dueAt: first, end: false, repeat: { everyMs: 60_000 } }, 'admin');
    f.setTarget({ session: 'machine/r/l', runtime: 'r', machine: 'machine', localId: 'l', connected: true, endSupported: true, seen: 1, name: 'acme quarterly review', ready: false }); f.advance(HOUR + 150_000); f.wakeups.tick(); assert.equal(f.prompts.length, 0);
    f.setTarget({ session: 'machine/r/l', runtime: 'r', machine: 'machine', localId: 'l', connected: true, endSupported: true, seen: 1, name: 'acme quarterly review', ready: true }); f.wakeups.tick();
    assert.match(f.prompts[0].text, /^\[Starchoir wake-up\] 2 earlier runs/);
    f.settle(f.command(id), 'invoked'); f.wakeups.tick();
    f.advance(60_000); f.wakeups.tick();
    assert.equal(f.prompts[1].text, 'Scheduled wake-up reached. Continue the task you suspended.');
  } finally { f.close(); }
});
