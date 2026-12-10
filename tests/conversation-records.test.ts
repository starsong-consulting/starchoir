import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Projects } from '../apps/coordinator/src/projects.ts';
import { createCoordinator } from '../apps/coordinator/src/server.ts';
import { nativeMessaging } from '../packages/harness-host/messaging.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { registerConversationRecords } from '../packages/pi-extension/src/conversation-records.ts';
import { agentFrame } from '../packages/protocol/src/index.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';
import { attach, sampleCard, detached } from './fixtures/conversation-records.ts';

test('self records over authenticated agent sockets: CRUD, isolation, restart and detach without Bretto access', async () => {
  const h = await harness(); const clients: AgentClient[] = [];
  const fetchLocal = globalThis.fetch;
  const external: string[] = [];
  globalThis.fetch = (url, init) => {
    if (new URL(String(url)).origin === h.origin) return fetchLocal(url, init);
    external.push(String(url)); throw Error('External access forbidden');
  };
  let restarted: ReturnType<typeof createCoordinator> | undefined;
  try {
    const host = await h.enroll(); const otherHost = await h.enroll();
    async function connect(config: typeof host, localId: string) {
      const runtime = randomUUID(); let ready = false;
      const client = new AgentClient({ config, runtime, summary: () => ({ state: 'idle', pending: false, cwd: '/work', localId }), status: status => { ready = status.startsWith('connected'); }, execute: () => 'invoked' });
      clients.push(client); client.start(); await until(() => ready); return { client, session: `${config.machine}/${runtime}/${localId}` };
    }
    const { client, session } = await connect(host,'one'); const other = await connect(host,'two'); const twin = await connect(otherHost,'one');
    const endpoint = '/api/conversation-records';
    assert.equal((await h.request(endpoint,{ session })).status,401);
    await h.login(); assert.equal((await h.request(endpoint,{ session, operation: attach })).status,400);
    const projects = new Projects(h.app.store); const project = projects.create('Example');
    projects.assign(host.machine,'one',project); projects.link(project,'sync-card','sync-list');
    const projectState = h.app.inventory().projectState;
    const native = nativeMessaging({ active: () => true, records: op => client.conversationRecords(op) });
    assert.ok(native.specs.some(spec => spec.name === 'conversation_record'));
    const added = await native.call('conversation_record',attach);
    assert.deepEqual(added,{ kind:'records', revision:1, records:[sampleCard] });
    let pi: any;
    registerConversationRecords({ registerTool: (tool: unknown) => { pi = tool; } } as never, () => client);
    assert.equal(pi.name, 'conversation_record'); assert.deepEqual(JSON.parse((await pi.execute('call',attach)).content[0].text), added);
    // No peer options, including with the same machine or same local ID, can route a write.
    for (const op of [{ ...attach, session }, { ...attach, value: { ...attach.value, token:'x' } }, { ...attach, value: { ...attach.value, boardId:'../bad' } }, { ...attach, value: { ...attach.value, label:'x'.repeat(121) } }]) {
      assert.equal(agentFrame.safeParse({ v:1,type:'record_request',id:randomUUID(),operation:op }).success,false);
      assert.deepEqual(await other.client.conversationRecords(op), { kind:'error',error:'invalid' });
    }
    for (const { client } of [other,twin]) {
      assert.deepEqual(await client.conversationRecords({action:'list'}),detached);
      assert.deepEqual(await client.conversationRecords({action:'remove',key:'task',expectedRevision:1}),{kind:'error',error:'conflict'});
    }
    const update = { ...attach, action:'update', expectedRevision:1, value:{ ...attach.value, label:'Investigate' } };
    const second = { ...attach, key:'other', expectedRevision:1, value:{ ...attach.value, cardId:'second-card' } };
    const raced = await Promise.all([client.conversationRecords(update),client.conversationRecords(second)]);
    assert.deepEqual(raced.map(r=>r.kind).sort(),['error','records']);
    const loser = raced[0].kind==='error' ? update : second;
    const both = await client.conversationRecords({ ...loser, expectedRevision:2 });
    assert.ok(both.kind==='records'); assert.equal(both.records.length,2);
    assert.deepEqual(await client.conversationRecords({action:'read',key:'task'}),{kind:'records',revision:3,records:both.records.filter(r=>r.key==='task')});
    assert.deepEqual(await (await h.request(endpoint,{session})).json(),both);
    assert.ok(!JSON.stringify(h.app.inventory()).includes(sampleCard.value.cardId));
    for(const c of clients) c.stop(); await h.app.close();
    restarted = createCoordinator({dir:h.dir,origin:h.origin,port:Number(new URL(h.origin).port)}); await restarted.listen();
    const resumed = (await connect(host,'one')).client;
    assert.deepEqual(await resumed.conversationRecords({action:'list'}),both);
    const remove = { action:'remove',key:'task',expectedRevision:3 };
    const removed = await resumed.conversationRecords(remove);
    assert.deepEqual(removed,{kind:'records',revision:4,records:both.records.filter(r=>r.key!=='task')});
    assert.deepEqual(await resumed.conversationRecords(remove),removed);
    assert.deepEqual(await resumed.conversationRecords(attach),{kind:'error',error:'conflict'});
    assert.deepEqual(restarted.inventory().projectState,projectState);
    assert.deepEqual(external,[]);
    for(let i=1;i<40;i++) assert.equal((await resumed.conversationRecords({...attach,key:`key${i}`,expectedRevision:i+3})).kind,'records');
  } finally { globalThis.fetch=fetchLocal; for(const c of clients) c.stop(); await restarted?.close(); await h.close(); }
});
