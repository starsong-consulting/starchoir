import { agyQuestion } from './agy-question.ts';
import type { QuestionResponse } from '../protocol/src/index.ts';
import { agyQuotaReset } from '../protocol/src/agy-quota-notice.ts';
import { readAgyAllowance } from './agy-quota.ts';
import { hasManagedReads, managedRead } from './managed-read.ts';
import { approvalMode, type ApprovalMode } from '../protocol/src/approval-mode.ts';
import { approvalText, displayJson, displayText } from './approval-text.ts';
import { randomUUID } from 'node:crypto';

import { nativeSessionId } from '../protocol/src/native-harness.ts';
import type { Events } from './codex.ts';
import { acpMcp } from './acp-mcp.ts';
import { agyTranscriptPath, agyTrigger, tailAgyTranscript, type AgyStep } from './agy-transcript.ts';
import { rpc, RpcError } from './rpc.ts';
import { nativeContext, nativeTokens } from './usage.ts';
import { nativeTodos } from './native-tasks.ts';
import type { ProviderFailure } from '../protocol/src/usage.ts';

/** What differs between ACP harnesses. Everything else in the bridge is ACP-generic. */
export interface AcpFlavor {
  provider: 'agy' | 'gemini' | 'vibe';
  label: string;
  args(skipToolApprovals: boolean): string[];
  /** Tool name whose form elicitation is a human question. */
  questionTool?: string;
  /** Child environment and ACP authenticate parameters, resolved at launch. */
  auth?(): { env: Record<string, string>; params: { methodId: string } } | undefined;
  defaultMode(modes: ApprovalMode[]): ApprovalMode | undefined;
  /** Provider failure class for an ACP error reply; turns failing this way settle instead of dropping the bridge. */
  issue?(detail: string): ProviderFailure['kind'] | undefined;
  /** Readable form of an ACP error reply. */
  summarize?(detail: string): string;
  /** Agent text that reports an approval mode change instead of conversation content. */
  modeMarker?: RegExp;
  /** History user text injected by the harness rather than typed by the user. */
  syntheticHistory?: RegExp;
  /** The harness's own step log for a session, where it records turns it starts by itself. */
  transcript?(session: string): string;
  quota: boolean;
  /** session/new allocates an ID before there is any session to load. */
  saveOnFirstTurn?: boolean;
}
export class AcpAuthError extends Error { constructor(readonly detail: string) { super('ACP authentication failed'); } }
// Keep a failed login visible without pretending a newly minted local ID can be resumed.
export function unauthenticatedAcp(events: Events, provider: AcpFlavor['provider'], label: string, notice: string, resume?: string) {
  events.telemetry({ providerIssue: { provider, model: 'unknown', kind: 'authentication', at: Date.now() } });
  events.notice?.(notice);
  let closed = false;
  return { id: resume ?? randomUUID(), resumable: !!resume, exited: Promise.resolve(), activeTurnId: undefined as string | undefined,
    close() { if (!closed) { closed = true; events.lost(); } },
    async prompt() { events.notice?.(`Not sent: ${label} has no usable credentials in this process.`); events.settled(true); },
    abort: async () => false,
  };
}
const MAX_STREAMED = 64 * 1024;
/** Waits that end a turn the harness started by itself: ACP has no end signal for one. */
export const ownTurnTiming = { idle: 20_000, working: 600_000, afterTurn: 2_000 };
export const antigravity: AcpFlavor = {
  provider: 'agy', label: 'Antigravity', questionTool: 'ask_question', quota: true, transcript: agyTranscriptPath,
  args: skip => ['acp', '--sandbox', '--disable-telemetry', ...(skip ? ['--dangerously-skip-permissions'] : [])],
  defaultMode: modes => modes.includes('auto') ? 'auto' : undefined,
};

// ACP tool content: text blocks, diffs and terminal references.
function acpToolContent(content: any[]) {
  return content.map(c => c?.type === 'diff' ? `diff ${c.path ?? ''}\n--- old\n${c.oldText ?? ''}\n+++ new\n${c.newText ?? ''}` : c?.type === 'terminal' ? `terminal ${c.terminalId ?? ''}` : c?.content?.type === 'text' ? String(c.content.text ?? '') : displayJson(c)).join('\n');
}
export async function agy(executable: string, cwd: string, events: Events, resume?: string, skipToolApprovals = false, flavor = antigravity) {
  let session = '', model = '', models: string[] = [], legacy = false;
  let mode = '', modes: ApprovalMode[] = [], managed: 'pirc-reads' | 'pirc-tools' | undefined, thinking='', levels:string[]=[], thinkingId = 'thought_level';
  let nativeLabels: { id: string; name: string }[] = [];
  const nativeId = (value: string) => /^(pirc-|acp:)/.test(value) ? `acp:${value}` : value;
  const calls = new Map<string,{name:string; title:string; input:string; output:string}>();
  function catalog(options: any) {
    const selectors = Array.isArray(options) ? options.filter(x => x?.id === 'mode') : [];
    const selectorMode = selectors.length === 1 && selectors[0].type === 'select' && Array.isArray(selectors[0].options) ? selectors[0] : undefined;
    mode = typeof selectorMode?.currentValue === 'string' ? selectorMode.currentValue : '';
    const optionsList: any[] = selectorMode?.options?.flatMap((o:any) => Array.isArray(o?.options) ? o.options : [o]) ?? [];
    const unique = optionsList.filter(o => typeof o?.value === 'string' && approvalMode.safeParse(nativeId(o.value)).success && optionsList.filter(x => x?.value === o.value).length === 1);
    nativeLabels = unique.length > 64 ? [] : unique.map(o => ({ id: nativeId(o.value), name: (typeof o.name === 'string' && o.name.trim() || o.value).slice(0,160) }));
    modes = nativeLabels.map(option => option.id);
    if (mode !== 'default') managed = undefined;
    const thought = Array.isArray(options) && options.find(x=>(x.id==='thought_level' || x.category==='thought_level') && x.type==='select');
    thinkingId = typeof thought?.id === 'string' ? thought.id : 'thought_level';
    levels = Array.isArray(thought?.options) ? thought.options.map((x:any)=>x.value).filter((v:unknown)=>typeof v==='string' && ['off','minimal','low','medium','high','xhigh','max'].includes(v)) : [];
    thinking = levels.includes(thought?.currentValue) ? thought.currentValue : '';
    const selector = Array.isArray(options) && options.find(x => x.id === 'model' && x.type === 'select');
    const current = selector?.currentValue;
    model = typeof current === 'string' && /^[\w .()+-]{1,120}$/.test(current) ? current : '';
    models = Array.isArray(selector?.options) ? selector.options.map((x: any) => x?.value).filter((v: unknown) => typeof v === 'string' && /^[\w.-]{1,120}$/.test(v)).slice(0,80) : [];
  }
  // Older ACP agents report modes and models as separate session fields with their own setters.
  function readCatalog(result: any) {
    legacy = !Array.isArray(result?.configOptions) && (!!result?.modes || !!result?.models);
    if (!legacy) return catalog(result?.configOptions);
    const select = (id: string, current: unknown, list: unknown, value: string) => ({ id, type: 'select', currentValue: current,
      options: Array.isArray(list) ? list.map((o: any) => ({ value: o?.[value], name: o?.name })) : [] });
    catalog([select('mode', result.modes?.currentModeId, result.modes?.availableModes, 'id'), select('model', result.models?.currentModelId, result.models?.availableModels, 'modelId')]);
  }
  // The usage relay binds responses to the summary model even when ACP has no selection.
  const reportedModel = () => model || 'unknown';
  let loading=false, historyIndex=0;
  let chunk:{role:'user'|'assistant';id:unknown}|undefined;
  function flush(){if(chunk)events.history?.(chunk.role,null,historyIndex++,true);chunk=undefined;}
  let active: { item: string; ending?: boolean; cancelling?: boolean; hasText: boolean; noticeText: string; messageAt?: number; accepted(): void; finished: Promise<string> } | undefined;
  type Form = NonNullable<ReturnType<typeof agyQuestion>>;
  const forms = new Map<string | number, { call: string; form?: Form; answer(result: object): void }>();
  const submitted = new Set<string>();
  const showForm = () => {
    const first = forms.values().next().value;
    events.question?.(first ? first.form?.request ?? 'unsupported' : null, first?.form?.full);
  };
  function withdraw(id: string | number) { if (forms.delete(id)) showForm(); }
  function clearTurn() {
    if (forms.size) { forms.clear(); showForm(); }
    calls.clear(); submitted.clear();
  }
  // A turn the harness started by itself (a scheduled or background task reported back). ACP updates stream
  // under item; steps read from the harness's log fill in whatever ACP did not carry.
  type LoggedTool = { key: string; name: string; input: string };
  let own: { item: string; hasText: boolean; acpTools: boolean; logged: boolean; tools: LoggedTool[]; timer?: ReturnType<typeof setTimeout> } | undefined;
  // Recent own-turn text from ACP, kept across turns: the log may record a reply after its turn went quiet.
  let settledAt = 0, streamed = '';
  const squash = (text: string) => text.replace(/\s+/g, ' ').trim();
  function ownTurn() {
    if (!own) { own = { item: randomUUID(), hasText: false, acpTools: false, logged: false, tools: [] }; events.ownTurn?.(); }
    clearTimeout(own.timer);
    own.timer = setTimeout(endOwnTurn, own.logged || calls.size || own.tools.length ? ownTurnTiming.working : ownTurnTiming.idle);
    return own;
  }
  function endOwnTurn(settle = true) {
    const turn = own;
    if (!turn) return;
    own = undefined; clearTimeout(turn.timer);
    if (turn.hasText) events.text(turn.item, null, true);
    for (const [id, call] of calls) events.tool(id, call.name, 'incomplete', call.title, call.output.slice(0, 512), { input: call.input, output: call.output, details: call.title });
    for (const tool of turn.tools) events.tool(tool.key, tool.name, 'incomplete', tool.input.slice(0, 512), '', { input: tool.input, output: '', details: '' });
    clearTurn();
    if (settle) { settledAt = Date.now(); events.settled(false); }
  }
  function logged(step: AgyStep) {
    if (active || loading) return;
    if (step.type === 'USER_INPUT') { endOwnTurn(); return; }
    if (step.type === 'SYSTEM_MESSAGE') {
      const turn = ownTurn(); turn.logged = true; ownTurn();
      events.notice?.(agyTrigger(step.content, flavor.label)); return;
    }
    if (!own?.logged) return;
    const turn = ownTurn();
    if (step.type === 'PLANNER_RESPONSE') {
      const text = squash(step.content);
      if (text && !squash(streamed).includes(text.slice(0, 200))) events.text(randomUUID(), step.content, true);
      if (!turn.acpTools) for (const [i, call] of step.tools.entries()) {
        const tool = { key: `log:${session}:${step.index}:${i}`, name: call.name, input: call.input };
        turn.tools.push(tool); events.tool(tool.key, tool.name, 'running', tool.input.slice(0, 512), '', { input: tool.input, output: '', details: '' });
      }
      // A reply without tool calls is the turn's last step.
      if (!step.tools.length) endOwnTurn(); else ownTurn();
    } else if (step.type === 'GENERIC') {
      // Tool results follow their calls in order.
      const tool = turn.tools.shift(), output = step.content.replace(/^(?:(?:Created|Completed) At: \S+\n)+/, '');
      if (tool) events.tool(tool.key, tool.name, step.status === 'ERROR' ? 'error' : 'success', tool.input.slice(0, 512), output.length <= 512 ? output : `${output.slice(0, 511)}…`, { input: tool.input, output, details: '' });
      ownTurn();
    } else if (step.type === 'ERROR_MESSAGE') endOwnTurn();
  }
  let transcript: ReturnType<typeof tailAgyTranscript> | undefined;
  const mcp = events.messaging && await acpMcp(events.messaging);
  const mcpServers = mcp ? [mcp.descriptor] : [];
  function reportIssue(kind: ProviderFailure['kind'], text: string) {
    events.telemetry({ providerIssue: { provider: flavor.provider, model: model || 'unknown', kind, at: Date.now() } });
    events.notice?.(text);
  }
  const auth = flavor.auth?.();
  let retired = false;
  const pipe = rpc(executable, flavor.args(skipToolApprovals), cwd, (method, p, answer, requestId) => {
    if (!answer && method === '$/cancelRequest') { withdraw(p.id); return; }
    if (answer && method === 'elicitation/create') {
      if (p.sessionId !== session || !active || requestId === undefined) return;
      active.accepted();
      const form = p.mode === 'form' && !!flavor.questionTool && calls.get(p.toolCallId)?.name === flavor.questionTool && agyQuestion(p.requestedSchema);
      if (!form) {
        events.notice?.(`${flavor.label} is waiting on an unsupported input request. No answer was sent. Abort the turn and request a nonsecret question with up to four choices. Use the provider login on the host for credentials.`);
      }
      if (!forms.has(requestId)) {
        forms.set(requestId, { call: p.toolCallId, form: form || undefined, answer });
        if (forms.size === 1) showForm();
      }
      return;
    }
    if (answer) {
      if (method !== 'session/request_permission') { pipe.close(); return; }
      const cancelled = { outcome: { outcome: 'cancelled' } };
      if (p.sessionId !== session || !active && !own) return answer(cancelled);
      active?.accepted(); if (!active) ownTurn();
      const tool = p.toolCall;
      if (!tool || typeof tool.toolCallId !== 'string' || !tool.toolCallId) return answer(cancelled);
      if (!Array.isArray(p.options) || p.options.some((o:any) => !o || typeof o.optionId !== 'string' || !o.optionId)) return answer(cancelled);
      const once = p.options.filter((o: Record<string, unknown>) => o.kind === 'allow_once');
      if (once.length !== 1 || p.options.filter((o: Record<string, unknown>) => o.optionId === once[0].optionId).length !== 1) return answer(cancelled);
      // Only an ACP request_permission with a unique typed allow_once gets this path.
      if (managed === 'pirc-tools' && mode === 'default' && Object.keys(p).every(k => ['sessionId','toolCall','options'].includes(k)) &&
          p.options.every((o:any) => ['allow_once','reject_once','allow_always','reject_always'].includes(o.kind)) && events.toolApprovalReceipt?.(typeof tool.kind === 'string' && /^[a-z_-]{1,32}$/.test(tool.kind) ? tool.kind : 'tool', tool.toolCallId)) return answer({ outcome: { outcome: 'selected', optionId: once[0].optionId } });
      const text = approvalText(`Permission requested on this host:\n${displayText(String(tool.kind ?? 'tool'))}: ${displayText(String(tool.title || tool.name || tool.toolCallId))}\nWorking directory: ${displayJson(cwd)}`, `Arguments: ${displayJson(tool.rawInput ?? tool.args ?? {})}`);
      const read = managed === 'pirc-reads' && mode === 'default' && managedRead(p, events.messaging);
      if (read && events.managedReceipt?.(read, tool.toolCallId)) return answer({ outcome: { outcome: 'selected', optionId: once[0].optionId } });
      const persistent=p.options.filter((o:any)=>o.kind==='allow_always');
      const always=persistent.length===1 && typeof persistent[0].optionId==='string' && p.options.filter((o:any)=>o.optionId===persistent[0].optionId).length===1 ? persistent[0] : undefined;
      const turn = active ?? own;
      void events.approve(text.description,always ? String(always.name || 'Always allow').slice(0,60) : undefined,undefined,text.full).then(choice => {
        const selected=choice==='always' ? always : choice===true ? once[0] : undefined;
        answer(selected && (active ?? own)===turn ? {outcome:{outcome:'selected',optionId:selected.optionId}} : cancelled);
      }).catch(pipe.close);
      return;
    }
    if (method !== 'session/update' || p.sessionId !== session) return;
    if (p.update?.sessionUpdate==='config_option_update') { catalog(p.update.configOptions); events.policyChanged?.(); return; }
    const u = p.update;
    const marker = flavor.modeMarker && u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text' ? flavor.modeMarker.exec(u.content.text) : undefined;
    if (marker) { u.sessionUpdate = 'current_mode_update'; u.currentModeId = marker[1]; }
    if (u?.sessionUpdate === 'current_mode_update') {
      mode = typeof u.currentModeId === 'string' ? u.currentModeId : '';
      if (mode !== 'default') managed = undefined;
      events.policyChanged?.(); return;
    }
    if (u?.sessionUpdate === 'usage_update') { events.telemetry({ context: nativeContext(u.used, u.size) }); return; }
    if (u?.sessionUpdate === 'plan' && Array.isArray(u.entries)) { events.todos?.(nativeTodos(u.entries)); return; }
    if (loading) {
      const role=u.sessionUpdate==='user_message_chunk'?'user':u.sessionUpdate==='agent_message_chunk'?'assistant':undefined;
      if (role === 'user' && flavor.syntheticHistory?.test(u.content?.text)) { flush(); return; }
      if(role && u.content?.type==='text'){if(chunk?.role!==role || chunk?.id!==u.messageId)flush();chunk??={role,id:u.messageId};events.history?.(role,u.content.text,historyIndex,false);} else flush();
      return;
    }
    if (!active) {
      // Late updates from a turn that just ended are not a new turn.
      const starts = u?.sessionUpdate === 'tool_call' || u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text';
      if (!own && (!starts || Date.now() - settledAt < ownTurnTiming.afterTurn)) return;
      if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') {
        const turn = ownTurn(); turn.hasText = true;
        streamed = (streamed + u.content.text).slice(-MAX_STREAMED);
        events.text(turn.item, u.content.text, false); return;
      }
      if (u?.sessionUpdate !== 'tool_call' && u?.sessionUpdate !== 'tool_call_update') return;
      ownTurn().acpTools = true;
    }
    if (active && u.sessionUpdate === 'agent_message_chunk' && u.content.type === 'text') {
      active.messageAt ??= Date.now();
      if (active.noticeText.length <= 256) active.noticeText += u.content.text.slice(0, 257 - active.noticeText.length);
      active.accepted(); active.hasText = true; events.text(active.item, u.content.text, false);
    } else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
      active?.accepted(); const prev=calls.get(u.toolCallId);
      const label=[u.name,prev?.name,u.kind].find(v=>typeof v==='string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(v)) ?? 'tool';
      const title=typeof u.title==='string'?u.title.slice(0,512):prev?.title??'';
      const input = u.rawInput !== undefined ? displayJson(u.rawInput) : prev?.input ?? '';
      const output = Array.isArray(u.content) ? acpToolContent(u.content) : u.rawOutput !== undefined ? displayJson(u.rawOutput) : prev?.output ?? '';
      calls.set(u.toolCallId,{name:label,title,input,output});
      if (label === 'update_steps' && Array.isArray(u.rawInput?.steps)) events.todos?.(nativeTodos(u.rawInput.steps));
      events.tool(u.toolCallId,label,u.status === 'completed' ? 'success' : u.status === 'failed' ? 'error' : 'running',title,output.length <= 512 ? output : `${output.slice(0, 511)}…`,{input,output,details:title});
      if (u.status === 'completed' || u.status === 'failed') {
        for (const [id, pending] of forms) if (pending.call === u.toolCallId) withdraw(id);
        if (submitted.delete(u.toolCallId)) events.notice?.(u.status === 'completed' ? `${flavor.label} completed ${flavor.questionTool} after Starchoir submitted your answer.` : `${flavor.label} reported ${flavor.questionTool} failed after submission. No answer was resent.`);
        calls.delete(u.toolCallId);
      }
      if (own) ownTurn();
    }
  }, () => { transcript?.close(); clearTimeout(own?.timer); own = undefined; clearTurn(); mcp?.close(); if (!retired) events.lost(); }, auth?.env);
  try {
    const init = await pipe.call('initialize', { protocolVersion: 1, clientCapabilities: events.question ? { elicitation: { form: {} } } : {} });
    if (init.protocolVersion !== 1) throw Error('Unsupported ACP version');
    if (auth) {
      if (!Array.isArray(init.authMethods) || !init.authMethods.some((m: any) => m?.id === auth.params.methodId)) throw Error('ACP auth method unavailable');
      await pipe.call('authenticate', auth.params);
    }
    const method = init.agentCapabilities?.loadSession ? 'session/load' : init.agentCapabilities?.sessionCapabilities?.resume ? 'session/resume' : undefined;
    if (resume) {
      if (!method) throw Error('Native resume unavailable');
      session = resume; loading = method === 'session/load';
      const result = await pipe.call(method, { sessionId: resume, cwd, mcpServers });
      flush(); loading=false;
      if (result.sessionId !== undefined && result.sessionId !== resume) throw Error('Session identity mismatch');
      session = resume; readCatalog(result);
    } else { const result = await pipe.call('session/new', { cwd, mcpServers }); session = nativeSessionId.parse(result.sessionId); readCatalog(result); }
    function choices(): ApprovalMode[] {
      if (!modes.includes('default')) return modes;
      return [...modes, ...(events.managedReceipt && hasManagedReads(events.messaging) ? ['pirc-reads'] : []), ...(events.toolApprovalReceipt ? ['pirc-tools'] : [])];
    }
    async function apply(id: ApprovalMode, forceReadback = false) {
      if (!choices().includes(id)) return false;
      const policy = id === 'pirc-reads' || id === 'pirc-tools' ? id : undefined;
      const value = policy ? 'default' : id.replace(/^acp:/, '');
      if (mode !== value || forceReadback) {
        // Legacy session/set_mode has no readback; its success reply is the confirmation.
        if (legacy) { await pipe.call('session/set_mode', { sessionId: session, modeId: value }, AbortSignal.timeout(3000)); mode = value; }
        else catalog((await pipe.call('session/set_config_option', { sessionId: session, configId: 'mode', value }, AbortSignal.timeout(3000))).configOptions);
        if (mode !== value || !modes.includes(nativeId(value))) throw Error('ACP mode not confirmed');
      }
      managed = policy; return true;
    }
    // Busy requests can race a turn boundary or each other. Persist the latest intent
    // before attempting ACP and retry it before the host admits the next queued turn.
    let pending: ApprovalMode | undefined, revision = 0, sequence = Promise.resolve();
    function reconcile() {
      const rev = revision;
      sequence = sequence.then(async () => {
        if (pending === undefined || rev !== revision) return;
        try { if (await apply(pending, true) && rev === revision) pending = undefined; }
        catch { /* Keep the requested mode pending; current is only ACP readback. */ }
        if (rev !== revision) managed = undefined;
        events.policyChanged?.();
      });
      return sequence;
    }
    const saved = resume ? events.policies?.read(resume) : undefined;
    const target = saved ?? flavor.defaultMode(modes);
    if (target && !await apply(target)) throw Error('Requested ACP mode unavailable');
    const path = flavor.transcript?.(session);
    if (path) transcript = tailAgyTranscript(path, logged);
    // Steps the turn logged are consumed as its own before the bridge counts as idle again.
    function endTurn() { transcript?.read(); transcript?.attach(); active = undefined; settledAt = Date.now(); }
    async function cancelTurn(expectedTurnId?: string) {
      if (!active && own && !expectedTurnId) { pipe.notify('session/cancel', { sessionId: session }); endOwnTurn(); return; }
      if (!active || active.ending || active.cancelling || expectedTurnId && (active.item !== expectedTurnId || forms.size)) throw Error('No matching active turn');
      active.cancelling = true;
      const { finished } = active;
      clearTurn(); pipe.notify('session/cancel', { sessionId: session });
      if (await finished !== 'cancelled') throw Error('Cancellation not confirmed');
    }
    let persisted = !!resume || !flavor.saveOnFirstTurn;
    return { id: session, skipToolApprovals, get resumable() { return !!method && persisted; },
      answerQuestion(response: QuestionResponse) {
        const first = forms.entries().next().value;
        if (!first) return;
        const [id, pending] = first, result = pending.form?.encode(response);
        if (!result) return;
        withdraw(id);
        if (result.action === 'accept') submitted.add(pending.call);
        pending.answer(result);
      },
      ...(flavor.quota ? { providerUsage: (signal: AbortSignal) => readAgyAllowance(executable, reportedModel(), signal) } : {}),
      get approvalModes() { return events.policies && modes.includes(nativeId(mode)) ? { current: managed ?? nativeId(mode), choices: choices(), pending, nativeLabels } : undefined; },
      async setApprovalMode(id: ApprovalMode) {
        if (!events.policies || !choices().includes(id)) return false;
        if (active || pending !== undefined) {
          events.policies.write(session, id); pending = id; revision++;
          if (managed !== id) managed = undefined;
          void reconcile(); events.policyChanged?.(); return true;
        }
        if (!await apply(id)) return false;
        events.policies.write(session, id); return true;
      }, exited: pipe.exited, close: pipe.close, settings: { get mode(){return mode;},get levels(){return levels;},get thinking(){return thinking;},async setThinking(id:string){if(active||!levels.includes(id))return false;const result=await pipe.call('session/set_config_option',{sessionId:session,configId:thinkingId,value:id});catalog(result.configOptions);return thinking===id;}, get models(){return models;}, get current(){return reportedModel();}, async select(id:string){ if(active || !models.includes(id)) return false; if (legacy) { await pipe.call('session/set_model',{sessionId:session,modelId:id}); model = id; return true; } const result = await pipe.call('session/set_config_option',{sessionId:session,configId:'model',value:id}); catalog(result.configOptions); return model===id; } },
      async prompt(text: string) {
        if (active) throw Error('ACP turn already active');
        // The log up to here belongs to whatever ran before this prompt.
        transcript?.read(); endOwnTurn(false);
        let accepted!: () => void, fail!: (error: Error) => void;
        const ack = new Promise<void>((resolve, reject) => { accepted = resolve; fail = reject; });
        const finished = pipe.call('session/prompt', { sessionId: session, prompt: [{ type: 'text', text }] }, 0).then(async result => {
          if (!active || typeof result.stopReason !== 'string') throw Error('Turn not confirmed');
          persisted = true;
          active.ending = true; active.accepted(); if (active.hasText) events.text(active.item, null, true);
          const at = active.messageAt;
          const retryAt = !flavor.quota || at === undefined || active.noticeText.length > 256 ? undefined : agyQuotaReset(active.noticeText, at);
          if (at !== undefined && retryAt !== undefined) events.telemetry({ providerIssue: { provider: 'agy', model: model || 'unknown', kind: 'usage_limit', at, retryAt } });
          // Any turn that produced a reply shows the model is answering again.
          else if (result.stopReason === 'end_turn' || active.hasText) events.telemetry({ providerIssue: undefined });
          const usage = nativeTokens(result.usage, 'agy');
          if (usage) events.telemetry({ usage });
          clearTurn();
          if (pending !== undefined) await reconcile();
          endTurn(); events.settled(result.stopReason !== 'end_turn'); return result.stopReason as string;
        }, async error => {
          const kind = flavor.issue && active && !active.ending && error instanceof RpcError ? flavor.issue(error.detail) ?? 'provider_error' : undefined;
          if (!kind || !active) throw error;
          // The harness answered the turn with an error and stays usable.
          active.ending = true; active.accepted(); if (active.hasText) events.text(active.item, null, true);
          reportIssue(kind, `${flavor.label} ended the turn with an error: ${flavor.summarize?.((error as RpcError).detail) || (error as RpcError).detail || 'no details'}`);
          clearTurn();
          if (pending !== undefined) await reconcile();
          endTurn(); events.settled(true); return 'error';
        });
        active = { hasText: false, noticeText: '', item: randomUUID(), accepted, finished };
        void finished.catch(error => { fail(error); pipe.close(); });
        await ack;
      },
      get activeTurnId() { return active && !active.ending && !active.cancelling ? active.item : undefined; },
      abort: () => cancelTurn(),
      cancelTurn,
    };
  } catch (error) {
    const auth = error instanceof RpcError && flavor.issue?.(error.detail) === 'authentication';
    // The caller decides how to present rejected credentials; this bridge is done either way.
    retired = auth; pipe.close();
    throw auth ? new AcpAuthError(flavor.summarize?.(error.detail) || error.detail) : error;
  }
}
