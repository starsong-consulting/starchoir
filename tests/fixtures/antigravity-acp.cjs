const { createInterface } = require('node:readline');
const { randomUUID } = require('node:crypto');
const { appendFileSync } = require('node:fs');
if (process.argv.slice(2).join(' ') === '--version') { console.log('1.5.16'); process.exit(0); }
if (process.argv.slice(2).join(' ') === '-p /usage --output-format json') { console.log(JSON.stringify(require('./agy-usage-pools.json'))); process.exit(0); }
const args = process.argv.slice(2), skip = args.includes('--dangerously-skip-permissions');
if (args.join(' ') !== 'acp --sandbox --disable-telemetry' + (skip ? ' --dangerously-skip-permissions' : '')) process.exit(1);
let mode = 'default';
const configOptions = () => [{id:'model', type:'select', currentValue:require('node:fs').existsSync('unknown-model') ? undefined : 'gemini-pro', options:[{value:'gemini-pro'}]}, {id:'mode', type:'select', currentValue:mode, options:['default','auto','accept-edits','plan','fixture-mode'].map(value => ({value, name:value === 'fixture-mode' ? 'Installed fixture mode' : value}))}];
let elicitation, elicitationCapable;
let mcp, session, prompt, permission, item, text;
const send = msg => console.log(JSON.stringify({ jsonrpc: '2.0', ...msg }));
const update = update => send({ method: 'session/update', params: { sessionId: session, update } });
createInterface({ input: process.stdin }).on('line', async line => {
  const { method, params: p, result, id } = JSON.parse(line); const reply = result => send({ id, result });
  if (method === 'initialize') { elicitationCapable = !!p.clientCapabilities.elicitation?.form; if (Object.keys(p.clientCapabilities).length && JSON.stringify(p.clientCapabilities) !== JSON.stringify({elicitation:{form:{}}})) process.exit(1); reply({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } } }); }
  if (method === 'session/new' || method === 'session/resume' || method === 'session/load') {
    if (p.cwd !== process.cwd() || p.mcpServers.length > 1) process.exit(1);
    if (p.mcpServers.length) mcp = await require('./native-mcp.cjs')(p.mcpServers[0]);
    session = p.sessionId ?? randomUUID(); appendFileSync('acp-launches', JSON.stringify({method,session,args}) + '\n');
    if (method === 'session/load') {
      const fs = require('node:fs');
      const rows = fs.existsSync('history.json') ? JSON.parse(fs.readFileSync('history.json', 'utf8')) : ['Earlier fixture message'];
      for (const [index, text] of rows.entries()) {
        for (let i = 0; i < text.length; i += 127) update({ sessionUpdate: index % 2 ? 'agent_message_chunk' : 'user_message_chunk', messageId: String(index), content: { type: 'text', text: text.slice(i, i + 127) } });
      }
      if (fs.existsSync('finish-body')) update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: require('./long-message.cjs').message.full } });
    }
    reply({ sessionId: session, configOptions: configOptions() });
  }
  if (method === 'session/set_config_option') {
    if (p.sessionId !== session || p.configId !== 'mode') process.exit(1);
    if (!require('node:fs').existsSync('ignore-policy') && !(permission && require('node:fs').existsSync('defer-busy-policy'))) mode = p.value;
    reply({ configOptions:configOptions() });
  }
  if (method === 'session/prompt') {
    if (permission) process.exit(2);
    // This ACP supports text only; extra blocks must not be silently ignored.
    if (p.prompt.length !== 1 || p.prompt[0].type !== 'text' || Object.keys(p.prompt[0]).length !== 2) process.exit(1);
    text = p.prompt[0].text; if (p.sessionId !== session) process.exit(1); appendFileSync('calls', text + '\n'); prompt = id;
    if (text.startsWith('fixture-upload:')) {
      const path = /^fixture-upload:Inspect \[Image 1\]\(([^)]+)\)$/.exec(text)?.[1];
      if (!path) process.exit(1);
      const digest = require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(decodeURIComponent(path))).digest('hex');
      update({sessionUpdate:'agent_message_chunk', content:{type:'text', text:digest}}); reply({stopReason:'end_turn'}); return;
    }
    if (text.startsWith('fixture-link:')) { update({sessionUpdate:'agent_message_chunk', content:{type:'text',text:text.slice(13)}}); reply({stopReason:'end_turn'}); return; }
    if (text === 'long-stream') return require('./long-message.cjs').stream(value => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: value } }), () => send({ id: prompt, result: { stopReason: 'end_turn' } }));
    // The test scripts the model's next turn explicitly, independent of prompt wording.
    const fs = require('node:fs');
    if (fs.existsSync('next-archive-queries.json')) {
      const queries = JSON.parse(fs.readFileSync('next-archive-queries.json', 'utf8'));
      fs.unlinkSync('next-archive-queries.json');
      const results = [];
      for (const query of queries) results.push(JSON.parse(await mcp(query)));
      fs.writeFileSync('archive-results.json', JSON.stringify(results));
      reply({ stopReason: 'end_turn' }); return;
    }
    if (text.startsWith('tool:')) {
      const value = await mcp(JSON.parse(text.slice(5))); appendFileSync('tool-results', value + '\n');
      send({id:prompt, result:{stopReason:'end_turn'}}); return;
    }
    if (text.startsWith('form-')) {
      if (!elicitationCapable) process.exit(3);
      item = randomUUID(); update({sessionUpdate:'tool_call',name:'ask_question',toolCallId:item,status:'pending'});
      permission = randomUUID(); send({id:permission,method:'session/request_permission',params:{sessionId:session,toolCall:{name:'ask_question',toolCallId:item,kind:'other'},options:[{kind:'allow_once',optionId:'once'}]}});
      return;
    }
    if (text === 'parallel-permission') {
      update({ sessionUpdate: 'tool_call', toolCallId: 'other-call', name: 'read', title: 'Unrelated read', status: 'in_progress' });
      item = 'approved-call'; permission = randomUUID();
      send({ id: permission, method: 'session/request_permission', params: { sessionId: session, toolCall: { toolCallId: item, kind: 'read' }, options: [{ kind: 'allow_once', optionId: 'once' }] } });
      return;
    }
    if (text === 'drop') return process.exit(1);
    update({ sessionUpdate: 'usage_update', used: 64, size: 128 });
    item = randomUUID(); update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ACP ' } });
    update({ sessionUpdate: 'tool_call', toolCallId: item, status: 'in_progress' });
    if (text === 'cancel' || text === 'held-cancel') return;
    permission = randomUUID(); send({ id: permission, method: 'session/request_permission', params: { sessionId: session, toolCall: text === 'managed-read' ? {sessionUpdate:'tool_call',toolCallId:item,status:'pending',kind:'other',name:'mcp_starchoir_read_source_archive',args:{},rawInput:{}} : { toolCallId: item, kind: text === 'exec' ? 'execute' : text === 'write' ? 'edit' : 'read', rawInput: { path: process.cwd() + '/fixture' } }, options: [{ kind: 'allow_always', optionId: 'always' }, { kind: 'allow_once', optionId: 'once' }, ...(text === 'ambiguous' ? [{kind:'allow_once',optionId:'second'}] : [])] } });
  }
  if (method === 'session/cancel' && p.sessionId === session) {
    const turn = prompt;
    appendFileSync('cancels', JSON.stringify({ session, turn }) + '\n');
    let stopReason = 'cancelled';
    if (text === 'held-cancel') {
      const fs = require('node:fs');
      while (!fs.existsSync('release-cancel')) await new Promise(resolve => setTimeout(resolve, 10));
      stopReason = fs.readFileSync('release-cancel', 'utf8');
    }
    send({ id: turn, result: { stopReason } });
  }
  if (permission && id === permission) {
    const choice = result.outcome.optionId ?? result.outcome.outcome; appendFileSync('decisions', choice + '\n'); permission = undefined;
    if (text === 'parallel-permission') {
      update({ sessionUpdate: 'tool_call', toolCallId: item, name: 'read', title: 'Approved read', status: 'in_progress', rawInput: { path: 'notes.txt' } });
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'other-call', status: 'completed' });
    }
    if (text.startsWith('form-') && choice === 'once') {
      const options = [{const:'1',title:'Amber'},{const:'2',title:'Violet'}];
      const props = {q1:{type:'array',title:'Colors?',items:{anyOf:options}},q1_other:{type:'string',title:'Other',description:'Optional free-form answer to: Colors?'},q2:{type:'string',title:'Color?',oneOf:options},q2_other:{type:'string',title:'Other',description:'Optional free-form answer to: Color?'}};
      elicitation = randomUUID(); send({id:elicitation,method:'elicitation/create',params:{sessionId:session,toolCallId:item,mode:text==='form-login'?'url':'form',message:'Fixture question',requestedSchema:{type:'object',properties:props}}});
      if (text === 'form-timeout') setTimeout(() => { update({sessionUpdate:'tool_call_update',toolCallId:item,status:'failed'}); send({id:prompt,result:{stopReason:'end_turn'}}); }, 500);
      return;
    }
    update({ sessionUpdate: 'tool_call_update', toolCallId: item, status: choice === 'once' ? 'completed' : 'failed', ...(text === 'parallel-permission' ? { content: [{ type: 'content', content: { type: 'text', text: 'read body' } }, { type: 'diff', path: 'notes.txt', oldText: 'a', newText: 'b' }] } : {}) });
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: choice } }); send({ id: prompt, result: { stopReason: 'end_turn', usage: { inputTokens: 20, outputTokens: 10, cachedReadTokens: 5, cachedWriteTokens: 0, totalTokens: 30 } } });
  }
  if (id === elicitation && !method) {
    appendFileSync('form-results',JSON.stringify(result) + '\n'); elicitation = undefined;
    update({sessionUpdate:'tool_call_update',toolCallId:item,status:'completed'}); send({id:prompt,result:{stopReason:'end_turn'}});
  }
});
