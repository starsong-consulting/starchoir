import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { ClaudeLogin } from '../packages/protocol/src/claude-login.ts';
import { harness, temp, until } from '../packages/test-fixtures/fakes.ts';

const state = 'synthetic-launcher-state', response = `synthetic-one-time-code#${state}`;
const link = `https://claude.com/cai/oauth/authorize?${new URLSearchParams({code:'true',client_id:'9d1c250a-e61b-44d9-88ed-5944d1962f5e',response_type:'code',redirect_uri:'https://platform.claude.com/oauth/code/callback',scope:'user:profile user:inference',code_challenge:'x'.repeat(43),code_challenge_method:'S256',state})}`;
function syntheticCli(dir:string, url = link) {
  const bin = join(dir,'claude');
  writeFileSync(bin, `#!${process.execPath}\nconst fs = require('node:fs'); const marker = __filename+'.signed-in';
    if(process.argv.slice(2).join(' ')==='auth status --json') {
      const loggedIn=fs.existsSync(marker); console.log(JSON.stringify({loggedIn,other:'private-status-detail'}));process.exit(loggedIn?0:1);
    }
    if(process.argv.slice(2).join(' ')!=='auth login --claudeai'||process.env.BROWSER!=='/bin/false') process.exit(2);
    process.stdout.write("If the browser didn't open, visit: "); setTimeout(()=>process.stdout.write(${JSON.stringify(url)}+'\\nPaste code here if prompted > '),5);
    require('node:readline').createInterface({input:process.stdin}).on('line', line=>{
      if(line!==${JSON.stringify(response)}) process.exit(2);
      console.error('private-stderr-detail'); console.log('private-stdout-detail'); fs.writeFileSync(marker,'ok');process.exit(0);
    });`); chmodSync(bin,0o700); return bin;
}
test('a host CLI with a loopback redirect gets only the terminal fallback; attempts expire without a request', async () => {
  const dir = temp(); const bin = syntheticCli(dir, link.replace(encodeURIComponent('https://platform.claude.com/oauth/code/callback'),encodeURIComponent('http://localhost:1234/callback')));
  const login = new ClaudeLogin(()=>bin), expiring = new ClaudeLogin(()=>bin,50);
  try {
    await login.request('owner',{action:'start'});
    await until(async ()=>(await login.request('owner',{action:'status'})).state==='terminal');
    syntheticCli(dir);
    await expiring.request('owner',{action:'start'}); await new Promise(r=>setTimeout(r,150));
    assert.deepEqual(await expiring.request('owner',{action:'status'}),{state:'expired'});
    assert.equal(existsSync(bin+'.signed-in'),false);
  } finally { login.close(); expiring.close(); rmSync(dir,{recursive:true,force:true}); }
});
test('admin manual sign-in targets the selected enrolled remote launcher, scopes responses and reads CLI auth back',async()=>{
  const dir=temp(), bin=syntheticCli(dir), h=await harness(500,{launchSessions:true,localLaunchSessions:false});
  const config=await h.enroll('launcher'), other=await h.enroll('other');
  const client=new AgentClient({config,runtime:randomUUID(),claudeLogin:new ClaudeLogin(()=>bin),resumeSessions:true,peers:true,harnesses:['claude'],summary:()=>({localId:'launcher',cwd:dir,state:'idle',pending:false}),execute:()=>'invoked',status:()=>{}});
  const endpoint='/api/claude-login'; const body=(operation:unknown,launcher?:string)=>({machine:config.machine,operation,launcher});
  const call=async(operation:unknown,launcher?:string,headers?:Record<string,string>)=>{
    const r=await h.request(endpoint,body(operation,launcher),headers); assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
    const text=await r.text(); assert.doesNotMatch(text,/private-(status|stdout|stderr)-detail|synthetic-one-time-code/);return JSON.parse(text);
  };
  try {
    client.start(); await until(()=>client.isConnected);
    assert.equal((await h.request(endpoint,body({action:'start'}))).status,401); await h.login(); const first=h.cookie;
    assert.equal((await h.request(endpoint,body({action:'start'}),{Origin:'https://other.invalid'})).status,403);
    assert.equal((await h.request(endpoint,{...body({action:'status'}),password:'not permitted'})).status,400);
    assert.deepEqual(await (await h.request(endpoint,{machine:other.machine,operation:{action:'start'}})).json(),{result:{state:'disabled'}});
    assert.equal((await call({action:'status'})).result.state,'signed-out');
    const start=await call({action:'start'}), {launcher}=start, {job}=start.result;
    await until(async()=>(await call({action:'status'},launcher)).result.url===link);
    await h.login(); assert.deepEqual((await call({action:'status'},launcher)).result,{state:'busy'});
    assert.deepEqual((await call({action:'cancel',job},launcher)).result,{state:'busy'});
    assert.deepEqual((await call({action:'submit',job,response},launcher)).result,{state:'busy'});
    assert.equal((await h.request(endpoint,body({action:'submit',job,response:'http://localhost/callback?code=invalid'},launcher),{Cookie:first})).status,400);
    assert.deepEqual((await call({action:'submit',job,response},randomUUID(),{Cookie:first})).result,{state:'unavailable'});
    assert.deepEqual((await call({action:'submit',job:randomUUID(),response},launcher,{Cookie:first})).result,{state:'unavailable'});
    assert.equal((await call({action:'submit',job,response},launcher,{Cookie:first})).result.state,'verifying');
    await until(async()=>(await call({action:'status'},launcher,{Cookie:first})).result.state==='signed-in');
    assert.equal(existsSync(bin+'.signed-in'),true); assert.equal(h.app.inventory().commands.length,0);
    const again=await call({action:'start'});assert.equal((await call({action:'cancel',job:again.result.job},again.launcher)).result.state,'signed-in');
    await call({action:'start'});client.stop();await until(()=>!h.app.inventory().launchTargets.some(t=>t.id===config.machine));
    assert.equal((await call({action:'submit',job,response},launcher)).result.state,'unavailable');
  } finally {client.stop();await h.close();rmSync(dir,{recursive:true,force:true});}
});

test('local authentication requires a matching enrollment, and discovers the CLI without provider switches', async()=>{
  const dir=temp(), h=await harness(500,{launchSessions:true,localAgentDir:dir});
  const config=await h.enroll(), { privateKey, machine, url }=config;
  const savedBin=process.env.STARCHOIR_CLAUDE_BIN, path=process.env.PATH;
  const request=async(action:string)=>h.request('/api/claude-login',{machine,operation:{action}});
  try {
    await h.login(); syntheticCli(dir);delete process.env.STARCHOIR_CLAUDE_BIN;process.env.PATH=`${dir}:${path}`;
    assert.deepEqual(await (await request('status')).json(),{result:{state:'disabled'}});
    writeFileSync(join(dir,'machine.json'),JSON.stringify({url,machine,privateKey}),{mode:0o600});
    assert.equal((await (await request('status')).json() as any).result.state,'signed-out');
    const {result,launcher}=await (await request('start')).json() as any;
    await until(async()=>(await (await request('status')).json() as any).result.state==='waiting');
    h.app.store.db.prepare('UPDATE machines SET revoked=1 WHERE id=?').run(machine);
    assert.equal((await h.request('/api/claude-login',{machine,launcher,operation:{action:'submit',job:result.job,response}})).status,409);
    assert.ok(!existsSync(join(dir,'claude.signed-in')));
  } finally {
    if(savedBin===undefined)delete process.env.STARCHOIR_CLAUDE_BIN;else process.env.STARCHOIR_CLAUDE_BIN=savedBin;
    process.env.PATH=path;
    await h.close();rmSync(dir,{recursive:true,force:true});
  }
});
