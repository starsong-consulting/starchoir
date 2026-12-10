// Synthetic print-mode CLI. No credentials, tools or model endpoint.
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const args = process.argv.slice(2);
const send = m => process.stdout.write(JSON.stringify(m) + '\n');
const record = (file, value) => fs.appendFileSync(file, JSON.stringify(value) + '\n');
if (args.join(' ') === '--help') {
  console.log(`--permission-mode <mode>  Permission mode\n  (choices: "acceptEdits", ${fs.existsSync('no-auto') ? '' : '"auto", '}"bypassPermissions", "manual", "dontAsk", "plan")`);
  if (!fs.existsSync('launch-only')) console.log('--allow-dangerously-skip-permissions');
  return;
}
if (args.join(' ') === 'auth status --json') {
  fs.writeFileSync('claude-auth-checked', '');
  const finish = () => {
    const loggedIn = !fs.existsSync('unauthenticated'); record('claude-auth-result', loggedIn);
    send({ loggedIn }); process.exit(0);
  };
  if (!fs.existsSync('hold-claude-auth')) finish();
  else setInterval(() => { if (!fs.existsSync('hold-claude-auth')) finish(); }, 10);
  return;
}
record('claude-argv', args);
const id = args.at(-1);
// Transcripts like Claude Code's: one JSONL per session, rows linked by parentUuid, a rewind
// recorded as an explicit leaf. Written for 'simple-replies' turns only.
const transcripts = require('node:path').join(process.env.CLAUDE_CONFIG_DIR || require('node:path').join(process.env.HOME, '.claude'), 'projects', 'fixture');
const transcript = session => require('node:path').join(transcripts, `${session}.jsonl`);
const readRows = session => fs.existsSync(transcript(session)) ? fs.readFileSync(transcript(session), 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
function chainOf(rows, leaf) {
  const parents = new Map(rows.filter(r => r.uuid).map(r => [r.uuid, r]));
  if (!leaf) for (const r of rows) if (r.uuid) leaf = r.uuid; else if (r.type === 'last-prompt' && r.rewound) leaf = r.leafUuid;
  const chain = [];
  for (let at = leaf; at && parents.has(at); at = parents.get(at).parentUuid) chain.unshift(parents.get(at));
  return chain;
}
const forkAt = args.includes('--fork-session') ? { source: args[args.indexOf('--resume') + 1], at: args[args.indexOf('--resume-session-at') + 1] } : undefined;
if (forkAt && !fs.existsSync(transcript(forkAt.source))) process.exit(1);
if (args.at(-2) === '--resume' && !fs.existsSync(transcript(id)) && (!fs.existsSync('thread') || fs.readFileSync('thread', 'utf8') !== id)) process.exit(1);
let chain = forkAt ? chainOf(readRows(forkAt.source), forkAt.at) : chainOf(readRows(id));
function append(row) {
  fs.mkdirSync(transcripts, { recursive: true });
  // A fork's transcript starts with the kept chain on its first write.
  if (!fs.existsSync(transcript(id))) for (const kept of chain) fs.appendFileSync(transcript(id), JSON.stringify({ ...kept, sessionId: id }) + '\n');
  fs.appendFileSync(transcript(id), JSON.stringify({ ...row, sessionId: id }) + '\n');
  if (row.uuid) chain.push(row);
}
let mcp;
const emit = m => send({ session_id: id, ...m });
let key, input, use, text, mode = args[args.indexOf('--permission-mode') + 1], model = 'fixture-a', effort = 'medium';
if (mode === 'auto' && fs.existsSync('disable-auto')) mode = 'default';
const concurrent = new Map();
const armed = mode === 'bypassPermissions' || args.includes('--allow-dangerously-skip-permissions');
const models = [{value:'default',resolvedModel:'fixture-a',supportedEffortLevels:['low','medium','high']},{value:'other[1m]',resolvedModel:'fixture-b',supportedEffortLevels:['low','high']},{value:'forbidden',disabled:true}];
// Input written mid-turn: 'inject now' joins the running turn, anything else runs as a follow-on turn.
let active = false;
const later = [];
const end = (error = false) => {
  emit({ type: 'result', total_cost_usd: .031, modelUsage:{[model]:{inputTokens:23,outputTokens:5,cacheReadInputTokens:12,cacheCreationInputTokens:1,contextWindow:200000}}, is_error: error, subtype: error ? 'error_during_execution' : 'success' });
  active = false;
  const next = later.shift();
  if (!next) return;
  active = true; emit({ ...next, isReplay: true });
  emit({ type: 'assistant', uuid: randomUUID(), message: { id: randomUUID(), model, usage: {input_tokens:1,output_tokens:1}, content: [{ type: 'text', text: `Steered: ${next.message.content}` }] } });
  end();
};
const result = response => { record('claude-decisions', response); emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: use, content: response.behavior, is_error: response.behavior !== 'allow' }] } }); end(); };
require('node:readline').createInterface({ input: process.stdin }).on('line', async line => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') {
    const reply = (subtype, response) => send({ type: 'control_response', response: { request_id: m.request_id, subtype, response } });
    if (m.request.subtype === 'initialize') {
      if (args.includes('--mcp-config')) {
        const { mcpServers } = JSON.parse(fs.readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8'));
        const [[name, descriptor]] = Object.entries(mcpServers);
        mcp = await require('./native-mcp.cjs')({ name, ...descriptor }); record('claude-tool-catalog', mcp.names);
      }
      reply('success', { models, current_permission_mode: fs.existsSync('unsupported') ? 'bypassPermissions' : mode });
    }
    else if (m.request.subtype === 'get_settings') reply('success', {applied:{model,effort}});
    else if (m.request.subtype === 'get_usage') reply('success', fs.existsSync('account-reading') ? { rate_limits_available:true, rate_limits:{five_hour:{utilization:33,resets_at:'2030-01-01T03:00:00Z'},seven_day:{utilization:77,resets_at:'2030-01-03T18:00:00Z'}} } : {});
    else if (m.request.subtype === 'set_model') { const choice = models.find(v => !v.disabled && v.value === m.request.model); if (choice) { model = choice.resolvedModel; reply('success',{}); } else reply('error'); }
    else if (m.request.subtype === 'apply_flag_settings') { effort=m.request.settings.effortLevel; reply('success',{}); }
    else if (m.request.subtype === 'set_permission_mode') {
      if (fs.existsSync('no-setter')) send({type:'control_response',response:{request_id:m.request_id,subtype:'error',error:'Unsupported control request: set_permission_mode'}});
      else if (fs.existsSync('wrong-setter')) reply('success',{mode});
      else if (m.request.mode === 'auto' && fs.existsSync('disable-auto') || m.request.mode === 'bypassPermissions' && !armed) send({type:'control_response',response:{request_id:m.request_id,subtype:'error',error:m.request.mode==='auto'?'policy disabled':'session was not launched with --dangerously-skip-permissions'}});
      else { mode=m.request.mode; reply('success',{mode}); }
    }
    else if (m.request.subtype === 'rewind_conversation') {
      record('claude-rewinds', m.request);
      const at = chain.findIndex(r => r.uuid === m.request.target_message_uuid);
      const lastUser = chain.filter(r => r.type === 'user').at(-1)?.uuid;
      if (at < 0 || chain[at].type !== 'user' || m.request.last_seen_user_message_uuid !== lastUser) return reply('success', { rewound: false, prefillText: null, error: 'stale target', reason: 'stale_target' });
      const target = chain[at]; chain = chain.slice(0, at);
      append({ type: 'last-prompt', leafUuid: target.parentUuid, explicit: true, rewound: true });
      reply('success', { rewound: true, targetMessageUuid: target.uuid, prefillText: target.message.content, precedingAssistantUuid: target.parentUuid });
    }
    else if (m.request.subtype === 'set_peer_delivery') { record('claude-peer-delivery', m.request); reply('success', { always_deliver: { session: null, account: false } }); }
    else if (m.request.subtype === 'decide_held_peer_message') { record('claude-peer-decisions', m.request); reply('success', { outcome: m.request.decision === 'deliver' ? 'delivered' : 'denied', always_deliver: { session: null, account: false } }); }
    else if (m.request.subtype === 'interrupt') { reply('success', { still_queued: later.map(row => row.uuid) }); end(true); }
    return;
  }
  if (m.type === 'control_response') {
    if (concurrent.size) {
      const use = concurrent.get(m.response.request_id); if (!use) process.exit(2);
      record('claude-decisions', m.response.response); concurrent.delete(m.response.request_id);
      emit({type:'user', message:{content:[{type:'tool_result',tool_use_id:use,is_error:m.response.response.behavior !== 'allow',content:m.response.response.behavior}]}});
      if (!concurrent.size) end(); return;
    }
    if (m.response.request_id !== key) process.exit(2);
    result(m.response.response); return;
  }
  if (!fs.existsSync('no-lifecycle')) emit({ type: 'command_lifecycle', command_uuid: m.uuid, state: 'queued' });
  if (active) {
    record('claude-steers', m.message.content);
    if (m.message.content === 'inject now') emit({ ...m, isReplay: true }); else later.push(m);
    return;
  }
  active = true;
  text = m.message.content; record('claude-input', text); fs.writeFileSync('thread', id);
  emit({ type: 'system', subtype: 'init', permissionMode: mode });
  if (text === '/compact') {
    emit({ type: 'system', subtype: 'status', status: 'compacting' });
    emit({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 18, post_tokens: 9 } });
    emit({ ...m, isReplay: true, message: { role: 'user', content: '<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>' } });
    end(); return;
  }
  if (text === 'lost before ack') { emit({ ...m, uuid: randomUUID(), isReplay: true }); process.exit(0); }
  if (fs.existsSync('wrong-replay')) { emit({ ...m, isReplay: true, message: { role: 'user', content: 'different input' } }); end(); return; }
  if (text.startsWith('tool:') || fs.existsSync('next-archive-queries.json')) {
    emit({ ...m, isReplay: true });
    if (text.startsWith('tool:')) fs.appendFileSync('tool-results', await mcp(JSON.parse(text.slice(5))) + '\n');
    else {
      const queries = JSON.parse(fs.readFileSync('next-archive-queries.json', 'utf8')); fs.unlinkSync('next-archive-queries.json');
      record('archive-results.json', await Promise.all(queries.map(async q => JSON.parse(await mcp(q)))));
    }
    end(); return;
  }
  if (text === 'peer hold') {
    emit({ ...m, isReplay: true });
    emit({ type: 'system', subtype: 'peer_message_hold', state: 'held', lane: 'socket', from: 'uds:/run/peer.sock', from_name: 'summit-32', cause: 'mode-mismatch', hold_id: 'h1', can_deliver: true, always_scope: { scope: 'mine', made_in: 'prompting' }, session_class: 'prompting', preview: { text: 'Curry 66 options?', total_chars: 17, other_blocks: 0, is_whole: true }, uuid: randomUUID() });
    emit({ type: 'system', subtype: 'peer_message_hold', state: 'dropped', outcome: 'expired', lane: 'socket', from: 'uds:/run/other.sock', uuid: randomUUID() });
    end(); return;
  }
  if (text === 'injected') {
    emit({ ...m, isReplay: true }); end();
    // A subagent reports back after the turn: its task notice, then a turn Claude Code starts itself, opened by the peer row.
    setTimeout(() => {
      emit({ type: 'system', subtype: 'task_notification', task_id: 'a1', run_id: 'run-1', status: 'completed', output_file: '/tmp/a1.output', summary: 'Agent "probe" finished', uuid: randomUUID() });
      emit({ type: 'system', subtype: 'task_notification', task_id: 'inner', run_id: 'run-2', owned_by_subagent: true, status: 'completed', output_file: '', summary: 'inner shell', uuid: randomUUID() });
      emit({ type: 'system', subtype: 'init', permissionMode: mode });
      emit({ type: 'user', uuid: '00000000-0000-4000-8000-0000000000aa', timestamp: new Date().toISOString(), isReplay: true, isSynthetic: true, parent_tool_use_id: null, message: { role: 'user', content: 'Another Claude session sent a message:\n<agent-message from="a1">\nProbe done.\n</agent-message>\n\nThis was not typed by your user.' }, origin: { kind: 'peer', from: 'a1', senderTaskId: 'a1', name: 'general-purpose', body: 'Probe done.' } });
      emit({ type: 'user', uuid: randomUUID(), isReplay: true, isSynthetic: true, parent_tool_use_id: null, message: { role: 'user', content: '<system-reminder>noise</system-reminder>' } });
      emit({ type: 'system', subtype: 'model_refusal_fallback', uuid: '00000000-0000-4000-8000-0000000000ab', trigger: 'refusal', direction: 'retry', scope: 'session', content: 'Switched to fixture-b after a safeguard flagged this request.', original_model: 'fixture-a', fallback_model: 'fixture-b' });
      emit({ type: 'assistant', uuid: randomUUID(), message: { id: randomUUID(), model, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: 'Noted the probe report.' }] } });
      end();
    }, 20);
    return;
  }
  if (text === 'host request') {
    emit({ ...m, isReplay: true });
    emit({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'peer_message_hold' } });
    end(); return;
  }
  if (text === 'agents') {
    emit({ ...m, isReplay: true });
    emit({ type: 'system', subtype: 'task_started', task_id: 't1', tool_use_id: 'u1', description: 'probe\nrepo', subagent_type: 'general-purpose', task_type: 'local_agent' });
    emit({ type: 'system', subtype: 'task_started', task_id: 'b1', description: 'sleep', task_type: 'local_bash' });
    emit({ type: 'assistant', uuid: randomUUID(), parent_tool_use_id: 'u1', message: { id: randomUUID(), model, usage: {}, content: [{ type: 'text', text: 'subagent text stays out' }] } });
    emit({ type: 'assistant', uuid: randomUUID(), message: { id: randomUUID(), model, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'tool_use', id: randomUUID(), name: 'TodoWrite', input: { todos: [{ content: 'one', status: 'in_progress', activeForm: 'Doing one' }, { content: 'two', status: 'pending', activeForm: 'Doing two' }] } }] } });
    if (fs.existsSync('agents-finish')) emit({ type: 'system', subtype: 'task_notification', task_id: 't1', status: 'completed' });
    if (fs.existsSync('shell-finish')) emit({ type: 'system', subtype: 'task_notification', task_id: 'b1', status: 'completed' });
    end(); return;
  }
  if (fs.existsSync('simple-replies')) {
    emit({ ...m, isReplay: true });
    append({ type: 'user', uuid: m.uuid, parentUuid: chain.at(-1)?.uuid ?? null, message: { role: 'user', content: text } });
    const reply = { type: 'assistant', uuid: randomUUID(), parentUuid: m.uuid, message: { id: randomUUID(), model, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: `Reply: ${text} (${chain.filter(r => r.type === 'user').map(r => r.message.content).join(', ')})` }] } };
    append(reply); emit(reply); end(); return;
  }
  if (fs.existsSync('echo-and-settle')) {
    emit({ ...m, isReplay: true, message: { role: 'user', content: [{ type: 'text', text }] } }); end(); return;
  }
  emit({ ...m, isReplay: true });
  emit({type:'rate_limit_event',rate_limit_info:{status:'allowed',unifiedWindows:{five_hour:{utilization:.25,resetsAt:1900000000},seven_day:{utilization:.6,resetsAt:1900050000}}}});
  if (text === 'interrupt me') return;
  const msg = randomUUID(), stream = event => emit({ type: 'stream_event', event });
  const final = block => emit({ type: 'assistant', uuid: randomUUID(), message: { id: msg, model, usage:{input_tokens:10,output_tokens:2,cache_read_input_tokens:4,cache_creation_input_tokens:1}, content: [block] } });
  const delta = text => stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
  stream({ type: 'message_start', message: { id: msg } }); stream({ type: 'content_block_start', index: 0, content_block: { type: 'text' } }); delta('Synthetic ');
  // Separate pipes/ticks: a collector waiting for the terminal result never sees the first delta.
  const timer = setInterval(() => {
    if (text === 'first' && !fs.existsSync('continue-stream')) return;
    clearInterval(timer);
    const tail = 'readable 🌱 '.repeat(10000); delta(tail); final({ type: 'text', text: 'Synthetic ' + tail }); stream({ type: 'content_block_stop', index: 0 });
    if (text === 'long concurrent tools' || text === 'ask') {
      for (const [name, input] of text === 'ask' ? [['AskUserQuestion', {questions:[{question:'Which color?',header:'Color',multiSelect:false,options:[{label:'Red',description:'Warm'},{label:'Blue',description:'Cool'}]},{question:'Toppings?',header:'Food',multiSelect:true,options:[{label:'Cheese',description:''},{label:'Olives',description:''}]}]}],['ExitPlanMode',{plan:'Step one'}]] : [['Write', {file_path:'report.txt',content:'abc'.repeat(1500000)+'\u202eend'}],['Bash',{command:'echo fixture'}]]) {
        const id=randomUUID(), req=randomUUID(); concurrent.set(req,id);
        send({type:'control_request', request_id:req, request:{subtype:'can_use_tool',tool_use_id:id,tool_name:name,input}});
        final({type:'tool_use',id,name,input});
      }
      return;
    }
    key = randomUUID(); use = randomUUID(); input = { command: text === 'too large' ? 'x'.repeat(2200) : 'echo fixture' };
    final({ type: 'tool_use', name: 'Bash', input, id: use });
    if (mode === 'bypassPermissions') { end(); return; }
    send({ type: 'control_request', request_id: key, request: { subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: use, input, permission_suggestions: [{ type: 'setMode', mode: 'bypassPermissions' }] } });
  }, 10);
});
