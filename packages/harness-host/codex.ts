import { codexApproval, codexPolicy, codexSandbox } from './codex-approval.ts';
import { approvalText, displayJson, displayText } from './approval-text.ts';
import { codexForm, codexQuestion } from './question-form.ts';
import type { QuestionResponse } from '../protocol/src/index.ts';
import type { approvalModeStore } from './approval-mode.ts';
import type { ApprovalMode } from '../protocol/src/approval-mode.ts';
import { codexWindows, type codexBudgetStore, type CodexBudget } from './codex-context.ts';
import { rpc, UnsupportedMethod } from './rpc.ts';
import { nativeTodos } from './native-tasks.ts';
import { nativeSessionId } from '../protocol/src/native-harness.ts';
import { codexAllowance, nativeContext, nativeTokens } from './usage.ts';
import type { Summary, QuestionRequest } from '../protocol/src/index.ts';

import type { NativeMessaging } from './messaging.ts';
import { starchoirOrientation } from './claude-toolkit.ts';
import { scopedPeerId } from '../protocol/src/local.ts';
import { codexTool } from './codex-tools.ts';

export interface ToolDetail { input?: string; output?: string; details?: string }
/** Row metadata a bridge knows better than the coordinator's argument-based guess. */
export interface ToolMeta { preview?: string; durationMs?: number }
const short = (value: string) => value.length <= 512 ? value : `${value.slice(0, 511)}…`;
export interface Events {
  messaging?: NativeMessaging;
  claudePreferences?: ReturnType<typeof import('./claude-settings.ts').claudePreferences>;
  policies?: ReturnType<typeof approvalModeStore>;
  question?(request: QuestionRequest | 'unsupported' | null, full?: string): void;
  notice?(text: string): void;
  /** Asks for values through the masked secret form and returns them by field name; undefined if dismissed. */
  secretValues?(prompt: string, fields: import('../protocol/src/files.ts').SecretField[]): Promise<Map<string, string> | undefined>;
  /** The harness started a turn by itself (a background task reported back); it ends with settled(). */
  ownTurn?(): void;
  /** A tool call the harness's own auto-approval refused; the operator may still allow it. */
  autoDenied?(denial: { tool: string; title: string; reason: string }): void;
  permissionReceipt?(receipt: import('../protocol/src/claude-receipt.ts').PermissionReceipt, linked: boolean): void;
  policyChanged?(): void;
  toolApprovalReceipt?(tool: string, toolCallId: string): boolean;
  managedReceipt?(tool: string, toolCallId: string): boolean;
  budgets?: ReturnType<typeof codexBudgetStore>;
  telemetry(update: Pick<Summary, 'context' | 'usage' | 'providerIssue'>): void;
  // entry is the native conversation entry a completed row can be rewound or branched from.
  history?(role:'user'|'assistant',text:string|null,index:number,done?:boolean,entry?:string,at?:number,peer?:import('../protocol/src/messages.ts').MessageProvenance):void;
  /** A row the harness added to the conversation itself (a subagent report, a task notice, a system notice): display only. */
  injected?(entry: { uuid?: string; text: string; at?: number; injected: import('./claude-injected.ts').Injected }, history: boolean): void;
  forkOrigin?(id: string): { source: string; at: string } | undefined;
  todos?(tasks: import('../protocol/src/index.ts').TodoTask[]): void;
  subagents?(snapshot: import('../protocol/src/subagents.ts').SubagentSnapshot): void;
  text(id: string, text: string | null, done: boolean, entry?: string): void;
  // full carries complete input/output for on-demand tool details; title/output stay short previews.
  tool(id: string, name: string, state: 'running' | 'success' | 'error' | 'incomplete', title?:string, output?: string, full?: ToolDetail, meta?: ToolMeta): void;
  settled(error: boolean): void;
  lost(): void;
  cancelApproval?(): void;
  approve(description: string, persistentLabel?: string, denialReason?: (reason: string) => void, fullInput?: string): Promise<boolean | 'always'>;
}
function codexRequest(header: string, fields: [string, unknown][]) {
  const body = fields.filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}:\n${typeof v === 'string' ? displayText(v) : displayJson(v)}`).join('\n');
  return approvalText(header, body);
}
export async function codex(executable: string, cwd: string, events: Events, resume?: string) {
  let thread = resume ?? '', turn = '', prompting = false, confirmed = false;
  // Turn IDs in thread order. Entry IDs: a user message is its turn ID, the nth reply in a
  // turn is <turn>_<n>; revert and fork both work on whole turns.
  const turns: string[] = []; let replies = 0;
  // The turn/start response and the turn/started notification arrive in either order.
  const started = (id: string) => { if (!turns.includes(id)) turns.push(id); };
  const turnOf = (entry: string) => turns.includes(entry) ? { id: entry, user: true } : { id: /^(.+)_\d+$/.exec(entry)?.[1] ?? '', user: false };
  let approval: ReturnType<typeof codexApproval> | undefined, completed: (() => void) | undefined;
  const edits = new Map<string, any[]>();
  // Running commands: output so far, published at most once a second while deltas arrive.
  const streams = new Map<string, { item: Record<string, any>; output: string; timer?: ReturnType<typeof setTimeout> }>();
  const endStream = (id: string) => { clearTimeout(streams.get(id)?.timer); streams.delete(id); };
  // Codex retries a failed model connection inside the turn without any visible output; report it until the turn moves on.
  // A final failure stays visible after the turn until the next turn produces output.
  let currentModel = 'unknown', retry: { attempt: number; at: number } | undefined, failed = false;
  const reconnected = (keepFailure = false) => {
    if (!retry && (!failed || keepFailure)) return;
    retry = undefined; if (!keepFailure) failed = false;
    events.telemetry({ providerIssue: undefined });
  };
  const showTool = (item: Record<string, any>, state: 'running' | 'success' | 'error' | 'incomplete', streamed?: string) => {
    const tool = codexTool(item, cwd, streamed);
    if (tool) events.tool(item.id, tool.name, state, short(tool.input), short(tool.output), { input: tool.input, output: tool.output, details: tool.details }, { preview: tool.preview, durationMs: state === 'running' ? undefined : tool.durationMs });
  };
  type CodexResult = { answers: Record<string, { answers: string[] }>; cancelled?: true };
  type Asking = { form: { request: QuestionRequest; full?: string; encode(response: QuestionResponse): CodexResult | undefined }; answer(result: CodexResult): void };
  const asking: Asking[] = [];
  const showQuestion = () => { const first = asking[0]; events.question?.(first ? first.form.request : null, first?.form.full); };
  function clearQuestions() { if (!asking.length) return; for (const a of asking.splice(0)) a.answer({ answers: {}, cancelled: true }); showQuestion(); }
  const pipe = rpc(executable, ['app-server', '--listen', 'stdio://'], cwd, (method, p, answer) => {
    if (answer) {
      if (method === 'item/tool/call') {
        const scoped = prompting && turn && p.threadId === thread && p.turnId === turn && !p.namespace && typeof p.callId === 'string' && p.callId.length > 0 && p.callId.length <= 256;
        const result = scoped && events.messaging ? events.messaging.call(p.tool, p.arguments, scopedPeerId(`${thread}/${turn}`, p.callId)) : { kind: 'error', error: 'unavailable' };
        void Promise.resolve(result).then(value => answer({ success: (value as {kind?: string}).kind !== 'error', contentItems: [{ type: 'inputText', text: JSON.stringify(value) }] })).catch(pipe.close);
      } else if (!prompting || !turn || p.turnId !== turn || p.threadId !== thread || approval?.current === 'never') {
        // Codex's never policy means no escalation; anything else reaches the operator.
        if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') answer({ decision: 'decline' });
        else if (method === 'item/tool/requestUserInput') answer({ answers: {} });
        else if (method === 'item/permissions/requestApproval') answer({ permissions: {}, scope: 'turn' });
        else pipe.close();
      } else if (method === 'item/commandExecution/requestApproval') {
        const exec = Array.isArray(p.proposedExecpolicyAmendment) && p.proposedExecpolicyAmendment.length ? p.proposedExecpolicyAmendment : undefined;
        const host = !exec && Array.isArray(p.proposedNetworkPolicyAmendments) ? p.proposedNetworkPolicyAmendments.find((a: { action?: string; host?: unknown }) => a?.action === 'allow' && typeof a.host === 'string') : undefined;
        const text = codexRequest(`Allow this ${p.kind === 'writeStdin' ? 'terminal input' : 'command'} outside the sandbox once in ${displayJson(cwd)}?`, [
          [p.kind === 'writeStdin' ? 'Input' : 'Command', p.command], ['Working directory', p.cwd !== cwd ? p.cwd : undefined], ['Environment', p.environmentId], ['Kind', p.kind && p.kind !== 'command' ? p.kind : undefined], ['Reason', p.reason],
          ['Network access', p.networkApprovalContext], ['Additional permissions', p.additionalPermissions], ['Proposed command rule', p.proposedExecpolicyAmendment], ['Proposed network rules', p.proposedNetworkPolicyAmendments]]);
        const label = exec ? 'Allow and remember command rule' : host ? `Always allow ${host.host}`.slice(0, 60) : undefined;
        void events.approve(text.description, label, undefined, text.full).then(yes => answer({ decision: !yes || !prompting || turn !== p.turnId ? 'decline' : yes !== 'always' ? 'accept' : exec ? { acceptWithExecpolicyAmendment: { execpolicy_amendment: exec } } : { applyNetworkPolicyAmendment: { network_policy_amendment: host } } })).catch(pipe.close);
      } else if (method === 'item/fileChange/requestApproval') {
        const list: { path?: unknown; kind?: { type?: string; move_path?: string | null }; diff?: unknown }[] = Array.isArray(edits.get(p.itemId)) ? edits.get(p.itemId)! : [];
        const text = codexRequest(`Allow these file changes once in ${displayJson(cwd)}?`, [
          ['Files', list.length ? list.map(c => `${c.kind?.type ?? 'change'} ${c.path}${c.kind?.move_path ? ` -> ${c.kind.move_path}` : ''}`).join('\n') : 'not reported before the approval request'],
          ['Reason', p.reason], ['Write access requested under', p.grantRoot], ['Diff', list.map(c => typeof c.diff === 'string' ? c.diff : '').filter(Boolean).join('\n')]]);
        void events.approve(text.description, undefined, undefined, text.full).then(yes => answer({ decision: yes && prompting && turn === p.turnId ? 'accept' : 'decline' })).catch(pipe.close);
      } else if (method === 'item/tool/requestUserInput') {
        const small = codexQuestion(p.questions), large = small ? undefined : codexForm(p.questions);
        if (!events.question || !small && !large) {
          events.notice?.(events.question ? 'Codex asked a question Starchoir could not read. It received no answer and continues.' : 'Codex asked a question, but content sharing is off. It received no answer and continues.');
          answer({ answers: {} }); return;
        }
        const ask = (form: Asking['form'], done: Asking['answer']) => { asking.push({ form, answer: done }); if (asking.length === 1) showQuestion(); };
        if (small) { ask(small, result => answer({ answers: result.answers })); return; }
        const { form, secrets } = large!;
        const finish = async (result: CodexResult) => {
          if (!result.cancelled && secrets.length && prompting && turn === p.turnId) {
            const values = await Promise.resolve(events.secretValues?.(`Codex asks for ${secrets.length === 1 ? 'a private value' : 'private values'}. They go to Codex without appearing in the conversation.`, secrets.map(s => s.field)))
              .catch((error: Error) => { events.notice?.(`Codex asked for private input: ${error.message}`); return undefined; });
            for (const s of secrets) { const value = values?.get(s.field.name); if (value !== undefined) result.answers[s.id] = { answers: [value] }; }
          }
          answer({ answers: result.answers });
        };
        if (form) ask(form, result => void finish(result).catch(pipe.close)); else void finish({ answers: {} }).catch(pipe.close);
      } else if (method === 'item/permissions/requestApproval') {
        const requested = Object.fromEntries(Object.entries(p.permissions ?? {}).filter(([, v]) => v != null));
        const text = codexRequest(`Grant these additional permissions for this turn in ${displayJson(cwd)}?`, [['Permissions', requested], ['Working directory', p.cwd !== cwd ? p.cwd : undefined], ['Environment', p.environmentId], ['Reason', p.reason]]);
        void events.approve(text.description, undefined, undefined, text.full).then(yes => answer({ permissions: yes && prompting && turn === p.turnId ? requested : {}, scope: 'turn' })).catch(pipe.close);
      } else pipe.close();
      return;
    }
    if (!thread || p.threadId !== thread) return;
    if (method === 'item/fileChange/patchUpdated' && p.turnId === turn) { edits.set(p.itemId, p.changes); return; }
    if (method === 'thread/settings/updated') { approval?.updated(p.threadSettings); return; }
    if (method === 'turn/plan/updated') { events.todos?.(nativeTodos(p.plan)); return; }
    if (method === 'thread/tokenUsage/updated') {
      const usage = p.tokenUsage;
      events.telemetry({ context: nativeContext(usage?.last?.totalTokens, usage?.modelContextWindow), usage: nativeTokens(usage?.total, 'codex') });
      return;
    }
    if (!prompting) return;
    if (method === 'turn/started' && !turn) { turn = nativeSessionId.parse(p.turn.id); started(turn); }
    if (!turn) return;
    if (method === 'turn/completed' && p.turn.id === turn) {
      if (retry) reconnected(true);
      prompting = false; confirmed = false; edits.clear(); for (const id of [...streams.keys()]) endStream(id); clearQuestions(); events.settled(p.turn.status !== 'completed');
      completed?.(); completed = undefined; return;
    }
    if (p.turnId !== turn) return;
    if (method === 'error') {
      const detail = String(p.error?.message ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 200);
      if (p.willRetry) retry = { attempt: (retry?.attempt ?? 0) + 1, at: retry?.at ?? Date.now() };
      else { retry = undefined; failed = true; }
      events.telemetry({ providerIssue: { provider: 'codex', model: currentModel, kind: p.willRetry ? 'reconnecting' : 'provider_error', at: retry?.at ?? Date.now(), ...(retry ? { attempt: retry.attempt } : {}), ...(detail ? { detail } : {}) } });
      return;
    }
    if (method === 'item/agentMessage/delta' || method === 'item/started') reconnected();
    if (method === 'item/agentMessage/delta') events.text(p.itemId, p.delta, false);
    if (method === 'item/completed' && p.item?.type === 'agentMessage') events.text(p.item.id, p.item.text, true, `${turn}_${replies++}`);
    if (method === 'item/started' && p.item?.type === 'fileChange') edits.set(p.item.id, p.item.changes);
    if (method === 'item/started' && p.item?.type === 'commandExecution') streams.set(p.item.id, { item: p.item, output: '' });
    if (method === 'item/commandExecution/outputDelta') {
      const stream = streams.get(p.itemId);
      if (!stream || typeof p.delta !== 'string') return;
      stream.output = (stream.output + p.delta).slice(-40_000);
      stream.timer ??= setTimeout(() => { stream.timer = undefined; if (streams.get(p.itemId) === stream) showTool(stream.item, 'running', stream.output); }, 1000);
    }
    if (method === 'item/started' && p.item?.id) showTool(p.item, 'running');
    // Web search and image items carry no status; completion is their success.
    if (method === 'item/completed' && p.item?.id) { endStream(p.item.id); showTool(p.item, !p.item.status || p.item.status === 'completed' ? 'success' : p.item.status === 'failed' ? 'error' : 'incomplete'); }
  }, events.lost);
  try {
    const init = await pipe.call('initialize', { clientInfo: { name: 'starchoir', version: '1.0' }, ...(events.messaging || events.policies ? { capabilities: { experimentalApi: true } } : {}) }); pipe.notify('initialized', {});
    const catalog = new Map<string,{levels:string[];defaultLevel:string}>();
    let cursor: string | undefined;
    do {
      const page=await pipe.call('model/list',{limit:80,...(cursor?{cursor}:{})});
      for(const m of page.data ?? []) if(!m.hidden && typeof m.model==='string' && /^[\w.-]{1,120}$/.test(m.model)) catalog.set(m.model,{levels:(m.supportedReasoningEfforts??[]).map((e:{reasoningEffort:string})=>e.reasoningEffort).filter((v:string)=>['minimal','low','medium','high','xhigh','max'].includes(v)),defaultLevel:m.defaultReasoningEffort});
      cursor=page.nextCursor || undefined;
    } while(cursor && catalog.size<80);
    let windows: Awaited<ReturnType<typeof codexWindows>> | undefined;
    let saved = resume ? events.budgets?.read(resume) : undefined;
    let override: CodexBudget | undefined;
    if (resume && saved) {
      // A live rejoin ACKs config overrides without applying them. Only use the
      // preference on an exact, unloaded thread whose persisted model still matches.
      const stored = (await pipe.call('thread/read', { threadId: resume, includeTurns: false }, AbortSignal.timeout(4000)).catch(() => ({} as { thread?: undefined }))).thread;
      if (stored?.id === resume && stored.cwd === cwd && stored.status?.type === 'notLoaded' && stored.modelProvider === 'openai' && stored.model === saved.model && catalog.has(saved.model)) {
        windows = await codexWindows(executable, cwd);
        const range = windows.get(saved.model);
        if (range && [range.standard, range.maximum].includes(saved.tokens)) override = saved;
      }
    }
    const selected = (resume ? events.policies?.read(resume) : undefined) ?? 'on-request';
    const policy = codexPolicy(selected), sandbox = codexSandbox(selected);
    const result = await pipe.call(resume ? 'thread/resume' : 'thread/start', { ...(override ? { model: override.model, modelProvider: 'openai', config: { model_context_window: override.tokens } } : {}), ...(resume ? { threadId: resume } : events.messaging ? { dynamicTools: events.messaging.specs.map(s => ({ type: 'function', ...s })) } : {}), ...(events.messaging ? { developerInstructions: starchoirOrientation(events.messaging.specs, resume ? `This conversation's Starchoir session ID is codex:${resume}.` : '') } : {}), cwd, sandbox: sandbox.mode, ...policy });
    if (result.sandbox?.type !== sandbox.policy.type || result.approvalPolicy !== policy.approvalPolicy || result.approvalsReviewer !== policy.approvalsReviewer || result.cwd !== cwd) throw Error('Host policy mismatch');
    thread = nativeSessionId.parse(result.thread.id);
    if (resume && resume !== thread) throw Error('Thread identity mismatch');
    approval = codexApproval(pipe, thread, cwd, selected, () => events.policyChanged?.());
    if (events.policies && init.userAgent) await approval.discover();
    if (override && (result.model !== override.model || result.modelProvider !== 'openai')) throw Error('Context override model mismatch');
    if (saved && !override) { events.budgets?.write(thread); saved = undefined; }
    if (events.budgets && result.modelProvider === 'openai') windows ??= await codexWindows(executable, cwd);
    if (resume && events.history) {
      let index = 0;
      for (const turn of result.thread.turns ?? []) {
        const id = nativeSessionId.safeParse(turn.id).data;
        if (id) turns.push(id);
        let reply = 0;
        for (const item of turn.items ?? []) {
          if (item.type === 'agentMessage' && typeof item.text === 'string') events.history('assistant', item.text, index++, true, id && `${id}_${reply++}`);
          if (item.type === 'userMessage' && Array.isArray(item.content)) {
            const text = item.content.filter((part: {type?: string; text?: string}) => part.type === 'text' && typeof part.text === 'string').map((part: {text: string}) => part.text).join('\n');
            if (text) events.history('user', text, index++, true, id);
          }
        }
      }
    }
    let model=result.model; currentModel = model || 'unknown'; let effort=result.reasoningEffort ?? catalog.get(model)?.defaultLevel, changed=false;
    return { id: thread, close: pipe.close, exited: pipe.exited, resumable: true,
      get approvalModes() { return approval?.modes; },
      async setApprovalMode(mode: ApprovalMode) {
        if (prompting || !events.policies || !await approval?.select(mode)) return false;
        events.policies.write(thread, mode); return true;
      },
      get contextSettings() {
        const range = result.modelProvider === 'openai' && catalog.has(model) && windows?.get(model);
        return range ? { kind: 'resume' as const, ...range, requested: saved?.tokens ?? null, submitted: override?.tokens ?? null } : undefined;
      },
      stageBudget(expected: string, tokens: number | null) {
        const range = this.contextSettings;
        if (!events.budgets || !range || expected !== `codex/${model}` || tokens !== null && ![range.standard, range.maximum].includes(tokens)) return false;
        const next = tokens === null ? undefined : { model, tokens };
        events.budgets.write(thread, next); saved = next; return true;
      },
      async providerUsage(signal: AbortSignal) {
        const selected = model;
        try { return codexAllowance(await pipe.call('account/rateLimits/read', {}, AbortSignal.any([signal, AbortSignal.timeout(8000)])), selected); }
        catch (error) {
          const unavailable = codexAllowance(undefined, selected);
          if (error instanceof UnsupportedMethod) unavailable.reason = 'unsupported';
          return unavailable;
        }
      // Selections apply to the next turn/start, so they can be staged during a turn.
      }, settings:{ whileBusy: true, get models(){return [...catalog.keys()].slice(0,80);}, get current(){return model;},get levels(){return catalog.get(model)?.levels??[];},get thinking(){return effort;},async select(id:string){
        const m = catalog.get(id);
        if (!m || override && id !== model) return false;
        if (saved && id !== model) { events.budgets?.write(thread); saved = undefined; }
        model = id; currentModel = id; if (!m.levels.includes(effort)) effort = m.defaultLevel;
        changed = true; return true;
      },async setThinking(level:string){if(!catalog.get(model)?.levels.includes(level))return false;effort=level;changed=true;return true;}},
      get activeTurnId() { return confirmed ? turn : undefined; },
      async steer(text: string, expectedTurnId: string): Promise<'rejected_scope' | 'invoked' | 'uncertain'> {
        if (!confirmed || !turn || expectedTurnId !== turn) return 'rejected_scope';
        const result = await pipe.call('turn/steer', { threadId: thread, expectedTurnId, input: [{ type: 'text', text, text_elements: [] }] }, AbortSignal.timeout(20_000));
        return result.turnId === expectedTurnId ? 'invoked' : 'uncertain';
      },
      async prompt(text: string) {
        // Retain the observed ID through settlement: completion may precede the start response.
        turn = ''; prompting = true; replies = 0;
        const result = await pipe.call('turn/start', { threadId: thread, ...(changed?{model,effort}:{}), input: [{ type: 'text', text, text_elements: [] }] });
        if (!result.turn?.id || turn && turn !== result.turn.id) throw Error('Turn not confirmed');
        if (prompting) { turn = nativeSessionId.parse(result.turn.id); confirmed = true; }
        started(nativeSessionId.parse(result.turn.id));
        return nativeSessionId.parse(result.turn.id);
      },
      navigation: {
        // A user entry reverts its own turn; a reply keeps its turn and reverts the next one.
        async rewind(entry: string) {
          const { id, user } = turnOf(entry), at = turns.indexOf(id);
          const before = at < 0 ? undefined : user ? id : turns[at + 1];
          if (prompting || !before) return false;
          await pipe.call('thread/revert', { threadId: thread, beforeTurnId: before });
          return true;
        },
        // The fork keeps the entry's whole turn. The app-server that forks keeps the copy's
        // writer even after thread/unsubscribe, so a short-lived one forks and exits before the
        // branch's own bridge resumes the copy.
        async branch(entry: string) {
          const { id } = turnOf(entry);
          if (!turns.includes(id) || prompting && id === turn) return undefined;
          const mode = approval?.current ?? selected;
          const side = rpc(executable, ['app-server', '--listen', 'stdio://'], cwd, (_method, _params, answer) => { if (answer) side.close(); }, () => {});
          try {
            await side.call('initialize', { clientInfo: { name: 'starchoir', version: '1.0' }, capabilities: { experimentalApi: true } }); side.notify('initialized', {});
            const fork = await side.call('thread/fork', { threadId: thread, lastTurnId: id, cwd, sandbox: codexSandbox(mode).mode, ...codexPolicy(mode), excludeTurns: true });
            return { id: nativeSessionId.parse(fork.thread.id) };
          } finally { side.close(); await side.exited; }
        },
      },
      answerQuestion(response: QuestionResponse) {
        const first = asking[0], result = first?.form.encode(response);
        if (!result) return;
        asking.shift(); showQuestion(); first.answer(result);
      },
      // Compaction runs as its own turn; it cannot be steered or redirected.
      async compact() {
        if (prompting) throw Error('Turn in progress');
        turn = ''; prompting = true; replies = 0;
        await pipe.call('thread/compact/start', { threadId: thread });
      },
      async abort() { if (!prompting || !turn) throw Error('No active turn'); await pipe.call('turn/interrupt', { threadId: thread, turnId: turn }); },
      async cancelTurn(expectedTurnId?: string) {
        if (!confirmed || !turn || completed || expectedTurnId && expectedTurnId !== turn) throw Error('No matching active turn');
        const done = new Promise<void>(resolve => { completed = resolve; });
        await pipe.call('turn/interrupt', { threadId: thread, turnId: turn });
        await done;
      },
    };
  } catch (error) { pipe.close(); throw error; }
}
