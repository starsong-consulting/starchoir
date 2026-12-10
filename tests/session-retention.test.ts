import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { Store } from '../apps/coordinator/src/store.ts';
import { temp } from '../packages/test-fixtures/fakes.ts';

test('inventory retention expires offline records by age, not record count or live session age', () => {
  const dir = temp(); const store = new Store(dir); const now = Date.now();
  try {
    const insert = store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)');
    store.transaction(() => {
      for (let i = 0; i < 1500; i++) insert.run(`recent-${i}`, 'machine', `runtime-${i}`, `conversation-${i}`, '{}', now, 'offline');
      const expired = now - 31 * 86400_000;
      insert.run('expired', 'machine', 'expired-runtime', 'expired-conversation', '{}', expired, 'offline');
      insert.run('live', 'machine', 'live-runtime', 'live-conversation', '{}', expired, 'online');
    });
    store.prune(now);
    assert.equal(store.count('sessions'), 1501);
    assert.equal(store.db.prepare('SELECT id FROM sessions WHERE id=?').get('expired'), undefined);
    assert.ok(store.db.prepare('SELECT id FROM sessions WHERE id=?').get('recent-0'));
    assert.ok(store.db.prepare('SELECT id FROM sessions WHERE id=?').get('live'));
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
