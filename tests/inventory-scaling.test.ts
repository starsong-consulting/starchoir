import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';

test('background inventory polling cannot exhaust the control and login rate budget', async () => {
  const h = await harness();
  try { for (let n = 0; n < 605; n++) assert.equal((await h.request('/api/inventory')).status, 401); await h.login(); assert.equal((await h.request('/api/inventory')).status, 200); }
  finally { await h.close(); }
});

test('inventory reuses validated metadata across historical runtimes and repeated polls', async () => {
  const h = await harness(); const config = await h.enroll(); const db = h.app.store.db; const insert = db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)');
  try {
    for (let i = 0; i < 10; i++) { const localId = `conversation-${i}`; h.app.store.saveLineage(`${config.machine}/${localId}`, JSON.stringify([{ at: i + 1, row: { id: randomUUID(), kind: 'message', role: 'assistant', state: 'complete', text: 'x'.repeat(5000), truncated: false } }])); for (let n = 0; n < 30; n++) { const runtime = randomUUID(); insert.run(`${config.machine}/${runtime}/${localId}`, config.machine, runtime, localId, JSON.stringify({ localId, cwd: '/fixture', state: 'idle', pending: false }), Date.now(), 'offline'); } }
    const original = h.app.store.loadLineage.bind(h.app.store); let loads = 0; h.app.store.loadLineage = lineage => { loads++; return original(lineage); };
    const first = h.app.inventory(); assert.equal(first.sessions.length, 300); assert.equal(first.sessions.filter(row => row.content?.rowCount === 1).length, 300); assert.equal(loads, 10);
    h.app.inventory(); assert.equal(loads, 10);
    h.app.store.saveLineage(`${config.machine}/conversation-0`, JSON.stringify([{ at: 9, row: { id: randomUUID(), kind: 'message', role: 'assistant', state: 'complete', text: 'new', truncated: false } }]));
    const next = h.app.inventory(); assert.equal(loads, 11); assert.equal(next.sessions.filter(row => row.localId === 'conversation-0' && row.content?.since === 9).length, 30);
  } finally { await h.close(); }
});

test('inventory batches resume eligibility across sessions without changing live-conversation safety', async () => {
  const h = await harness(1000, { launchSessions: true }); const config = await h.enroll(); const agents = Array.from({ length: 4 }, () => new FakeAgent(config, randomUUID(), { resumeSessions: true, launchSessions: true }));
  try {
    await until(() => agents.every(agent => agent.registered)); const db = h.app.store.db; const insert = db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)');
    for (let i = 0; i < 150; i++) { const localId = `offline-${i}`; const runtime = randomUUID(); insert.run(`${config.machine}/${runtime}/${localId}`, config.machine, runtime, localId, JSON.stringify({ localId, cwd: '/fixture', state: 'idle', pending: false }), Date.now(), 'offline'); }
    // Synchronous fixture writes can outlast the heartbeat window on slow disks.
    const diskTimes = () => agents.map(agent => db.prepare('SELECT lastSeen FROM sessions WHERE runtime=?').get(agent.runtime)?.lastSeen);
    const before = diskTimes(); const refreshedAt = Date.now(); for (const agent of agents) agent.beat();
    await until(() => { const rows=h.app.inventory().sessions; return agents.every(agent => rows.some(row=>row.runtime===agent.runtime && row.lastSeen>=refreshedAt)); });
    assert.deepEqual(diskTimes(), before);
    const original = db.prepare; let liveLookups = 0; let perRowLookups = 0;
    db.prepare = function (this: typeof db, ...args: Parameters<typeof original>) { if (args[0] === 'SELECT localId FROM sessions WHERE id=?') liveLookups++; if (['SELECT * FROM sessions WHERE id=?', 'SELECT entry FROM session_recency WHERE machine=? AND localId=?'].includes(args[0])) perRowLookups++; return original.apply(this, args); } as typeof original;
    let inventory: ReturnType<typeof h.app.inventory>; try { inventory = h.app.inventory(); } finally { db.prepare = original; }
    assert.equal(inventory.sessions.length, 154); assert.equal(liveLookups, 0); assert.equal(perRowLookups, 0);
    const live = inventory.sessions.filter(row => row.status === 'online'); assert.equal(live.length, 4); assert.ok(live.every(row => !row.resumable && row.resumeUnavailable === 'This conversation already has a connected Pi process.'));
    const offline = inventory.sessions.filter(row => row.status === 'offline'); assert.equal(offline.length, 150); assert.ok(offline.every(row => row.resumable && row.resumeUnavailable === undefined));
  } finally { for (const agent of agents) agent.close(); await h.close(); }
});
