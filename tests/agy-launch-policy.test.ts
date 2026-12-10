import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import { readAgySkip } from '../packages/harness-host/agy-launch-policy.ts';

test('old bridges stage through the coordinator; only the authenticated exact machine can read that choice', async () => {
  const h = await harness(); const a = await h.enroll(), b = await h.enroll();
  const old = new FakeAgent(a), other = new FakeAgent(b), id = randomUUID();
  try {
    old.summary = other.summary = { localId:`agy:${id}`,cwd:'/test',state:'working',pending:true };
    await until(() => old.registered && other.registered);
    const row = () => h.app.inventory().sessions.find(s => s.runtime === old.runtime)!;
    assert.deepEqual(row().agySkip,{requested:false,running:undefined});
    const question = { id:randomUUID(), questions:[{ question:'Which workspace?', header:'Choice', multiSelect:false, options:[{label:'A',description:''},{label:'B',description:''}] }] };
    old.send({v:1,type:'question',request:question}); await until(() => row().question?.id === question.id);
    const stage = {machine:a.machine,localId:old.summary.localId,session:row().id,enabled:true};
    assert.notEqual((await h.request('/api/agy-launch-policy',stage)).status,200);
    await h.login();
    assert.equal((await h.request('/api/agy-launch-policy',{...stage,machine:b.machine})).status,409);
    assert.equal((await h.request('/api/agy-launch-policy',{...stage,localId:'codex:'+id})).status,400);
    assert.equal((await h.request('/api/agy-launch-policy',stage)).status,200);
    assert.deepEqual(row().agySkip,{requested:true,running:undefined});
    assert.equal(await readAgySkip(a,id),true); assert.equal(await readAgySkip(b,id),false);
    assert.equal(await readAgySkip({...a,privateKey:b.privateKey},id),false);
    assert.equal(await readAgySkip(a,randomUUID()),false);
    assert.deepEqual(row().question,question);
    assert.equal(old.commands.length,0); assert.equal(old.questionAnswers.length,0);
  } finally { old.close(); other.close(); await h.close(); }
});
