import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { FakeAgent, harness, sleep, until as wait } from '../packages/test-fixtures/fakes.ts';
import { attach, detached, recordRequest, sampleCard } from './fixtures/conversation-records.ts';
import { hash } from '../packages/protocol/src/local.ts';
import { createCoordinator } from '../apps/coordinator/src/server.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';

const until = (predicate: () => boolean) => wait(predicate, 12_000);
async function fixture(sourceId = 'codex:source', brokerOptions: ConstructorParameters<typeof FakeAgent>[2] = {}) {
  const h = await harness(650,{launchSessions:true,localLaunchSessions:false});
  const host = await h.enroll(); const agents: FakeAgent[] = [];
  const connect = (localId: string, launchId?: string, options: ConstructorParameters<typeof FakeAgent>[2] = {}, runtime = randomUUID(), cwd='/work') => {
    const a = new FakeAgent(host,runtime,{advancedControls:true,records:true,...options}); a.summary = {...a.summary,cwd,localId,launchId}; agents.push(a); return a;
  };
  const source = connect(sourceId,undefined,{lifecycle:{detach:false,end:true}}), broker = connect('broker',undefined,{launchSessions:true,...brokerOptions});
  await until(()=>source.registered && broker.registered); await h.login();
  const session = h.app.inventory().sessions.find(s=>s.runtime===source.runtime)!;
  const body = {id:randomUUID(),handoffFrom:session.id,cwd:session.summary.cwd,machine:host.machine,seamless:true};
  const post = h.request, launch = () => post('/api/launch',body);
  const enqueue = (text:string,id=randomUUID()) => post('/api/switch-input',{handoff:body.id,text,id});
  const state = () => h.app.inventory().harnessSwitches[0];
  return { h,host,agents,connect,source,broker,session,body,post,launch,enqueue,state,async close(){ for(const a of agents) a.close(); await h.close(); } };
}

test('cross-tab admission, exact binding, busy and approval fences, FIFO receipts and confirmed source retirement',async()=>{
  const f = await fixture(); const {h,body,post,source,broker} = f;
  try {
    source.summary.state='working'; source.summary.pending=true; source.beat();
    assert.equal((await post('/api/launch',{...body,handoffFrom:h.app.inventory().sessions.find(s=>s.runtime===broker.runtime)!.id})).status,409);
    assert.deepEqual((await Promise.all([f.launch(),f.launch()])).map(r=>r.status).sort(),[200,202]);
    assert.equal((await post('/api/launch',{...body,id:randomUUID()})).status,409);
    await until(()=>broker.commands.length===1); broker.result(broker.commands[0]);
    const first=randomUUID(); assert.deepEqual(await (await f.enqueue('one',first)).json(),{id:first,status:'queued'});
    await f.enqueue('two'); assert.equal((await f.enqueue('other',first)).status,409);
    assert.equal((await post('/api/switch-input',{handoff:body.id,id:randomUUID(),text:'redirect',expectedTurnId:'old'})).status,400);
    assert.equal((await post('/api/control',{id:randomUUID(),session:body.handoffFrom,requestedAt:Date.now(),control:{kind:'prompt',text:'stale tab'}})).status,409);
    const wrong = f.connect('decoy',body.id,{sourceArchive:true},randomUUID(),'/else'); await until(()=>wrong.registered); assert.equal(f.state().destination,null);
    const dest = f.connect('fresh',body.id,{sourceArchive:true}), bystander=f.connect('codex:other'); await until(()=>dest.registered && bystander.registered);
    assert.equal(f.state().destination,h.app.inventory().sessions.find(s=>s.runtime===dest.runtime)?.id);
    await sleep(250); assert.equal(dest.commands.length,0); assert.equal(source.commands.length,0);
    source.summary.state='idle'; source.summary.pending=false; source.beat();
    await until(()=>dest.commands.length===1); assert.deepEqual(dest.commands[0].control,{kind:'source_archive',source:'codex:source',instruction:''});
    await sleep(200); assert.equal(dest.commands.length,1); assert.equal(source.commands.length,0);
    dest.result(dest.commands[0]); await until(()=>dest.commands.length===2); assert.deepEqual(dest.commands[1].control,{kind:'prompt',text:'one'});
    assert.equal((await (await f.enqueue('one',first)).json()).status,'sending');
    source.summary.state='waiting_for_user'; source.beat(); dest.result(dest.commands[1]);
    await until(()=>dest.commands.length===3); assert.deepEqual(dest.commands[2].control,{kind:'prompt',text:'two'}); dest.result(dest.commands[2]);
    await until(()=>f.state().pending===0); assert.equal(source.commands.length,0);
    source.summary.state='idle'; source.beat(); await until(()=>source.commands.length===1); assert.equal(source.commands[0].control.kind,'end'); source.result(source.commands[0]);
    await sleep(200); assert.equal(f.state().phase,'ending'); source.close(); await until(()=>f.state().phase==='complete');
    assert.deepEqual(await (await f.enqueue('one',first)).json(),{id:first,status:'invoked'});
    assert.equal(bystander.commands.length,0); assert.equal(wrong.commands.length,0);
    assert.ok((await (await post('/api/switch-inputs',{id:body.id})).json()).inputs.every((i:any)=>i.text===''));
  } finally {await f.close();}
});

for (const failure of ['unsupported','missing archive','restart during dispatch','workspace changed'] as const) test(`switch holds recoverable FIFO on ${failure}`,async()=>{
  const f = await fixture(); const {h,host,body,source,broker} = f; let restarted: ReturnType<typeof createCoordinator> | undefined;
  try {
    await f.launch(); const id=randomUUID(); await f.enqueue('recover me',id); await until(()=>broker.commands.length===1); broker.result(broker.commands[0]);
    const dest=f.connect('fresh',body.id,{sourceArchive:failure!=='unsupported'}); await until(()=>dest.registered);
    const destination = f.state().destination as string;
    if (failure==='workspace changed') h.app.store.db.prepare('INSERT INTO workspace_memberships VALUES(?,?,?)').run(host.machine,'fresh','other');
    if (failure==='missing archive' || failure==='restart during dispatch') {
      await until(()=>dest.commands.length===1);
      if (failure==='missing archive') dest.result(dest.commands[0],'rejected_archive_missing');
      else {
        await h.app.close(); restarted=createCoordinator({dir:h.dir,origin:h.origin,port:Number(new URL(h.origin).port),heartbeatMs:650,launchSessions:true}); await restarted.listen(); await h.login();
        const old=f.connect(source.summary.localId,undefined,{lifecycle:{end:true,detach:false}},source.runtime);
        const replacement=f.connect('fresh',body.id,{sourceArchive:true}); const original=f.connect('fresh',body.id,{sourceArchive:true},dest.runtime);
        await until(()=>old.registered && replacement.registered && original.registered); await sleep(350);
        assert.deepEqual([old.commands,original.commands,replacement.commands],[[],[],[]]); assert.equal(restarted.inventory().harnessSwitches[0].destination,destination);
      }
    }
    await until(()=>(restarted ?? h.app).inventory().harnessSwitches[0].phase==='held');
    const items=await (await h.request('/api/switch-stop',{id:body.id})).json(); assert.deepEqual(items.inputs.map((i:any)=>[i.id,i.status,i.text]),[[id,'queued','recover me']]);
    if (failure === 'missing archive') {
      assert.equal(f.state().phase, 'stopped'); assert.equal(f.state().reason, 'Archive: rejected_archive_missing');
      assert.equal(dest.commands.length, 1);
    }
    assert.equal(source.commands.length,0); assert.equal((await f.enqueue('new')).status,409); assert.equal((await f.enqueue('recover me',id)).status,200);
  } finally { await restarted?.close(); await f.close(); }
});

test('restart before registration preserves FIFO; an uncertain head blocks later prompts and source end',async()=>{
  const f = await fixture(); const {h,body,source,broker} = f; let app: ReturnType<typeof createCoordinator> | undefined;
  try {
    await f.launch(); await until(()=>broker.commands.length===1); broker.result(broker.commands[0]);
    await f.enqueue('first'); await f.enqueue('later'); await h.app.close();
    app=createCoordinator({dir:h.dir,origin:h.origin,port:Number(new URL(h.origin).port),heartbeatMs:650,launchSessions:true}); await app.listen(); await h.login();
    const reconnected=f.connect(source.summary.localId,undefined,{lifecycle:{end:true,detach:false}},source.runtime);
    const dest=f.connect('new',body.id,{sourceArchive:true}); await until(()=>reconnected.registered && dest.registered && dest.commands.length===1);
    assert.equal(dest.commands[0].control.kind,'source_archive'); dest.result(dest.commands[0]);
    await until(()=>dest.commands.length===2); assert.deepEqual(dest.commands[1].control,{kind:'prompt',text:'first'}); dest.close();
    await until(()=>app!.inventory().harnessSwitches[0].phase==='held');
    const replacement=f.connect('new',body.id,{sourceArchive:true}); await until(()=>replacement.registered); await sleep(800);
    assert.equal(reconnected.commands.length,0); assert.equal(replacement.commands.length,0);
    const items=await (await h.request('/api/switch-inputs',{id:body.id})).json(); assert.deepEqual(items.inputs.map((i:any)=>[i.text,i.status]),[['first','uncertain'],['later','queued']]);
  } finally {await app?.close();await f.close();}
});

for (const inputStatus of ['invoked', 'sending']) test(`recover a persisted empty drain with an invoked Claude command (input ${inputStatus})`, async () => {
  const f = await fixture(`agy:${randomUUID()}`);
  const { h, body, source, session } = f;
  let app: ReturnType<typeof createCoordinator> | undefined;
  try {
    const dest = f.connect(`claude:${randomUUID()}`, body.id, {sourceArchive:true});
    await until(() => dest.registered);
    const destination = h.app.inventory().sessions.find(s => s.runtime === dest.runtime)!;
    const pointer = randomUUID(), prompt = randomUUID(), end = randomUUID(), text = 'synthetic next turn';
    // Seed the pre-upgrade snapshot, including the crash window before the FIFO mirrors its command receipt.
    const db = h.app.store.db;
    db.prepare("INSERT INTO harness_switches VALUES(?,?,?,?,?,?,'draining','',?,?,1,0,NULL,NULL)").run(body.id,session.id,session.id,destination.id,body.cwd,session.workspaceId,pointer,end);
    const receipt = db.prepare("INSERT INTO commands VALUES (?,?,?,?,?,?,?,0,0,'invoked','','fixture')");
    receipt.run(pointer,destination.id,dest.runtime,1,'source_archive',hash(''),0);
    receipt.run(prompt,destination.id,dest.runtime,2,'prompt',hash(text),text.length);
    db.prepare('INSERT INTO switch_inputs VALUES (?,?,?,?,?,?)').run(randomUUID(),body.id,hash(text),inputStatus === 'invoked' ? '' : text,prompt,inputStatus);
    assert.deepEqual([f.state().phase,f.state().reason,f.state().pending],['draining','',0]);
    await h.app.close();
    app = createCoordinator({dir:h.dir,origin:h.origin,port:Number(new URL(h.origin).port),heartbeatMs:250});
    await app.listen();
    const state = () => app!.inventory().harnessSwitches[0];
    const target = f.connect(dest.summary.localId,body.id,{sourceArchive:true},dest.runtime);
    target.summary.state = 'working';
    const decoy = f.connect(source.summary.localId,undefined,{lifecycle:{end:true,detach:false}});
    await until(() => target.registered && decoy.registered && state().phase === 'retiring');
    assert.match(String(state().reason), /source to reconnect/);
    const old = f.connect(source.summary.localId,undefined,{lifecycle:{end:true,detach:false}},source.runtime);
    old.summary.pending = true;
    await until(() => String(state().reason).includes('pending work'));
    assert.equal(state().pending,0); assert.equal(old.commands.length,0);
    old.summary.pending = false; old.beat(); await until(() => old.commands.length === 1);
    assert.deepEqual([old.commands[0].id,old.commands[0].control.kind],[end,'end']); old.result(old.commands[0]);
    await until(() => String(state().reason).includes('source to disconnect'));
    assert.equal(state().phase,'ending'); old.close(); await until(() => state().phase === 'complete');
    assert.deepEqual([target.commands,decoy.commands], [[],[]]); assert.equal(old.commands.length,1);
    assert.deepEqual(app.store.db.prepare('SELECT kind,status FROM commands ORDER BY rowid').all().map(r=>[r.kind,r.status]),
      [['source_archive','invoked'],['prompt','invoked'],['end','invoked']]);
    assert.equal(app.store.db.prepare("SELECT text FROM switch_inputs WHERE command=? AND status='invoked'").get(prompt)?.text,'');
  } finally { await app?.close(); await f.close(); }
});

for (const confirm of [false,true]) test(`record ownership at seamless archive cutover: confirmed=${confirm}`, async () => {
  const f = await fixture();
  try {
    assert.equal((await f.post('/api/pins',{pins:[{machine:f.host.machine,localId:f.source.summary.localId}]})).status,200);
    assert.equal((await f.launch()).status,202); await until(()=>f.broker.commands.length===1); f.broker.result(f.broker.commands[0]);
    const dest = f.connect('dest',f.body.id,{sourceArchive:true}); await until(()=>dest.commands.length===1);
    const denied = {kind:'error',error:'denied'};
    assert.deepEqual(await recordRequest(dest,attach),denied);
    // Commit a source write while the switch is waiting on the archive receipt.
    const added = {kind:'records',revision:1,records:[sampleCard]};
    assert.deepEqual(await recordRequest(f.source,attach),added);
    dest.result(dest.commands[0],confirm ? 'invoked' : 'rejected_archive');
    await until(()=>confirm ? !!f.state().switched : f.state().phase==='held');
    assert.deepEqual(f.h.app.inventory().pins.map(pin => [pin.machine,pin.localId]),[[f.host.machine,confirm ? 'dest' : f.source.summary.localId]]);
    const remove = {action:'remove',key:'task',expectedRevision:1} as const;
    if (confirm) {
      assert.deepEqual(await recordRequest(f.source,remove),denied);
      assert.deepEqual(await recordRequest(dest,{action:'list'}),added);
      await until(()=>f.source.commands.length===1); f.source.result(f.source.commands[0]); f.source.close(); await until(()=>f.state().phase==='complete');
      const resumed=f.connect('dest'), retired=f.connect(f.source.summary.localId); await until(()=>resumed.registered && retired.registered);
      assert.deepEqual(await recordRequest(retired,attach),denied);
      assert.deepEqual(await recordRequest(resumed,remove),{kind:'records',revision:2,records:[]});
    } else {
      assert.deepEqual(await recordRequest(dest,{action:'list'}),denied);
      await f.post('/api/switch-stop',{id:f.body.id});
      assert.deepEqual(await recordRequest(dest,{action:'list'}),detached);
      assert.deepEqual(await recordRequest(f.source,{action:'list'}),added);
      assert.equal((await recordRequest(f.source,remove)).kind,'records');
    }
  } finally { await f.close(); }
});

test('a switch held on an uncertain receipt continues once that receipt resolves, without resending', async () => {
  const { Store } = await import('../apps/coordinator/src/store.ts'); const { HarnessSwitches } = await import('../apps/coordinator/src/harness-switch.ts'); const { temp } = await import('../packages/test-fixtures/fakes.ts');
  const store = new Store(temp()); const sent: string[] = []; const id = randomUUID(), pointer = randomUUID(), ending = randomUUID(), input = randomUUID(), command = randomUUID();
  const endpoint = (localId: string) => ({ online: true, connected: true, end: true, archive: true, cwd: '/work', workspace: 'default', localId, launchId: id });
  const switches = new HarnessSwitches(store, session => endpoint(session), (commandId) => { sent.push(commandId); });
  const phase = () => switches.get(id)!.phase;
  try {
    store.db.prepare(`INSERT INTO harness_switches VALUES(?,?,?,?,?,?,'held','Archive: uncertain',?,?,0,0,NULL,NULL)`).run(id, 'source', 'source', 'dest', '/work', 'default', pointer, ending);
    store.db.prepare(`INSERT INTO commands VALUES(?,?,?,1,'source_archive','h',0,0,0,'uncertain','r','o')`).run(pointer, 'dest', 'runtime');
    switches.resume(new Set([randomUUID()])); assert.equal(phase(), 'held');
    store.db.prepare("UPDATE commands SET status='invoked' WHERE id=?").run(pointer); switches.resume(new Set([pointer]));
    assert.equal(phase(), 'draining'); assert.equal(switches.get(id)!.switched, 1); assert.equal(sent.length, 0);
    store.db.prepare(`INSERT INTO switch_inputs VALUES(?,?,?,?,?,'uncertain')`).run(input, id, hash('text'), 'text', command);
    store.db.prepare(`INSERT INTO commands VALUES(?,?,?,2,'prompt',?,4,0,0,'uncertain','r','o')`).run(command, 'dest', 'runtime', hash('text'));
    store.db.prepare("UPDATE harness_switches SET phase='held',reason='Input: uncertain' WHERE id=?").run(id);
    store.db.prepare("UPDATE commands SET status='invoked' WHERE id=?").run(command); switches.resume(new Set([command]));
    assert.equal((store.db.prepare('SELECT status FROM switch_inputs WHERE id=?').get(input) as { status: string }).status, 'invoked'); assert.ok(!sent.includes(command));
  } finally { store.close(); }
});

test('a harness switch carries the title, label and project to the new session', async () => {
  const f = await fixture('codex:source',{namedLaunchSessions:true}); const {h,host,body,source,broker} = f;
  try {
    source.summary = {...source.summary,name:'Sunfield Design Refresh'}; source.beat();
    await until(()=>h.app.inventory().sessions.some(s=>s.runtime===source.runtime && s.summary.name==='Sunfield Design Refresh'));
    const db = h.app.store.db;
    db.prepare("INSERT INTO labels VALUES ('label','Sunfield','indigo',1)").run();
    db.prepare('INSERT INTO conversation_labels VALUES (?,?,?)').run(host.machine,'codex:source','label');
    db.prepare("INSERT INTO projects(id,name,updated,source) VALUES ('project','Sunfield',1,'local')").run();
    db.prepare("INSERT INTO project_assignments VALUES (?,?,'project','manual',1)").run(host.machine,'codex:source');
    assert.equal((await f.launch()).status,202);
    await until(()=>broker.commands.length===1); assert.equal((broker.commands[0].control as { name?: string }).name,'Sunfield Design Refresh'); broker.result(broker.commands[0]);
    const dest = f.connect('fresh',body.id,{sourceArchive:true}); await until(()=>dest.registered);
    await until(()=>!!db.prepare('SELECT 1 FROM conversation_labels WHERE machine=? AND localId=?').get(host.machine,'fresh'));
    assert.deepEqual({...db.prepare('SELECT label FROM conversation_labels WHERE machine=? AND localId=?').get(host.machine,'fresh')},{label:'label'});
    assert.deepEqual({...db.prepare('SELECT projectId FROM project_assignments WHERE machine=? AND localId=?').get(host.machine,'fresh')},{projectId:'project'});
  } finally {await f.close();}
});

test('a thread switched to another harness keeps its place under the parent', async () => {
  const f = await fixture('agy:source'); const {h,host,body,broker} = f;
  try {
    const db = h.app.store.db;
    db.prepare("INSERT INTO threads(machine,localId,parentMachine,parentLocalId,title,created) VALUES (?,?,?,?,'Review',1)").run(host.machine,'agy:source',host.machine,'claude:parent');
    assert.equal((await f.launch()).status,202);
    await until(()=>broker.commands.length===1); broker.result(broker.commands[0]);
    const dest = f.connect('fresh',body.id,{sourceArchive:true}); await until(()=>dest.registered);
    await until(()=>dest.commands.length===1); dest.result(dest.commands[0]);
    await until(()=>!!f.state()?.switched);
    assert.deepEqual({...db.prepare('SELECT parentLocalId FROM threads WHERE machine=? AND localId=?').get(host.machine,'fresh')},{parentLocalId:'claude:parent'});
  } finally {await f.close();}
});

test('an expired model choice retries on the existing destination and keeps the first-message hold', async () => {
  const f = await fixture(); const { body, broker, source } = f;
  try {
    assert.equal((await f.post('/api/launch', { ...body, hold: true, model: 'vendor/new' })).status, 202);
    await until(() => broker.commands.length === 1); broker.result(broker.commands[0]);
    const dest = f.connect('fresh', body.id, { sourceArchive: true });
    const retry = () => f.post('/api/switch-retry-model', { id: body.id });
    await until(() => dest.commands.length === 1);
    assert.equal((await retry()).status, 409);
    dest.result(dest.commands[0], 'rejected_expired');
    await until(() => f.state().phase === 'held');
    assert.equal(source.commands.length, 0);
    assert.equal((await retry()).status, 200); assert.equal((await retry()).status, 409);
    await until(() => dest.commands.length === 2);
    assert.notEqual(dest.commands[1].id, dest.commands[0].id);
    assert.deepEqual(dest.commands[1].control, dest.commands[0].control);
    dest.result(dest.commands[1]); await until(() => source.commands.length === 1);
    source.result(source.commands[0]); source.close(); await until(() => f.state().phase === 'complete');
    assert.equal(f.state().hold, 1); assert.equal(broker.commands.length, 1);
    assert.deepEqual(dest.commands.map(c => c.control.kind), ['model', 'model']);
  } finally { await f.close(); }
});

test('Send history now releases deferred context only once after the switch completes', async () => {
  const f = await fixture();
  try {
    const { body, broker } = f;
    assert.equal((await f.post('/api/launch', { ...body, hold: true, model: 'vendor/new' })).status, 202);
    await until(() => broker.commands.length === 1); broker.result(broker.commands[0]);
    const dest = f.connect('fresh', body.id, { sourceArchive: true });
    await until(() => dest.commands.length === 1);
    assert.partialDeepStrictEqual(f.state(), { hold: 1, harness: 'pi', model: 'vendor/new' });
    const finish = () => f.post('/api/switch-finish', { id: body.id });
    assert.equal(f.source.commands.length, 0);
    dest.result(dest.commands[0]); await until(() => f.source.commands.length === 1);
    assert.equal(f.source.commands[0].control.kind, 'end');
    f.source.result(f.source.commands[0]); f.source.close(); await until(() => f.state().phase === 'complete');
    assert.deepEqual(dest.commands.map(c => c.control.kind), ['model']);
    assert.equal((await finish()).status, 200); assert.equal((await finish()).status, 409);
    await until(() => dest.commands.length === 2);
    assert.deepEqual(dest.commands[1].control, { kind: 'source_archive', source: 'codex:source', instruction: '' });
    dest.result(dest.commands[1]); await until(() => f.state().phase === 'complete');
    assert.equal(f.state().hold, 0);
  } finally { await f.close(); }
});

test('waiting for the first message defers only context, not model, ownership, or retirement', async () => {
  const f = await fixture(); const {h,host,body,source,broker} = f;
  try {
    const db = h.app.store.db;
    db.prepare("INSERT INTO role_assignments VALUES (?,?,'reviewer')").run(host.machine,'codex:source');
    db.prepare("INSERT INTO threads(machine,localId,parentMachine,parentLocalId,archived,created) VALUES (?,?,?,?,0,1)").run(host.machine,'child',host.machine,'codex:source');
    assert.equal((await f.post('/api/launch',{...body,hold:true,model:'openai-codex/gpt-6.3-astra'})).status,202);
    await until(()=>broker.commands.length===1); broker.result(broker.commands[0]);
    const dest = f.connect('fresh',body.id,{sourceArchive:true}); await until(()=>dest.registered);
    await until(()=>dest.commands.length===1);
    assert.deepEqual(dest.commands[0].control,{kind:'model',provider:'openai-codex',modelId:'gpt-6.3-astra'});
    dest.result(dest.commands[0]);
    await until(()=>source.commands.length===1); assert.equal(source.commands[0].control.kind,'end');
    source.result(source.commands[0]); source.close(); await until(()=>f.state().phase==='complete');
    assert.equal(f.state().switched,1); assert.equal(f.state().hold,1);
    assert.equal(db.prepare("SELECT parentLocalId FROM threads WHERE localId='child'").get()?.parentLocalId,'fresh');
    await sleep(300); assert.equal(dest.commands.length,1);
    assert.equal((await f.enqueue('Please continue with the parser')).status,200);
    assert.equal(f.state().phase, 'archive'); // input submission itself advances the switch
    await until(()=>dest.commands.length===2);
    assert.deepEqual(dest.commands[1].control,{kind:'source_archive',source:'codex:source',instruction:'Please continue with the parser'});
    dest.result(dest.commands[1]);
    await until(()=>f.state().pending===0);
    await sleep(300); assert.equal(dest.commands.length,2);
    assert.equal(db.prepare('SELECT 1 FROM role_assignments WHERE machine=? AND localId=?').get(host.machine,'codex:source'),undefined);
    assert.ok(db.prepare("SELECT 1 FROM role_assignments WHERE machine=? AND localId=? AND role='reviewer'").get(host.machine,'fresh'));
    assert.equal(db.prepare("SELECT parentLocalId FROM threads WHERE localId='child'").get()?.parentLocalId,'fresh');
    await until(()=>f.state().phase==='complete'); assert.equal(f.state().hold,0);
    assert.equal(source.commands.length,1);
  } finally {await f.close();}
});

for (const outcome of ['invoked', 'rejected_model']) test(`peer switch scopes model changes and gates the handoff on the model receipt: ${outcome}`, async () => {
  const f = await fixture(); const { h, host, source, broker } = f;
  const peer = new AgentClient({ config: host, runtime: randomUUID(), peers: true,
    summary: () => ({ localId: 'caller', cwd: '/work', state: 'idle', pending: false }), execute: () => 'invoked', status() {} });
  peer.start();
  try {
    await until(() => peer.isConnected);
    assert.equal((await h.request('/api/peer-machines', { machine: host.machine, enabled: true })).status, 200);
    const db = h.app.store.db, localId = source.summary.localId;
    const change = { method: 'session_switch', localId, model: 'codex/fast' } as const;
    assert.deepEqual(await peer.peer({ ...change, localId: 'caller' }), { kind: 'error', error: 'invalid' });
    db.prepare("INSERT INTO workspace_memberships VALUES (?,?,'remote')").run(host.machine, localId);
    assert.deepEqual(await peer.peer(change), { kind: 'error', error: 'denied' });
    db.prepare("INSERT INTO workspace_memberships VALUES (?,'caller','remote')").run(host.machine);
    source.summary.models = ['codex/fast']; source.beat();
    await until(() => !!h.app.inventory().modelLists[`${host.machine}/codex`]);
    assert.deepEqual(await peer.peer({ ...change, model: 'codex/typo' }), { kind: 'error', error: 'invalid', models: ['codex/fast'] });
    assert.partialDeepStrictEqual(await peer.peer(change), { kind: 'session_switch', status: 'model_requested' });
    await until(() => source.commands.length === 1);
    assert.deepEqual(source.commands[0].control, { kind: 'model', provider: 'codex', modelId: 'fast' }); source.result(source.commands[0]);
    db.prepare("DELETE FROM workspace_memberships WHERE localId='caller'").run();
    if (outcome === 'invoked') {
      for (const id of ['caller', localId]) db.prepare("INSERT INTO project_assignments VALUES (?,?,'shared','manual',1)").run(host.machine, id);
    } else {
      for (const [id, parent] of [[localId, 'child'], ['child', 'caller']]) db.prepare('INSERT INTO threads(machine,localId,parentMachine,parentLocalId,created) VALUES (?,?,?,?,1)').run(host.machine, id, host.machine, parent);
    }
    const reply = await peer.peer({ ...change, harness: 'pi', model: 'vendor/new' });
    assert.ok(reply.kind === 'session_switch' && reply.status === 'switching' && reply.id, JSON.stringify(reply));
    await until(() => broker.commands.length === 1); broker.result(broker.commands[0]);
    const dest = f.connect('fresh', reply.id, { sourceArchive: true }); dest.summary.models = ['provider/new'];
    await until(() => dest.commands.length === 1);
    assert.deepEqual(dest.commands[0].control, { kind: 'model', provider: 'provider', modelId: 'new' });
    dest.result(dest.commands[0], outcome);
    if (outcome === 'invoked') {
      await until(() => dest.commands.length === 2); assert.equal(dest.commands[1].control.kind, 'source_archive');
    } else {
      await until(() => f.state().phase === 'held'); assert.match(String(f.state().reason), /rejected_model/);
      assert.equal(dest.commands.length, 1); assert.equal(source.commands.length, 1);
      assert.equal(db.prepare('SELECT parentLocalId FROM threads WHERE localId=?').get(localId)?.parentLocalId, 'child');
    }
  } finally { peer.stop(); await f.close(); }
});
