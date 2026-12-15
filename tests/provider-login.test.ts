import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { existsSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ProviderLogin } from '../packages/protocol/src/provider-login.ts';
import { readGeminiCredential } from '../packages/protocol/src/gemini-credentials.ts';
import { piRuntimePath } from '../packages/protocol/src/login-discovery.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { harness, temp, until } from '../packages/test-fixtures/fakes.ts';
import type { LoginOperation, LoginResult } from '../packages/protocol/src/provider-login-schema.ts';

test('Mistral Vibe dashboard login delegates to the selected host, keeps attempt metadata private and checks completion', async () => {
  const dir = temp(), bin = join(dir, 'vibe-acp'), prior = process.env.STARCHOIR_VIBE_BIN;
  const provider = 'native:vibe', url = 'https://auth.mistral.ai/activate';
  writeFileSync(bin, `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const method = 'browser-auth-delegated', file = name => path.join(__dirname, name);
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const {id,method:op,params:p} = JSON.parse(line);
  const send = result => console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
  const auth = meta => send({_meta:{[method]:{attemptId:'host-private',...meta}}});
  if (op === 'initialize' && p.clientCapabilities._meta[method] && process.env.VIBE_CLI_OIDC_FLOW === 'device') return send({protocolVersion:1,authMethods:[{id:method}]});
  if (op === '_auth/status') return send({authenticated:fs.existsSync(file('approved'))});
  if (op !== 'authenticate' || p.methodId !== method) process.exit(1);
  if (p._meta.action === 'start') return auth({signInUrl:fs.existsSync(file('invalid')) ? 'https://auth.mistral.ai.invalid/fake' : '${url}',userCode:'TEST-ONLY'});
  if (p._meta.action !== 'complete' || p._meta.attemptId !== 'host-private') process.exit(1);
  const timer = setInterval(() => { if (fs.existsSync(file('approved'))) {clearInterval(timer);auth({status:'completed',extra:'host-private'});} }, 10);
});`, {mode:0o700});
  process.env.STARCHOIR_VIBE_BIN = bin;
  const h = await harness(500, {launchSessions:true, localLaunchSessions:false}), config = await h.enroll('Vibe host');
  const login = new ProviderLogin({providers:async()=>[], status:async()=>'unknown', login:async()=>assert.fail()});
  const client = new AgentClient({config,runtime:randomUUID(),providerLogin:login,resumeSessions:true,peers:true,harnesses:['vibe'],summary:()=>({localId:'launcher',cwd:dir,state:'idle',pending:false}),execute:()=>'invoked',status:()=>{}});
  let launcher: string | undefined;
  const call = async (operation:LoginOperation) => {
    const response = await h.request('/api/provider-login',{machine:config.machine,launcher,operation});
    const raw = await response.text(); assert.doesNotMatch(raw,/host-private/);
    const data = JSON.parse(raw); launcher ??= data.launcher; return data.result;
  };
  try {
    await h.login(); client.start(); await until(()=>client.isConnected);
    assert.ok((await call({action:'inventory'})).providers.includes(provider));
    const status = () => call({action:'status',provider});
    assert.equal((await status()).state,'signed-out');
    const start = () => call({action:'start',provider});
    const {job} = await start();
    await until(async()=>(await status()).url === url);
    assert.deepEqual(await status(),{state:'pending',url,job,code:'TEST-ONLY'});
    assert.equal((await call({action:'cancel',provider,job})).state,'idle');
    await start(); await until(async()=>(await status()).code === 'TEST-ONLY');
    writeFileSync(join(dir,'approved'),'');
    await until(async()=>(await status()).state === 'complete');
    assert.equal((await status()).state,'signed-in');
    writeFileSync(join(dir,'invalid'),''); await start();
    await until(async()=>(await status()).issue === 'link');
    assert.equal(h.app.inventory().commands.length,0);
  } finally {
    client.stop(); login.close(); await h.close(); rmSync(dir,{recursive:true,force:true});
    if (prior === undefined) delete process.env.STARCHOIR_VIBE_BIN; else process.env.STARCHOIR_VIBE_BIN = prior;
  }
});

test('selected enrolled launcher runs Pi choices and masked callback, never sends credentials or creates a command',async()=>{
  const h=await harness(500,{launchSessions:true,localLaunchSessions:false}), config=await h.enroll('remote');
  const provider='pi:openai-codex', url='https://auth.openai.com/codex/device'; let starts=0;
  const login=new ProviderLogin({providers:async()=>[provider], status:async()=>'signed-out', login:async(_,i)=>{
    starts++; assert.equal(await i.prompt({type:'select',message:'Method?',options:[{id:'device',label:'Device code'}]}),'device');
    i.notify({type:'device_code',verificationUri:url,userCode:'TEST-ONLY'});
    assert.equal(await i.prompt({type:'manual_code',message:'Enter test response'}),'fixture-response');
    throw Error('private-token-detail');
  }});
  const client=new AgentClient({config,runtime:randomUUID(),providerLogin:login,resumeSessions:true,peers:true,summary:()=>({localId:'launcher',cwd:'/tmp',state:'idle',pending:false}),execute:()=>'invoked',status:()=>{}});
  const other=await h.enroll(); const endpoint='/api/provider-login';
  const body=(operation:LoginOperation,launcher?:string)=>({machine:config.machine,operation,launcher});
  const call=async(operation:LoginOperation,launcher?:string,cookie?:string)=>{
    const r=await h.request(endpoint,body(operation,launcher),cookie?{Cookie:cookie}:undefined); assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
    const text=await r.text();assert.doesNotMatch(text,/private-token-detail|fixture-response/);return JSON.parse(text);
  };
  try {
    client.start();await until(()=>client.isConnected);
    assert.equal((await h.request(endpoint,body({action:'start',provider}))).status,401);await h.login();const owner=h.cookie;
    assert.equal((await h.request(endpoint,body({action:'start',provider}),{Origin:'https://other.invalid'})).status,403);
    assert.deepEqual(await (await h.request(endpoint,{machine:other.machine,operation:{action:'start',provider}})).json(),{result:{state:'unavailable'}});
    const {launcher,result}=await call({action:'inventory'});assert.ok(result.providers.includes(provider));assert.equal(starts,0);
    const start=await call({action:'start',provider},launcher);const job=start.result.job;
    const status=()=>call({action:'status',provider},launcher,owner);
    await until(async()=>(await status()).result.prompt?.kind==='select'); const step=(await status()).result.prompt.step;
    assert.equal((await call({action:'start',provider},launcher)).result.job,job);assert.equal(starts,1);
    await h.login();assert.deepEqual((await call({action:'status',provider},launcher)).result,{state:'busy'});
    assert.deepEqual((await call({action:'answer',provider,job,step,value:'device'},randomUUID(),owner)).result,{state:'unavailable'});
    assert.deepEqual((await call({action:'answer',provider,job,step:randomUUID(),value:'device'},launcher,owner)).result,{state:'unavailable'});
    await call({action:'answer',provider,job,step,value:'device'},launcher,owner);
    await until(async()=>(await status()).result.code==='TEST-ONLY');const confirm=(await status()).result;
    assert.equal(confirm.url,url);await call({action:'answer',provider,job,step:confirm.prompt.step,value:'fixture-response'},launcher,owner);
    await until(async()=>(await status()).result.state==='failed');assert.equal(h.app.inventory().commands.length,0);
    h.app.store.db.prepare('UPDATE machines SET revoked=1 WHERE id=?').run(config.machine);
    assert.equal((await h.request(endpoint,body({action:'start',provider},launcher))).status,409);
  } finally {client.stop();await h.close();}
});

test('installed Pi registry inventory and real OAuth interactions, isolated store and synthetic transport only',async t=>{
  const path=piRuntimePath();if(!path) return t.skip('No Pi installation');
  const dir=temp(), original=process.env.PI_CODING_AGENT_DIR, fetch=globalThis.fetch, l=new ProviderLogin();
  process.env.PI_CODING_AGENT_DIR=dir;
  let current='', network=0;
  const verify:Record<string,string>={'github-copilot':'github.com','kimi-coding':'auth.kimi.com',meta:'auth.meta.com',xai:'auth.x.ai',radius:'radius.pi.dev','openai-codex':'auth.openai.com'};
  globalThis.fetch=async (_url,opts)=>{
    network++;
    if(current==='anthropic') {assert.equal(JSON.parse(String(opts?.body)).code,'fixture-code');return Response.json({access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:3600});}
    if(current==='radius' && String(_url).endsWith('/v1/oauth/token')) return Response.json({error:'authorization_pending'},{status:400});
    if(current==='openai-codex' && String(_url).endsWith('/deviceauth/token')) return new Response(null,{status:403});
    const verification_uri=`https://${verify[current]}/device`;
    return Response.json({device_code:'fixture-private',device_auth_id:'fixture-private',verification_uri,verification_uri_complete:verification_uri,user_code:'TEST-ONLY',interval:600,expires_in:600});
  };
  try {
    const {ModelRuntime}=await import(pathToFileURL(path).href), runtime=await ModelRuntime.create({credentials:{},modelsPath:null,refreshOnCreate:false});
    const expected=runtime.getProviders().filter((p:{auth:{oauth?:unknown}})=>p.auth.oauth).map((p:{id:string})=>`pi:${p.id}`);
    const list=await l.request('owner',{action:'inventory'},true);assert.equal(list.state,'inventory');assert.deepEqual(list.providers,expected);assert.ok(list.providers.includes('pi:openai-codex'));assert.equal(network,0);assert.ok(!existsSync(join(dir,'auth.json')));
    for(const provider of list.providers) {
      current=provider.slice(3);const run=(op:LoginOperation)=>l.request('owner',op,true);const start=await run({action:'start',provider});assert.equal(start.state,'pending',provider);
      const status=()=>run({action:'status',provider});let r:Extract<LoginResult,{state:'pending'}>;
      const wait=async(condition:(r:Extract<LoginResult,{state:'pending'}>)=>boolean)=>{await until(async()=>{const next=await status();assert.equal(next.state,'pending',provider); r=next;return condition(next);},6000);return r!;};
      const answer=async(value:string)=>{assert.ok(r.prompt);await run({action:'answer',provider,job:r.job,step:r.prompt.step,value});};
      if(['openai-codex','radius','anthropic','github-copilot'].includes(current)) {
        const first=await wait(r=>!!r.prompt); if(first.prompt?.kind!=='manual_code') await answer(({'openai-codex':'device_code',radius:'device-code',anthropic:'copy_code','github-copilot':''})[current]!);
      }
      const shown=await wait(r=>!!r.url);assert.doesNotMatch(JSON.stringify(shown),/fixture-private|fixture-access|fixture-refresh/);
      if(current==='anthropic') {
        await wait(r=>!!r.prompt);await answer(`fixture-code#${new URL(shown.url!).searchParams.get('state')}`);
        await until(async()=>(await status()).state==='complete');assert.equal((await status()).state,'signed-in');
      } else {
        if(current in verify) assert.equal(shown.code,'TEST-ONLY');else assert.equal((await wait(r=>!!r.prompt)).prompt?.kind,'manual_code');
        assert.equal((await run({action:'cancel',job:start.job,provider})).state,'idle');
        if(current==='openai-codex') {
          await run({action:'start',provider});await wait(r=>!!r.prompt);await answer('browser');
          const browser=await wait(r=>r.prompt?.kind==='manual_code');assert.equal(new URL(browser.url!).hostname,'auth.openai.com');
          await run({action:'cancel',provider,job:browser.job});
        }
      }
    }
  } finally {l.close();globalThis.fetch=fetch;if(original===undefined) delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=original;rmSync(dir,{recursive:true,force:true});}
});

test('native discovery and bounded device/Google prompts without executable overrides',async()=>{
  const dir=temp(), oldPath=process.env.PATH, l=new ProviderLogin({providers:async()=>[],status:async()=>'unknown',login:async()=>assert.fail()});
  const names=['codex','agy','gemini']; const overrides=names.map(n=>`STARCHOIR_${n.toUpperCase()}_BIN`).map(key=>[key,process.env[key]] as const);
  const google=(redirect:string)=>`https://accounts.google.com/o/oauth2/auth?redirect_uri=${encodeURIComponent(redirect)}`;
  const rpc=`const lines=require('node:readline').createInterface({input:process.stdin});let step=0;lines.on('line',s=>{if(++step===1 && JSON.parse(s).method==='initialize')console.log(JSON.stringify({jsonrpc:'2.0',id:1,result:{authMethods:[{id:'oauth-personal'}]}}));else if(step===2 && JSON.parse(s).method==='authenticate')console.log(${JSON.stringify(google('https://codeassist.google.com/authcode')+'\nEnter the authorization code: ')});else if(step===3 && s==='fixture-code')console.log('{"jsonrpc":"2.0","id":2,"result":{}}');else process.exit(2)});`;
  try {
    for(const [key] of overrides)delete process.env[key];process.env.PATH=`${dir}:${oldPath}`;
    for(const n of names) {
      const bin=join(dir,n),provider=`native:${n}`;
      const argv={codex:'login --device-auth',agy:'acp --login --disable-telemetry',gemini:'--acp'}[n];
      writeFileSync(bin,`#!${process.execPath}\nif(process.argv.slice(2).join(' ')!==${JSON.stringify(argv)} || process.env.NO_BROWSER!=='true')process.exit(2);`+(n==='codex'?`console.error('https://auth.openai.com/codex/device\\n\\n2. Enter this one-time code (expires in 15 minutes)\\n\\n   TEST-ONLY\\n');setTimeout(()=>process.exit(0),300);`:n==='agy'?`console.log(${JSON.stringify(google('https://antigravity.google/oauth-callback')+'\nThen paste the authorization code, or the full URL of the page you land on, and press Enter:')});process.stdin.once('data',v=>process.exit(v.toString()==='fixture-code\\n'?0:1));`:rpc),{mode:0o700});
      const list=await l.request('owner',{action:'inventory'});assert.equal(list.state,'inventory');assert.ok(list.providers.includes(provider));
      await l.request('owner',{action:'start',provider});const status=()=>l.request('owner',{action:'status',provider});
      if(n==='gemini'){await until(async()=>{const r=await status();return r.state==='pending' && !!r.prompt;});const r=await status();assert.equal(r.state,'pending');assert.equal(r.prompt?.kind,'select');await l.request('owner',{action:'answer',provider,job:r.job,step:r.prompt!.step,value:'oauth-personal'});}
      await until(async()=>{const r=await status();assert.equal(r.state,'pending',n);return !!r.url;}); const r=await status();assert.equal(r.state,'pending');
      if(n==='codex')assert.equal(r.code,'TEST-ONLY');else {assert.equal(r.prompt?.kind,'manual_code');await l.request('owner',{action:'answer',provider,job:r.job,step:r.prompt!.step,value:'fixture-code'});}
      await until(async()=>(await status()).state==='complete');
    }
  } finally {l.close();process.env.PATH=oldPath;for(const [key,v] of overrides){if(v===undefined)delete process.env[key];else process.env[key]=v;}rmSync(dir,{recursive:true,force:true});}
});

test('Gemini CLI API key and Vertex AI logins store a private Starchoir credential instead of signing in to Google',async()=>{
  const dir=temp(), state=join(dir,'state'), oldPath=process.env.PATH, override=process.env.STARCHOIR_GEMINI_BIN;
  const l=new ProviderLogin({providers:async()=>[],status:async()=>'unknown',login:async()=>assert.fail()},state), provider='native:gemini';
  try {
    delete process.env.STARCHOIR_GEMINI_BIN; process.env.PATH=`${dir}:${oldPath}`;
    writeFileSync(join(dir,'gemini'),`#!${process.execPath}\nprocess.exit(2);`,{mode:0o700});
    const status=()=>l.request('owner',{action:'status',provider});
    const answer=async(value:string,kind:string)=>{await until(async()=>{const r=await status();return r.state==='pending' && !!r.prompt;});const r=await status();assert.equal(r.state,'pending');assert.equal(r.prompt?.kind,kind);await l.request('owner',{action:'answer',provider,job:r.job,step:r.prompt!.step,value});};
    assert.equal((await status()).state,'idle');
    await l.request('owner',{action:'start',provider}); await answer('gemini-api-key','select'); await answer('AIza-fixture_key.0123456789','manual_code');
    await until(async()=>(await status()).state==='complete');
    assert.deepEqual(readGeminiCredential(state),{method:'gemini-api-key',apiKey:'AIza-fixture_key.0123456789'});
    assert.equal(statSync(join(state,'native-credentials','gemini.json')).mode & 0o077,0);
    assert.equal((await status()).state,'signed-in');
    await l.request('owner',{action:'start',provider}); await answer('vertex-ai','select'); await answer('','manual_code'); await answer('fixture-project','manual_code'); await answer('europe-west4','manual_code');
    await until(async()=>(await status()).state==='complete');
    assert.deepEqual(readGeminiCredential(state),{method:'vertex-ai',project:'fixture-project',location:'europe-west4'});
    await l.request('owner',{action:'start',provider}); await answer('gemini-api-key','select'); await answer('not a key','manual_code');
    await until(async()=>(await status()).state==='failed');
    assert.equal(readGeminiCredential(state)?.method,'vertex-ai');
  } finally {l.close();process.env.PATH=oldPath;if(override===undefined)delete process.env.STARCHOIR_GEMINI_BIN;else process.env.STARCHOIR_GEMINI_BIN=override;rmSync(dir,{recursive:true,force:true});}
});

test('API keys are written through the launcher and only reported as set, never returned; OAuth logins stay', async () => {
  const h = await harness(500, {launchSessions:true, localLaunchSessions:false}), config = await h.enroll('Key host');
  const secret = 'sk-test-ONLY-not-a-real-key';
  const stored = new Map<string,'api_key'|'oauth'>([['pi:anthropic','oauth']]); const writes: string[] = [];
  const pi = {
    providers:async()=>['pi:anthropic'], status:async()=>'signed-in' as const, login:async()=>assert.fail(),
    keyProviders:async()=>['pi:deepseek','pi:anthropic','pi:cloudflare-ai-gateway'],
    keyStatus:async(provider:string)=>({state:'key' as const, stored:stored.get(provider) === 'api_key', oauth:stored.get(provider) === 'oauth', ...(provider === 'pi:deepseek' && !stored.has(provider) ? {source:'DEEPSEEK_API_KEY'} : {})}),
    setKey:async(provider:string, key:string)=>{
      if (stored.get(provider) === 'oauth') return 'oauth' as const;
      if (provider === 'pi:cloudflare-ai-gateway') return 'prompt' as const;
      writes.push(`${provider}=${key}`); stored.set(provider,'api_key'); return 'stored' as const;
    },
    removeKey:async(provider:string)=>stored.get(provider) === 'api_key' ? (stored.delete(provider), true) : false,
  };
  const client = new AgentClient({config,runtime:randomUUID(),providerLogin:new ProviderLogin(pi),resumeSessions:true,peers:true,summary:()=>({localId:'launcher',cwd:'/keys',state:'idle',pending:false}),execute:()=>'invoked',status:()=>{}});
  let launcher: string | undefined;
  const call = async (operation:LoginOperation) => {
    const response = await h.request('/api/provider-login',{machine:config.machine,launcher,operation});
    const raw = await response.text(); assert.doesNotMatch(raw,/ONLY-not-a-real/);
    const data = JSON.parse(raw); launcher ??= data.launcher; return data.result;
  };
  try {
    await h.login(); client.start(); await until(()=>client.isConnected);
    assert.deepEqual((await call({action:'inventory',keys:true})).keyProviders, ['pi:deepseek','pi:anthropic','pi:cloudflare-ai-gateway']);
    assert.deepEqual(await call({action:'key_status',provider:'pi:deepseek'}), {state:'key',stored:false,oauth:false,source:'DEEPSEEK_API_KEY'});
    assert.deepEqual(await call({action:'set_key',provider:'pi:deepseek',key:secret}), {state:'key',stored:true,oauth:false});
    assert.deepEqual(writes, [`pi:deepseek=${secret}`]);
    assert.deepEqual(await call({action:'set_key',provider:'pi:anthropic',key:secret}), {state:'unsupported',issue:'method'});
    assert.deepEqual(await call({action:'set_key',provider:'pi:cloudflare-ai-gateway',key:secret}), {state:'unsupported',issue:'prompt'});
    assert.deepEqual(await call({action:'set_key',provider:'pi:unknown',key:secret}), {state:'unavailable'});
    assert.equal((await h.request('/api/provider-login',{machine:config.machine,launcher,operation:{action:'set_key',provider:'pi:deepseek',key:'has space'}})).status, 400);
    assert.deepEqual(await call({action:'remove_key',provider:'pi:anthropic'}), {state:'unavailable'});
    assert.deepEqual(await call({action:'remove_key',provider:'pi:deepseek'}), {state:'key',stored:false,oauth:false,source:'DEEPSEEK_API_KEY'});
    assert.equal(stored.get('pi:anthropic'), 'oauth');
  } finally { client.stop(); await h.close(); }
});

test('launchers without API-key support keep their OAuth inventory and never receive key operations', async () => {
  const h = await harness(500, {launchSessions:true, localLaunchSessions:false}), config = await h.enroll('Old host');
  const seen: LoginOperation[] = [];
  const login = { request: async (_owner:string, op:LoginOperation) => { seen.push(op); return op.action === 'inventory' ? {state:'inventory' as const, providers:['pi:openrouter'], piAvailable:true} : {state:'unavailable' as const}; }, close(){} };
  const client = new AgentClient({config,runtime:randomUUID(),providerLogin:login as unknown as ProviderLogin,resumeSessions:true,peers:true,summary:()=>({localId:'launcher',cwd:'/old',state:'idle',pending:false}),execute:()=>'invoked',status:()=>{},
    socket: url => new WebSocket(url, { headers: { 'x-starchoir-provider-login':'1' } })});
  try {
    await h.login(); client.start(); await until(()=>client.isConnected);
    const call = async (operation:LoginOperation) => (await (await h.request('/api/provider-login',{machine:config.machine,operation})).json()).result;
    assert.deepEqual(await call({action:'inventory',keys:true}), {state:'inventory',providers:['pi:openrouter'],piAvailable:true});
    assert.deepEqual(await call({action:'key_status',provider:'pi:openrouter'}), {state:'unavailable'});
    assert.deepEqual(seen, [{action:'inventory'}]);
  } finally { client.stop(); await h.close(); }
});
