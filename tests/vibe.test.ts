import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vibe } from '../packages/harness-host/vibe.ts';
import type { Events } from '../packages/harness-host/codex.ts';

// The Vibe ACP contract uses model and thinking config selectors and supports session/load.
const fake = `#!/usr/bin/env node
let model = 'devstral', thinking = 'low';
const options = () => [
  { id: 'mode', type: 'select', currentValue: 'default', options: [{value:'default',name:'Default'}] },
  { id: 'model', type: 'select', currentValue: model, options: [{value:'devstral'}, {value:'mistral-large'}] },
  { id: 'thinking', category: 'thought_level', type: 'select', currentValue: thinking, options: [{value:'low'}, {value:'high'}] }
];
const send = data => console.log(JSON.stringify({jsonrpc:'2.0',...data}));
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const {id,method,params} = JSON.parse(line);
  if (method === 'initialize') send({id,result:{protocolVersion:1,agentCapabilities:{loadSession:true}}});
  if (method === 'session/new' && require('node:fs').existsSync('signed-out')) return send({id,error:{code:-32000,message:'Sign in to Mistral to continue.'}});
  if (method === 'session/new') send({id,result:{sessionId:'vibe-session',configOptions:options()}});
  if (method === 'session/load') {
    send({method:'session/update',params:{sessionId:params.sessionId,update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'earlier'}}}});
    send({id,result:{configOptions:options()}});
  }
  if (method === 'session/set_config_option') {
    if (params.configId === 'model') model = params.value;
    if (params.configId === 'thinking') thinking = params.value;
    send({id,result:{configOptions:options()}});
  }
  if (method === 'session/prompt') {
    send({method:'session/update',params:{sessionId:params.sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'hello'}}}});
    send({id,result:{stopReason:'end_turn'}});
  }
});`;

test('Vibe ACP launches, selects model and thinking, prompts and reloads history', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-vibe-')), binary = join(dir, 'vibe-acp');
  writeFileSync(binary, fake, { mode: 0o700 });
  const seen: string[] = [];
  let settled!: () => void;
  const events: Events = {
    text: (_id, text) => { if (text) seen.push(text); },
    history: (_role, text) => { if (text) seen.push(text); },
    tool() {}, telemetry() {}, lost() {}, approve: async () => false,
    settled: () => settled(),
  };
  let native: Awaited<ReturnType<typeof vibe>> | undefined;
  try {
    native = await vibe(binary, dir, events);
    assert.ok('settings' in native);
    assert.equal(native.id, 'vibe-session');
    assert.equal(Boolean(native.resumable), false);
    assert.deepEqual(native.settings.models, ['devstral', 'mistral-large']);
    assert.equal(await native.settings.select('mistral-large'), true);
    assert.equal(await native.settings.setThinking('high'), true);
    const done = new Promise<void>(resolve => { settled = resolve; });
    await native.prompt('hi'); await done;
    assert.ok(seen.includes('hello'));
    assert.equal(native.resumable, true);
    native.close();
    native = await vibe(binary, dir, events, 'vibe-session');
    assert.ok(seen.includes('earlier'));
    native.close();
    writeFileSync(join(dir, 'signed-out'), '');
    native = await vibe(binary, dir, { ...events, notice: text => seen.push(text) });
    assert.equal(native.resumable, false);
    assert.match(seen.at(-1)!, /vibe --setup/);
  } finally { native?.close(); rmSync(dir, { recursive: true, force: true }); }
});
