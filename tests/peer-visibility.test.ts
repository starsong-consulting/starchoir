import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { sessionKey } from '../packages/protocol/src/index.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';

async function setup() {
  const h = await harness(1000);
  const clients: AgentClient[] = [];
  const machine = await h.enroll(); await h.login();
  await h.request('/api/peer-machines', { machine: machine.machine, enabled: true });
  async function connect(localId: string, name = `Example ${localId}`) {
    let connected = false; const runtime = randomUUID();
    const client = new AgentClient({ config: machine, runtime, peers: true, messageChannels: true, summary: () => ({ localId, cwd: '/example', name, state: 'idle', pending: false }), execute: () => 'invoked', status: status => { connected = status.startsWith('connected'); } });
    clients.push(client); client.start(); await until(() => connected);
    return { client, runtime, localId, session: sessionKey(machine.machine, runtime, localId), machine: machine.machine };
  }
  return { h, machine, connect, async close() { for (const client of clients) client.stop(); await h.close(); } };
}

test('search_sessions pages through every match with offset and nextOffset', async () => {
  const s = await setup();
  try {
    const source = await s.connect('source', 'Caller');
    await Promise.all(Array.from({ length: 25 }, (_, i) => s.connect(`hit-${i}`, `Paging target ${i}`)));
    const seen: string[] = []; let offset: number | undefined = 0; let pages = 0;
    while (offset !== undefined) {
      const page = await source.client.peer({ method: 'search', query: 'paging target', limit: 10, offset });
      assert.equal(page.kind, 'search'); if (page.kind !== 'search') throw new Error('search');
      seen.push(...page.entries.map(entry => entry.localId)); offset = page.nextOffset; pages++;
    }
    assert.equal(pages, 3);
    assert.equal(new Set(seen).size, 25);
  } finally { await s.close(); }
});

test('a thread family sees and messages its members in other workspaces; workspace-hidden sessions are counted', async () => {
  const s = await setup();
  try {
    const parent = await s.connect('parent', 'Sunfield');
    const thread = await s.connect('claude:' + randomUUID(), 'Design Refresh');
    const sibling = await s.connect('sibling', 'Design Sibling');
    const stranger = await s.connect('stranger', 'Design Stranger');
    const db = s.h.app.store.db;
    for (const child of [thread, sibling]) db.prepare('INSERT INTO threads(machine,localId,parentMachine,parentLocalId,created) VALUES (?,?,?,?,?)').run(child.machine, child.localId, parent.machine, parent.localId, Date.now());
    const { created } = await (await s.h.request('/api/workspaces', { action: 'create', name: 'acme' })).json();
    for (const row of [thread, stranger]) assert.equal((await s.h.request('/api/workspaces', { action: 'assign', session: row.session, workspaceId: created.id, previous: 'default' })).status, 200);

    const sessions = await parent.client.peer({ method: 'sessions', offset: 0 });
    if (sessions.kind !== 'sessions') throw new Error('sessions');
    assert.deepEqual(sessions.entries.map(row => row.localId).sort(), [sibling.localId, thread.localId].sort());
    assert.equal(sessions.hiddenByWorkspace, 1);
    const found = await parent.client.peer({ method: 'search', query: 'design', limit: 10, offset: 0 });
    if (found.kind !== 'search') throw new Error('search');
    assert.deepEqual(found.entries.map(row => row.localId).sort(), [sibling.localId, thread.localId].sort());
    assert.equal(found.hiddenByWorkspace, 1);
    assert.equal((await parent.client.peer({ method: 'dashboard', action: 'open', localId: stranger.localId })).kind, 'error');

    const send = (to: typeof thread) => ({ method: 'send' as const, id: randomUUID(), session: to.session, runtime: to.runtime, localId: to.localId, mode: 'follow_up' as const, text: 'hello', requestedAt: Date.now() });
    const accepted = (result: Awaited<ReturnType<AgentClient['peer']>>) => result.kind === 'message' && ['accepted', 'invoked'].includes(result.status);
    assert.ok(accepted(await sibling.client.peer(send(thread))), 'siblings across workspaces');
    assert.ok(accepted(await thread.client.peer(send(parent))), 'child to parent');
    const outside = await parent.client.peer(send(stranger));
    assert.ok(outside.kind !== 'message' || outside.status === 'approval_pending');
  } finally { await s.close(); }
});
