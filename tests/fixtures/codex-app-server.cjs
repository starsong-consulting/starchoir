const { createInterface } = require('node:readline');
const { appendFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const send = value => console.log(JSON.stringify(value));
let thread, turn, pending, tools, toolId, toolQueue = [];
// Persisted turns of 'say ' conversations, keyed by thread ID, for resume, fork and revert.
const fs = require('node:fs');
const store = () => fs.existsSync('threads.json') ? JSON.parse(fs.readFileSync('threads.json', 'utf8')) : {};
const save = (id, turns) => fs.writeFileSync('threads.json', JSON.stringify({ ...store(), [id]: turns }));
function callTool({name, args, otherTurn}) {
  if (!tools.some(t => t.name === name && t.type === 'function')) process.exit(1);
  toolId = randomUUID(); send({id: toolId, method:'item/tool/call', params:{threadId:thread,turnId:otherTurn || turn,callId:toolId,tool:name,arguments:args}});
}
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params: p, result } = JSON.parse(line);
  const reply = result => send({ id, result });
  const note = (method, params) => send({ method, params: { threadId: thread, turnId: turn, ...params } });
  const usage = { last: { totalTokens: 15 }, total: { inputTokens: 75, cachedInputTokens: 30, outputTokens: 25, reasoningOutputTokens: 10, totalTokens: 100 }, modelContextWindow: 256 };
  if (method === 'initialize') reply({userAgent:'starchoir/fixture'});
  if (method === 'configRequirements/read') reply({requirements:{allowedApprovalPolicies:['on-request','never']}});
  if (method === 'thread/settings/update') {
    if (p.threadId !== thread) process.exit(1);
    reply({});
    if (p.approvalPolicy) note('thread/settings/updated', {threadSettings:{cwd:process.cwd(),sandboxPolicy:p.sandboxPolicy,approvalPolicy:p.approvalPolicy,approvalsReviewer:p.approvalsReviewer}});
  }
  if (method === 'account/rateLimits/read') reply({ rateLimits: { primary: { usedPercent: 0, windowDurationMins: 10080, resetsAt: 1800000000 }, planType: 'pro' } });
  if (method === 'model/list') reply({data:[{model:'fixture',supportedReasoningEfforts:[{reasoningEffort:'high'}],defaultReasoningEffort:'high'}],nextCursor:null});
  if (method === 'thread/start' || method === 'thread/resume') {
    if (p.sandbox !== (p.approvalPolicy === 'never' ? 'danger-full-access' : 'workspace-write') || !['on-request','never'].includes(p.approvalPolicy)) process.exit(1);
    tools = p.dynamicTools ?? [];
    if (tools.length) appendFileSync('dynamic-tools', JSON.stringify(tools) + '\n');
    if (p.developerInstructions) appendFileSync('developer-instructions', JSON.stringify(p.developerInstructions) + '\n');
    thread = p.threadId ?? randomUUID(); if (p.threadId) note('thread/tokenUsage/updated', { tokenUsage: usage }); reply({ thread: { id: thread, turns: p.threadId && require('node:fs').existsSync('finish-body') ? [{ items: [{ type: 'agentMessage', text: require('./long-message.cjs').message.full }] }] : p.threadId ? store()[thread] ?? [] : [] }, model:'fixture',reasoningEffort:'high', sandbox: { type: p.sandbox === 'danger-full-access' ? 'dangerFullAccess' : 'workspaceWrite' }, approvalsReviewer: 'user', approvalPolicy: p.approvalPolicy, cwd: process.cwd() });
  }
  if (method === 'thread/fork') {
    const turns = store()[p.threadId], at = turns?.findIndex(t => t.id === p.lastTurnId);
    if (!turns || at < 0 || !p.excludeTurns || p.sandbox !== 'workspace-write') process.exit(2);
    const fork = randomUUID(); save(fork, turns.slice(0, at + 1)); appendFileSync('forks', JSON.stringify({ from: p.threadId, lastTurnId: p.lastTurnId, id: fork }) + '\n');
    reply({ thread: { id: fork, turns: [] } });
  }
  if (method === 'thread/revert') {
    const turns = store()[thread], at = turns?.findIndex(t => t.id === p.beforeTurnId);
    if (p.threadId !== thread || pending || !turns || at < 0) return send({ id, error: { code: -32600, message: 'cannot revert' } });
    save(thread, turns.slice(0, at)); appendFileSync('reverts', JSON.stringify(p) + '\n');
    reply({ thread: { id: thread, turns: [] }, turnsBackwardsCursor: null, itemsBackwardsCursor: null }); note('thread/reverted', {});
  }
  if (method === 'turn/steer') {
    if (!pending || p.threadId !== thread || p.expectedTurnId !== turn) process.exit(2);
    appendFileSync('steers', JSON.stringify(p) + '\n'); reply({ turnId: turn });
  }
  if (method === 'thread/compact/start') {
    if (p.threadId !== thread || pending) process.exit(2);
    appendFileSync('compactions', thread + '\n'); reply({});
    turn = randomUUID(); note('turn/started', { turn: { id: turn } });
    note('item/started', { item: { id: turn, type: 'contextCompaction' } });
    setTimeout(() => { note('thread/compacted', {}); note('turn/completed', { turn: { id: turn, status: 'completed' } }); }, require('node:fs').existsSync('slow-compact') ? 1500 : 0);
  }
  if (method === 'turn/interrupt') {
    if (p.threadId !== thread || p.turnId !== turn) process.exit(2);
    appendFileSync('interrupts', turn + '\n'); reply({});
    note('turn/completed', { turn: { id: turn, status: 'interrupted' } }); pending = undefined;
  }
  if (method === 'turn/start') {
    if (pending) process.exit(2);
    const text = p.input[0].text;
    appendFileSync('calls', text + '\n'); appendFileSync('turn-settings', JSON.stringify({ model: p.model, effort: p.effort }) + '\n'); if (p.threadId !== thread || text === 'drop') process.exit(1);
    turn = randomUUID(); note('turn/started', { turn: { id: turn } });
    if (text === 'fast') {
      note('turn/completed', { turn: { id: turn, status: 'completed' } });
      const completedId = turn;
      return setTimeout(() => reply({ turn: { id: completedId } }), 100);
    }
    reply({ turn: { id: turn } });
    if (text === 'long-stream') return require('./long-message.cjs').stream(delta => note('item/agentMessage/delta', { itemId: turn, delta }), text => {
      note('item/completed', { item: { type: 'agentMessage', id: turn, text } });
      note('turn/completed', { turn: { id: turn, status: 'completed' } });
    });
    if (text.startsWith('say ')) {
      const turns = store()[thread] ?? [], context = [...turns.map(t => t.items[0].content[0].text), text].join(', ');
      const item = { type: 'agentMessage', id: 'msg_' + turns.length, text: `Reply: ${text} (${context})` };
      save(thread, [...turns, { id: turn, items: [{ type: 'userMessage', id: randomUUID(), content: [{ type: 'text', text }] }, item] }]);
      note('item/completed', { item }); return note('turn/completed', { turn: { id: turn, status: 'completed' } });
    }
    if (text.startsWith('tool:')) return callTool(JSON.parse(text.slice(5)));
    if (text.startsWith('tools:')) { toolQueue = JSON.parse(text.slice(6)); return callTool(toolQueue.shift()); }
    // Starchoir goal messages: finish the turn without further tool calls.
    if (text.startsWith('Continue the conversation goal') || text.startsWith('Conversation goal set by the user')) return note('turn/completed', { turn: { id: turn, status: 'completed' } });
    if (text === 'plan') {
      note('turn/plan/updated', { explanation: null, plan: [{ step: 'Read the code', status: 'completed' }, { step: 'Write the fix', status: 'inProgress' }, { step: 'Test', status: 'pending' }] });
      note('turn/completed', { turn: { id: turn, status: 'completed' } }); return;
    }
    if (text === 'held') { note('item/agentMessage/delta', { itemId: turn, delta: 'holding' }); return; }
    if (text === 'edit') {
      note('item/started', { item: { id: turn, type: 'fileChange', status: 'inProgress', changes: [{ path: 'notes.txt', kind: { type: 'update', move_path: null }, diff: '-old\n+new' }] } });
      pending = randomUUID(); send({ id: pending, method: 'item/fileChange/requestApproval', params: { threadId: thread, turnId: turn, itemId: turn, reason: 'update notes' } }); return;
    }
    if (text === 'ask') {
      pending = randomUUID(); send({ id: pending, method: 'item/tool/requestUserInput', params: { threadId: thread, turnId: turn, itemId: turn, isBlocking: true, autoResolutionMs: null, questions: [{ id: 'color', header: 'Color', question: 'Which color?', isOther: true, isSecret: false, options: [{ label: 'Red', description: 'Warm' }, { label: 'Blue', description: 'Cool' }] }, { id: 'name', header: 'Name', question: 'Project name?', isOther: true, isSecret: false, options: null }] } }); return;
    }
    if (text === 'escalate') {
      pending = randomUUID(); send({ id: pending, method: 'item/commandExecution/requestApproval', params: { threadId: thread, turnId: turn, itemId: turn, cwd: process.cwd(), command: 'cat <<EOF\n' + 'x'.repeat(3000) + '\nEOF', networkApprovalContext: { host: 'example.com', protocol: 'https' }, proposedExecpolicyAmendment: ['cat'] } }); return;
    }
    note('item/agentMessage/delta', { itemId: turn, delta: 'fixture' });
    note('item/started', { item: { id: turn, type: 'commandExecution' } });
    note('turn/started', { threadId: 'other-thread', turn: { id: 'unrelated' } });
    note('turn/completed', { turn: { id: 'old-turn', status: 'completed' } });
    pending = randomUUID(); send({ id: pending, method: 'item/commandExecution/requestApproval', params: { threadId: thread, turnId: turn, cwd: process.cwd(), command: 'echo fixture' } });
  }
  if (toolId && id === toolId) {
    appendFileSync('tool-results', result.contentItems[0].text + '\n'); toolId = undefined;
    if (toolQueue.length) return callTool(toolQueue.shift());
    note('turn/completed',{turn:{id:turn,status:'completed'}});
  }
  if (pending && id === pending) {
    if (result.answers) { appendFileSync('user-input', JSON.stringify(result) + '\n'); note('turn/completed', { turn: { id: turn, status: 'completed' } }); pending = undefined; return; }
    appendFileSync('decisions', (typeof result.decision === 'string' ? result.decision : JSON.stringify(result.decision)) + '\n');
    note('item/completed', { item: { id: turn, type: 'agentMessage', text: 'fixture: ' + result.decision } });
    note('item/completed', { item: { id: turn, type: 'commandExecution', status: result.decision === 'accept' ? 'completed' : 'failed' } });
    note('turn/completed', { turn: { id: turn, status: 'completed' } }); pending = undefined;
    note('thread/tokenUsage/updated', { tokenUsage: usage });
    note('thread/tokenUsage/updated', { threadId: 'other', tokenUsage: { total: { totalTokens: 9999 } } });
  }
});
