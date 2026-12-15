import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';
import { sessionKey } from '../packages/protocol/src/index.ts';

test('peer recovery requests only outstanding routes for the same machine and conversation, in order', async () => {
  const h = await harness(), config = await h.enroll();
  const runtime = randomUUID(), localId = 'same/session', old = sessionKey(config.machine, runtime, localId);
  const db = h.app.store.db, at = Date.now();
  const insert = (session: string, seq: number, status: string, peer = true) => {
    const id = randomUUID();
    db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, session, runtime, seq, 'follow_up', 'hash', 1, at, at + 30000, status, 'request', 'fixture');
    if (peer) db.prepare('INSERT INTO peer_routes VALUES (?,?,?,?,?)').run(id, 'source', session, id, null);
    return id;
  };
  const requested: string[] = [];
  const client = new AgentClient({ config, runtime: randomUUID(), peers: true, messageChannels: true,
    summary: () => ({ localId, cwd: '/fixture', state: 'idle', pending: false }), status: () => {}, execute: () => 'failed',
    resumePeer: async ref => { requested.push(ref.id); return ref.seq === 1 ? null : 'invoked'; } });
  try {
    await h.login(); await h.request('/api/peer-machines', { machine: config.machine, enabled: true });
    const expected = Array.from({ length: 22 }, (_, i) => insert(old, i + 1, i === 21 ? 'unconfirmed' : 'uncertain'));
    const other = [insert(sessionKey(randomUUID(), runtime, localId), 23, 'uncertain'), insert(sessionKey(config.machine, runtime, 'other'), 24, 'uncertain'),
      insert(old, 25, 'uncertain', false), insert(old, 26, 'rejected_busy'), insert(old, 27, 'invoked')];
    const status = (id: string) => (db.prepare('SELECT status FROM commands WHERE id=?').get(id) as { status: string }).status;
    client.start();
    await until(() => status(expected.at(-1)!) === 'invoked');
    assert.deepEqual(requested, expected);
    assert.equal(status(expected[0]), 'uncertain');
    assert.ok(expected.slice(1).every(id => status(id) === 'invoked'));
    assert.deepEqual(other.map(status), ['uncertain', 'uncertain', 'uncertain', 'rejected_busy', 'invoked']);
  } finally { client.stop(); await h.close(); }
});
