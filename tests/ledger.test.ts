import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Ledger } from '../packages/pi-extension/src/ledger.ts';
import { type Command } from '../packages/protocol/src/index.ts';
import { temp } from '../packages/test-fixtures/fakes.ts';
const make = (runtime: string, seq = 1): Command => { const now = Date.now(); return { v: 1, type: 'command', id: randomUUID(), runtime, localId: 'same', seq, issuedAt: now, expiresAt: now + 30000, control: { kind: 'prompt', text: 'never persist this prompt' } }; };
test('ledger persists intent, replays original outcome and fails closed after eviction', () => {
  const dir = temp(); let ledger = new Ledger(dir, 2); const runtime = randomUUID(); let calls = 0;
  const invoke = () => { calls++; return 'invoked' as const; };
  const first = make(runtime);
  assert.equal(ledger.execute(first, runtime, 'same', invoke), 'invoked');
  assert.equal(ledger.execute(first, runtime, 'same', invoke), 'invoked');
  ledger.close(); ledger = new Ledger(dir, 2);
  assert.equal(ledger.execute(first, runtime, 'same', invoke), 'invoked'); assert.equal(calls, 1);
  assert.equal(ledger.execute({ ...first, control: { kind: 'abort' } }, runtime, 'same', invoke), 'rejected_replay');
  const second = make(runtime, 2); ledger.execute(second, runtime, 'same', invoke);
  ledger.execute(make(runtime, 3), runtime, 'same', invoke);
  assert.equal(ledger.execute(first, runtime, 'same', invoke), 'rejected_replay'); assert.equal(calls, 3);
  assert.equal(ledger.execute(make(runtime, 4), randomUUID(), 'same', invoke), 'rejected_scope');
  assert.equal(ledger.execute(make(runtime, 4), runtime, 'different', invoke), 'rejected_scope');
  assert.equal(ledger.execute({ ...make(runtime, 4), expiresAt: 1 }, runtime, 'same', invoke), 'rejected_expired');
  assert.equal(ledger.execute({ ...make(runtime, 4), expiresAt: Date.now() + 60000 }, runtime, 'same', invoke), 'rejected_expired');
  assert.equal((statSync(join(dir, 'ledger.sqlite')).mode & 0o777), 0o600);
  assert.equal((statSync(join(dir, 'ledger.sqlite-wal')).mode & 0o777), 0o600);
  assert.equal(JSON.stringify(ledger.db.prepare('SELECT * FROM ledger').all()).includes('never persist'), false);
  ledger.close(); rmSync(dir, { recursive: true });
});
test('new runtimes can execute after more than 1000 recent runtimes without evicting replay protection', () => {
  const dir = temp(); const ledger = new Ledger(dir); const now = Date.now();
  try {
    const insert = ledger.db.prepare('INSERT INTO runtimes VALUES (?,?,?)');
    ledger.db.exec('BEGIN');
    for (let i = 0; i < 1000; i++) insert.run(`old-${i}`, 1, now);
    ledger.db.exec('COMMIT');
    const runtime = randomUUID(); const frame = make(runtime);
    assert.equal(ledger.execute(frame, runtime, 'same', () => 'invoked'), 'invoked');
    assert.equal((ledger.db.prepare('SELECT count(*) AS n FROM runtimes').get() as { n: number }).n, 1001);
    assert.equal(ledger.execute(make('old-0'), 'old-0', 'same', () => 'invoked'), 'rejected_replay');
  } finally { ledger.close(); rmSync(dir, { recursive: true }); }
});
test('crash-uncertain pre-invocation intent never re-executes', () => {
  const dir = temp(); let ledger = new Ledger(dir); const runtime = randomUUID(); const frame = make(runtime); let calls = 0;
  ledger.execute(frame, runtime, 'same', () => { calls++; return 'invoked'; });
  // Simulate process death after durable intent but before result persistence.
  ledger.db.prepare('UPDATE ledger SET outcome=NULL').run(); ledger.close(); ledger = new Ledger(dir);
  assert.equal(ledger.execute(frame, runtime, 'same', () => { calls++; return 'invoked'; }), 'uncertain');
  assert.equal(calls, 1); ledger.close(); rmSync(dir, { recursive: true });
});

test('held peer inputs survive restart and eviction, but an interrupted handoff is never repeated', () => {
  const dir = temp(), runtime = randomUUID(), machine = randomUUID();
  let ledger = new Ledger(dir, 1);
  const recipient = { machine, runtime, localId: 'same', session: `${machine}/${runtime}/same`, name: 'Target' };
  const makePeer = (seq: number): Command => {
    const frame = make(runtime, seq);
    return { ...frame, control: { kind: 'follow_up', text: `held ${seq}` }, peer: { id: frame.id, threadId: frame.id, recipient,
      sender: { ...recipient, localId: 'sender', session: `${machine}/${runtime}/sender`, name: 'Sender' } } };
  };
  const first = makePeer(1), second = makePeer(2), third = makePeer(3);
  const calls: string[] = [];
  const invoke = (frame: Command) => { calls.push(frame.id); return 'invoked' as const; };
  try {
    for (const frame of [first, second, third]) assert.equal(ledger.holdPeer(frame, runtime, 'same'), undefined);
    assert.equal(ledger.holdPeer(first, runtime, 'same'), 'uncertain');
    assert.equal(ledger.holdPeer(make(runtime, 4), runtime, 'same'), 'rejected_scope');
    ledger.db.prepare('UPDATE held_peers SET started=1 WHERE id=?').run(second.id);
    ledger.close(); ledger = new Ledger(dir);
    assert.equal(ledger.deliverHeldPeer(first, machine, 'other', invoke), null);
    assert.equal(ledger.deliverHeldPeer(first, randomUUID(), 'same', invoke), null);
    assert.equal(ledger.deliverHeldPeer({ ...first, seq: 4 }, machine, 'same', invoke), null);
    assert.equal(ledger.deliverHeldPeer(first, machine, 'same', invoke), 'invoked');
    assert.equal(ledger.deliverHeldPeer(second, machine, 'same', invoke), null);
    assert.equal(ledger.deliverHeldPeer(third, machine, 'same', () => { throw Error('interrupted'); }), 'uncertain');
    ledger.close(); ledger = new Ledger(dir);
    assert.equal(ledger.deliverHeldPeer(first, machine, 'same', invoke), 'invoked');
    assert.equal(ledger.deliverHeldPeer(second, machine, 'same', invoke), null);
    assert.equal(ledger.deliverHeldPeer(third, machine, 'same', invoke), 'uncertain');
    assert.deepEqual(calls, [first.id]);
    assert.equal(ledger.db.prepare('SELECT frame FROM held_peers WHERE id=?').get(first.id), undefined);
  } finally { ledger.close(); rmSync(dir, { recursive: true, force: true }); }
});

async function ledgerProcess(dir: string, mode: string) {
  const { fork } = await import('node:child_process');
  const child = fork(new URL('../packages/test-fixtures/ledger-process.mjs', import.meta.url), [dir, mode], { execArgv: ['--import', 'tsx'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  const messages: { phase: string; runtime?: string; first?: string; duplicate?: string; calls?: number; message?: string }[] = [];
  let stderr = '';
  child.stderr!.on('data', data => { stderr += data; });
  child.on('message', message => messages.push(message as typeof messages[number]));
  const exited = new Promise<number | null>(resolve => child.on('exit', resolve));
  return { child, messages, exited, get stderr() { return stderr; } };
}

test('coordinated processes safely create and initialize one new ledger without losing either runtime', async () => {
  const { writeFileSync } = await import('node:fs');
  const { until } = await import('../packages/test-fixtures/fakes.ts');
  const dir = temp();
  const children = await Promise.all([ledgerProcess(dir, 'create-barrier'), ledgerProcess(dir, 'create-barrier')]);
  try {
    await until(() => children.every(c => c.messages.some(m => m.phase === 'create-ready')), 10000);
    writeFileSync(join(dir, 'release-create'), '', { mode: 0o600 });
    await until(() => children.every(c => c.messages.some(m => m.phase === 'done' || m.phase === 'failed')), 10000);
    for (const child of children) {
      assert.equal(await child.exited, 0, JSON.stringify(child.messages) + child.stderr);
      const done = child.messages.find(m => m.phase === 'done')!;
      assert.equal(done.first, 'invoked'); assert.equal(done.duplicate, 'invoked'); assert.equal(done.calls, 1);
    }
    const ledger = new Ledger(dir);
    try {
      assert.equal(ledger.db.prepare('SELECT * FROM runtimes').all().length, 2);
      assert.equal(ledger.db.prepare('SELECT * FROM ledger').all().length, 2);
      assert.equal(statSync(join(dir, 'ledger.sqlite')).mode & 0o777, 0o600);
      assert.equal(statSync(join(dir, 'ledger.sqlite-wal')).mode & 0o777, 0o600);
    } finally { ledger.close(); }
  } finally { for (const child of children) child.child.kill(); await Promise.all(children.map(c => c.exited)); rmSync(dir, { recursive: true, force: true }); }
});

test('ledger initialization waits for another process holding the initial SQLite write lock', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { writePrivate } = await import('../packages/protocol/src/local.ts');
  const { until } = await import('../packages/test-fixtures/fakes.ts');
  const dir = temp(); const file = join(dir, 'ledger.sqlite'); writePrivate(file, '', true);
  const blocker = new DatabaseSync(file);
  blocker.exec('CREATE TABLE startup_lock(id INTEGER); BEGIN EXCLUSIVE');
  const child = await ledgerProcess(dir, 'locked-initialization');
  let locked = true;
  try {
    await until(() => child.messages.some(m => m.phase === 'initializing'), 10000);
    // The child has begun startup while this process still owns an exclusive rollback-mode lock.
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(child.messages.some(m => m.phase === 'done' || m.phase === 'failed'), false);
    blocker.exec('COMMIT'); locked = false;
    await until(() => child.messages.some(m => m.phase === 'done' || m.phase === 'failed'), 10000);
    assert.equal(await child.exited, 0, JSON.stringify(child.messages) + child.stderr);
    assert.equal(child.messages.find(m => m.phase === 'done')?.calls, 1);
  } finally {
    if (locked) blocker.exec('ROLLBACK'); blocker.close(); child.child.kill(); await child.exited;
    rmSync(dir, { recursive: true, force: true });
  }
});
