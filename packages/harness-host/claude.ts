import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { MAX_NATIVE_CAPTURE_ROWS, toolName } from '../protocol/src/index.ts';
import type { Events } from './codex.ts';

import { claudeChain, claudeTranscriptFile, UNANSWERED } from './claude-history.ts';
import { injectedSystem, injectedUser, taskNotice } from './claude-injected.ts';
import { claudeToolkit } from './claude-toolkit.ts';
import { claudePermissions } from './claude-permissions.ts';
import { claudeModels, permissionChoices } from './claude-settings.ts';
import { claudeAllowance, claudeContext, claudeTotals } from './claude-usage.ts';
import { readClaudeAccountUsage } from './claude-quota.ts';
import { ClaudeTaskTracker, liveSubagents, subagentEntryOf } from './native-tasks.ts';
// Claude Code's auto-mode classifier refuses a call with this tool result instead of a permission request.
const AUTO_DENIAL = /^Permission for this action was denied by the Claude Code auto mode classifier\. Reason: (.*?)(?:\. If you have other tasks|$)/s;
import { recordExit } from './exit-log.ts';
import type { SubagentEntry } from '../protocol/src/subagents.ts';

type Frame = Record<string, any>;
const idSchema = z.string().uuid();
const preview = (value: string) => value.length <= 512 ? value : `${value.slice(0, 511)}…`;
// Slash commands replay as their expanded command tag, not the submitted text.
export function sameInput(content: unknown, text: string) {
  if (content === text || Array.isArray(content) && content.length === 1 && content[0]?.type === 'text' && content[0].text === text) return true;
  const command = /^\/([\w:.-]+)(?:\s|$)/.exec(text);
  return !!command && typeof content === 'string' && content.startsWith(`<command-name>/${command[1]}</command-name>`);
}

// A prompt write is not a receipt. On an ambiguous pipe, reject all waiters and
// exit; only the coordinator's ledger, never this transport, handles retries.
export async function claude(executable: string, cwd: string, events: Events, resume?: string) {
  const id = resume === undefined ? randomUUID() : idSchema.parse(resume);
  try {
    const { stdout } = await promisify(execFile)(executable, ['auth', 'status', '--json'], { cwd, timeout: 10_000, maxBuffer: 32_768 });
    if (JSON.parse(stdout).loggedIn !== true) throw Error();
  } catch { throw Error('Claude Code auth status unavailable. Check host-local authentication.'); }

  const { stdout: help } = await promisify(execFile)(executable, ['--help'], { cwd, timeout: 10_000, maxBuffer: 128_000 });
  const choices = permissionChoices(help);
  // A branch exists only as its fork point until its first prompt writes the transcript.
  const origin = resume ? events.forkOrigin?.(id) : undefined;
  const forking = !!origin && !await claudeTranscriptFile(id);
  let mode = resume ? events.policies?.read(id) ?? 'default' : choices.includes('auto') ? 'auto' : 'default';
  if (!choices.includes(mode)) throw Error('Unsupported saved Claude permission mode');
  // The optional switch enables the setter, not bypass itself. Never preselect bypass.
  const arm = help.includes('--allow-dangerously-skip-permissions') && process.getuid?.() !== 0;
  let modeRequest: { id: string; next: string } | undefined;
  let pending: string | undefined, resumable = !!resume && !forking;
  let lastMessage: Frame | undefined, rateEvent: { at: number; info: Frame } | undefined;
  let closed = false, turn = '', promptText = '', initialized = false, ack = false, messageId = '', started = false;
  // Claude Code never tells the model its session ID, and a branch inherits its source's history: say who this is.
  const identity = `This conversation's Starchoir session ID is claude:${id}.` + (origin ? ` It is a branch of claude:${origin.source}, split off at message ${origin.at}; everything before that point is history shared with that session, which keeps running separately under its own ID.` : '');
  const toolkit = events.messaging && await claudeToolkit(events.messaging, () => ack && !closed, identity);
  const child = spawn(executable, ['-p', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json',
    '--include-partial-messages', '--replay-user-messages', ...(arm ? ['--allow-dangerously-skip-permissions'] : []), '--permission-mode', mode, '--permission-prompt-tool', 'stdio',
    ...(toolkit?.args ?? ['--append-system-prompt', identity]), ...(forking ? ['--resume', idSchema.parse(origin!.source), '--resume-session-at', idSchema.parse(origin!.at), '--fork-session', '--session-id'] : [resume ? '--resume' : '--session-id']), id], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  // Only the tail of stderr is kept, to explain an unexpected exit.
  let stderrTail = ''; child.stderr?.on('data', (chunk: Buffer) => { stderrTail = (stderrTail + chunk.toString()).slice(-4000); });
  const exited = new Promise<void>(resolve => child.once('close', () => resolve()));
  const waiting = new Map<string, { resolve(value: Frame): void; reject(e: Error): void; timer: NodeJS.Timeout }>();
  let textBlock: { index: number; key: string } | undefined;
  const tools = new Map<string, { name: string; title: string; input: string }>();
  const taskTracker = new ClaudeTaskTracker();
  // Input written while a turn runs: Claude injects it at the next tool boundary or
  // runs it as a follow-on model turn before reporting idle.
  const steers = new Map<string, string>(), queued = new Set<string>();
  // Displayable chain entries in order, the chain entry before each prompt (a fork point that
  // keeps the previous turn), the latest top-level chain entry and the latest user message.
  const order: { id: string; prompt: boolean }[] = [], before = new Map<string, string>();
  let tail: string | undefined, lastUser: string | undefined;
  // A finished background task makes Claude Code start a follow-up turn a moment later; a restart in that gap loses it.
  let followUpUntil = 0, interrupted: string | undefined;
  // User and assistant text of the whole transcript, for history pages older than the live window.
  let historyEntries: import('./claude-history.ts').HistoryEntry[] = [], historyLoad: Promise<void> | undefined;
  function refreshHistory() {
    historyLoad ??= claudeChain(id).then(chain => { historyEntries = chain.entries; }).catch(() => undefined).finally(() => { historyLoad = undefined; });
  }
  // Agent tasks from task_started until a terminal task_updated or task_notification.
  const agents = new Map<string, SubagentEntry>();
  // Every background task, including shell commands; restarting Claude Code would stop them.
  const tasks = new Set<string>();
  // An agent reports `completed` whenever its own turn ends, even while tasks it started (parent_task_id) still run;
  // it restarts under the same task_id once they report. It stays listed until it and its child tasks are all done.
  const parents = new Map<string, string>(), finished = new Set<string>();
  const childRunning = (id: string) => [...tasks].some(task => parents.get(task) === id);
  function settleAgent(id: string | undefined) {
    if (!id || !finished.has(id) || childRunning(id)) return;
    agents.delete(id); finished.delete(id);
  }
  // Claude Code's complete list of running background tasks; it corrects anything the individual events missed.
  function backgroundList(list: Frame[]) {
    const running = new Set(list.map(task => task?.task_id).filter((id): id is string => typeof id === 'string'));
    // The list holds top-level tasks only; tasks an agent started (with a parent) are tracked by their own events.
    for (const id of [...tasks]) if (!running.has(id) && !parents.has(id)) tasks.delete(id);
    for (const id of running) tasks.add(id);
    for (const id of [...agents.keys()]) if (!tasks.has(id)) { finished.add(id); settleAgent(id); }
    events.subagents?.(liveSubagents([...agents.values()]));
  }
  function taskFrame(m: Frame) {
    if (m.subtype === 'task_started') {
      if (typeof m.task_id === 'string') { tasks.add(m.task_id); finished.delete(m.task_id); }
      if (typeof m.parent_task_id === 'string') parents.set(m.task_id, m.parent_task_id);
      const entry = (m.subagent_type || m.task_type === 'local_agent') && subagentEntryOf(m.task_id, m.subagent_type ?? m.task_type, m.description);
      if (entry) agents.set(m.task_id, entry);
    } else if (m.subtype === 'task_notification' || ['completed', 'failed', 'killed', 'stopped', 'cancelled'].includes(m.patch?.status)) {
      // A subagent's own tasks report to that subagent, not to this conversation.
      const row = m.subtype === 'task_notification' && started && !m.owned_by_subagent ? taskNotice(m) : undefined;
      if (row) events.injected?.({ uuid: typeof m.uuid === 'string' ? m.uuid : randomUUID(), ...row }, false);
      if (tasks.has(m.task_id)) followUpUntil = Date.now() + 45_000;
      tasks.delete(m.task_id);
      if (agents.has(m.task_id)) finished.add(m.task_id);
      settleAgent(m.task_id); settleAgent(parents.get(m.task_id));
      if (!tasks.has(m.task_id) && !childRunning(m.task_id)) parents.delete(m.task_id);
    }
    else return;
    events.subagents?.(liveSubagents([...agents.values()]));
  }
  function close() {
    if (closed) return;
    closed = true; toolkit?.close(); permissions.clear('Claude disconnected', false); child.kill();
    for (const p of waiting.values()) { clearTimeout(p.timer); p.reject(Error('Claude Code disconnected')); }
    waiting.clear(); events.lost();
  }
  function write(frame: Frame) {
    if (closed) throw Error('Claude Code disconnected');
    child.stdin.write(JSON.stringify(frame) + '\n', error => { if (error) close(); });
  }
  // A control request that goes unanswered means Claude Code is wedged. A prompt is different: on a large conversation
  // with a cold cache Claude echoes it only when the model starts answering, which can take well over 30 seconds.
  function exchange(key: string, frame: Frame, patient = false) {
    return new Promise<Frame>((resolve, reject) => {
      write(frame); waiting.set(key, { resolve, reject, timer: patient ? setTimeout(() => { waiting.delete(key); reject(Error('Claude Code has not acknowledged the prompt yet')); }, 10 * 60_000) : setTimeout(() => { recordExit({ harness: 'claude', session: id, reason: 'control request unanswered for 30 s; stopping Claude Code', key }); events.notice?.('Claude Code stopped answering a control request for 30 seconds, so Starchoir stopped it.'); close(); }, 30_000) });
    });
  }
  function observe(key: string, ms: number) {
    return new Promise<boolean>(resolve => waiting.set(key, { resolve: () => resolve(true), reject: () => resolve(false), timer: setTimeout(() => { waiting.delete(key); resolve(false); }, ms) }));
  }
  function received(key: string, value: Frame) {
    const p = waiting.get(key);
    if (p) { clearTimeout(p.timer); waiting.delete(key); p.resolve(value); }
  }
  function control(subtype: string, fields: Frame = {}) {
    const request_id = randomUUID();
    return exchange(`control:${request_id}`, { type: 'control_request', request_id, request: { subtype, ...fields } });
  }
  const permissions = claudePermissions(cwd, events, write, () => ack ? turn : '', use => tools.get(use)?.name, close, () => mode === 'bypassPermissions');
  // Claude Code holds a message from another session when the sessions run in different permission modes.
  // With set_peer_delivery it waits for a person instead of expiring; Starchoir asks in the dashboard.
  const held = new Set<string>();
  function peerHold(m: Frame) {
    const from = String(m.from_name || m.from || 'another session').slice(0, 120);
    if (m.state !== 'held') {
      if (typeof m.hold_id === 'string') held.delete(m.hold_id);
      if (m.state === 'dropped' && m.outcome !== 'denied') events.notice?.(`A message from ${from} was not delivered to this Claude session (${String(m.outcome ?? 'dropped').slice(0, 40)}).`);
      return;
    }
    const id = m.hold_id;
    if (typeof id !== 'string' || held.has(id)) return;
    if (!m.can_deliver) { events.notice?.(`A message from ${from} is held by a Claude Code setting (${String(m.cause ?? 'hold').slice(0, 40)}) and cannot be delivered from here.`); return; }
    held.add(id);
    const scope = m.always_scope && typeof m.always_scope === 'object' ? m.always_scope : undefined;
    const preview = typeof m.preview?.text === 'string' ? `From ${from}${m.preview.is_whole === false ? ' (shortened)' : ''}:\n${m.preview.text}` : undefined;
    let unanswered = false;
    void events.approve(`Message from ${from}, held because that session runs in a different permission mode. Deliver it to this Claude session?`,
      scope ? scope.scope === 'mine' ? 'Always deliver from my sessions' : 'Always deliver from any session' : undefined, () => { unanswered = true; }, preview)
      .then(async choice => {
        // Without a person to answer, the message stays held rather than being dropped.
        if (unanswered || !held.delete(id)) return;
        const reply = await control('decide_held_peer_message', { hold_id: id, decision: choice ? 'deliver' : 'drop', ...(choice === 'always' && scope ? { always: scope } : {}) }).catch(() => undefined);
        if (reply?.subtype !== 'success') events.notice?.(`Claude Code did not accept the decision for the message from ${from}.`);
      });
  }
  function toolStart(block: Frame) {
    if (typeof block.id !== 'string' || !toolName.safeParse(block.name).success) return;
    const updatedTodos = block.input && typeof block.input === 'object' ? taskTracker.apply(block.name, block.input as Record<string, unknown>) : undefined;
    if (updatedTodos) events.todos?.(updatedTodos);
    const input = block.input && Object.keys(block.input).length ? JSON.stringify(block.input, null, 2) : '';
    const title = input ? preview(JSON.stringify(block.input)) : '';
    tools.set(block.id, { name: block.name, title, input }); events.tool(block.id, block.name, 'running', title, '', { input });
  }
  function stream(e: Frame) {
    if (e.type === 'message_start') { messageId = e.message.id; textBlock = undefined; }
    if (e.type === 'content_block_start') {
      if (e.content_block.type === 'text') textBlock = { index: e.index, key: `${turn}/${messageId}/${e.index}` };
      if (e.content_block.type === 'tool_use') toolStart(e.content_block);
    }
    if (textBlock && textBlock.index === e.index && e.type === 'content_block_delta' && e.delta.type === 'text_delta') events.text(textBlock.key, e.delta.text, false);
    if (textBlock && textBlock.index === e.index && e.type === 'content_block_stop') { events.text(textBlock.key, null, true); textBlock = undefined; }
  }
  function frame(m: Frame) {
    if (m.session_id !== undefined && m.session_id !== id) throw Error('Claude Code session mismatch');
    if (m.type === 'control_response') {
      // The matching system/status may already be in the same stdout chunk.
      if (modeRequest && m.response.request_id === modeRequest.id && m.response.subtype === 'success') {
        if (m.response.response?.mode !== modeRequest.next) throw Error('Claude permission mode readback mismatch');
        mode = modeRequest.next; events.policyChanged?.();
      }
      received(`control:${m.response.request_id}`, m.response); return;
    }
    if (m.type === 'control_request') {
      const key = idSchema.parse(m.request_id);
      if (m.request.subtype === 'can_use_tool') permissions.request(key, m.request);
      else {
        // Never fail silently: the operator sees what Claude Code asked for, e.g. approval for a held cross-session message.
        const subtype = typeof m.request?.subtype === 'string' ? m.request.subtype.slice(0, 80) : 'unknown';
        console.error(`Unsupported Claude Code host request: ${subtype}`);
        events.notice?.(`Claude Code asked Starchoir to handle "${subtype}", which Starchoir does not support yet. It was declined.`);
        write({ type: 'control_response', response: { request_id: key, subtype: 'error', error: 'Unsupported Claude Code host request' } });
      }
      return;
    }
    if (m.type === 'control_cancel_request') { permissions.cancelled(m.request_id); return; }
    if (m.session_id !== id || m.parent_tool_use_id) return;
    if (m.type === 'system' && m.subtype === 'peer_message_hold') { peerHold(m); return; }
    if (m.type === 'system' && typeof m.task_id === 'string') { taskFrame(m); return; }
    if (m.type === 'system' && m.subtype === 'background_tasks_changed' && Array.isArray(m.tasks)) { backgroundList(m.tasks); return; }
    if (m.type === 'rate_limit_event' && m.rate_limit_info) { rateEvent = { at: Date.now(), info: m.rate_limit_info }; return; }
    if (m.type === 'system' && m.permissionMode && m.permissionMode !== mode) throw Error('Unexpected Claude permission mode');
    if (m.type === 'system' && m.subtype === 'init') initialized = m.permissionMode === mode;
    if (m.type === 'command_lifecycle' && typeof m.command_uuid === 'string') {
      if (m.state === 'queued') { queued.add(m.command_uuid); received(`ack:${m.command_uuid}`, m); }
      else if (m.state !== 'started') queued.delete(m.command_uuid);
      return;
    }
    // What Claude Code adds to the conversation itself also arrives here: a subagent's or another session's message as a
    // replayed user frame carrying its origin and transcript uuid, its own notices as system frames. Display only.
    if (started && m.type === 'user' && typeof m.uuid === 'string' && m.uuid !== turn && !steers.has(m.uuid) && (m.origin?.kind === 'peer' || m.origin?.kind === 'task-notification')) {
      const row = injectedUser(m);
      if (row) events.injected?.({ uuid: m.uuid, ...row }, false);
      tail = m.uuid; return;
    }
    if (started && m.type === 'system') {
      const row = injectedSystem(m);
      if (row) events.injected?.({ uuid: typeof m.uuid === 'string' ? m.uuid : randomUUID(), ...row }, false);
    }
    // Claude Code starts a turn on its own when a background task reports back: a fresh init, then its reply.
    // Adopt it so the session reads as busy (no reload or queued prompt cuts in) and the reply shows live.
    if (!turn && started && initialized && m.type === 'system' && m.subtype === 'init') {
      turn = randomUUID(); promptText = ''; ack = true; events.ownTurn?.();
    }
    if (!turn) return;
    if (m.type === 'user' && m.isReplay === true && initialized && (m.uuid === turn || steers.has(m.uuid))) {
      if (m.message?.role !== 'user' || !sameInput(m.message?.content, m.uuid === turn ? promptText : steers.get(m.uuid)!)) {
        throw Error('Claude Code replay does not match submitted input');
      }
      received(`ack:${m.uuid}`, m);
      lastUser = m.uuid;
      if (m.uuid !== turn) { steers.delete(m.uuid); tail = m.uuid; return; }
      before.set(m.uuid, tail ?? ''); order.push({ id: m.uuid, prompt: true }); tail = m.uuid;
      resumable = true; ack = true; received(`prompt:${turn}`, m); return;
    }
    if (m.type === 'result') {
      // A background-task turn can finish while our input is still queued behind it.
      if (!ack && queued.has(turn)) return;
      if (!ack) throw Error('Claude Code did not acknowledge input');
      events.telemetry({ usage: claudeTotals(m), context: claudeContext(lastMessage, m.modelUsage) });
      lastMessage = undefined;
      for (const [key, t] of tools) events.tool(key, t.name, 'incomplete', t.title);
      tools.clear(); textBlock = undefined;
      if (steers.size) return;
      permissions.clear('turn completed', false); permissions.end();
      const finished = turn; turn = ''; promptText = ''; ack = false;
      if (!tasks.size) followUpUntil = 0;
      events.settled(m.is_error !== false || m.subtype !== 'success'); received(`result:${finished}`, m); refreshHistory(); return;
    }
    if (!ack) return;
    if (m.type === 'stream_event') stream(m.event);
    if (m.type === 'assistant') {
      lastMessage = { model: m.message.model, usage: m.message.usage };
      // CLI emits a final assistant snapshot for each completed block, just
      // before content_block_stop. Correct its delta row rather than appending it.
      if (typeof m.uuid === 'string') tail = m.uuid;
      for (const [index, block] of m.message.content.entries()) {
        const entry = typeof m.uuid === 'string' && !order.some(e => e.id === m.uuid) ? m.uuid : undefined;
        if (block.type === 'text' && entry) order.push({ id: entry, prompt: false });
        if (block.type === 'text') events.text(textBlock && messageId === m.message.id ? textBlock.key : `${turn}/${m.uuid}/${index}`, m.message.model === '<synthetic>' && block.text.trim() === 'No response requested.' ? UNANSWERED : block.text, true, entry);
        if (block.type === 'tool_use') toolStart(block);
      }
    }
    if (m.type === 'user' && typeof m.uuid === 'string') tail = m.uuid;
    if (m.type === 'user' && Array.isArray(m.message.content)) for (const block of m.message.content) {
      if (block.type === 'tool_result') permissions.completed(block.tool_use_id);
      const t = tools.get(block.tool_use_id);
      if (block.type !== 'tool_result' || !t) continue;
      const output = typeof block.content === 'string' ? block.content : Array.isArray(block.content) ? block.content.map((part: Frame) => part?.type === 'text' ? part.text : JSON.stringify(part)).join('\n') : JSON.stringify(block.content ?? '');
      events.tool(block.tool_use_id, t.name, block.is_error ? 'error' : 'success', t.title, preview(output), { input: t.input, output });
      const denied = block.is_error ? AUTO_DENIAL.exec(output) : null;
      if (denied) events.autoDenied?.({ tool: t.name, title: t.title, reason: denied[1].trim() });
      tools.delete(block.tool_use_id);
    }
  }
  child.on('error', close).on('close', (code: number | null, signal: string | null) => {
    if (!closed) {
      const last = stderrTail.trim().split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 400);
      recordExit({ harness: 'claude', session: id, code, signal, stderr: stderrTail.slice(-2000) });
      events.notice?.(`Claude Code exited unexpectedly (${signal ? `signal ${signal}` : `exit code ${code}`}).${last ? ` Last output: ${last}` : ''}`);
    }
    close();
  }); child.stdin.on('error', close);
  child.stdout.on('end', close).on('error', close);
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
    if (!closed && line.trim()) try { frame(JSON.parse(line)); } catch { close(); }
  });
  try {
    const init = await control('initialize');
    // A host policy may downgrade a fresh Auto launch to the native manual policy.
    if (!resume && mode === 'auto' && init.response?.current_permission_mode === 'default') {
      mode = 'default'; choices.splice(choices.indexOf('auto'), 1);
    }
    if (init.subtype !== 'success' || init.response?.current_permission_mode !== mode) throw Error('Unsupported Claude Code initialization or permission mode');
    // Older Claude Code answers an unknown subtype; holds then expire as before.
    await control('set_peer_delivery', { shows_held_messages: true }).catch(() => undefined);
    const settings = await claudeModels(init.response, control, () => !!turn, id, events.claudePreferences);
    if (!resume && mode === 'auto') events.policies?.write(id, mode);
    if (resume) {
      const chain = forking ? await claudeChain(origin!.source, undefined, origin!.at) : await claudeChain(id);
      historyEntries = chain.entries;
      // A restart that cut a turn short leaves the last message unanswered (or answered only by Claude Code's placeholder).
      const spoken = chain.entries.filter(entry => !entry.injected), last = spoken.at(-1), prior = spoken.at(-2);
      // A branch or rewind ends on a user message by design; only a plain resume counts.
      if (!forking && !process.env.STARCHOIR_NATIVE_NAVIGATION) interrupted = last?.role === 'user' ? last.text : last?.role === 'assistant' && last.text === UNANSWERED && prior?.role === 'user' ? prior.text : undefined;
      for (const entry of spoken) if (entry.uuid) {
        order.push({ id: entry.uuid, prompt: entry.role === 'user' });
        if (entry.role === 'user') { lastUser = entry.uuid; if (entry.parent) before.set(entry.uuid, entry.parent); }
      }
      if (chain.todos?.length) { taskTracker.restore(chain.todos); events.todos?.(chain.todos); }
      tail = chain.leaf;
      // Older rows would be evicted from the capture window immediately.
      const history = chain.entries, start = Math.max(0, history.length - MAX_NATIVE_CAPTURE_ROWS);
      if (events.history) for (let index = start; index < history.length; index++) {
        const entry = history[index];
        if (entry.injected) events.injected?.({ ...entry, injected: entry.injected }, true);
        else events.history(entry.role === 'assistant' ? 'assistant' : 'user', entry.peer?.text ?? entry.text, index, true, entry.uuid, entry.at, entry.peer?.provenance);
      }
    }
    started = true;
    return { id, close, exited, settings, cancelPermissions: permissions.clear, answerQuestion: permissions.answer, get backgroundTasks() { return tasks.size + (Date.now() < followUpUntil ? 1 : 0); }, get historyEntries() { return historyEntries; }, get interrupted() { return interrupted; },
      get resumable() { return resumable; },
      // The account's catalog lists 1M-context variants as "<model>[1m]"; their base models use the standard window.
      get contextSettings() {
        const choices = settings.models.flatMap(model => {
          const base = /^(.+)\[1m\]$/i.exec(model)?.[1];
          return base ? [...(settings.models.includes(base) ? [{ model: `claude/${base}`, capacity: 200_000 }] : []), { model: `claude/${model}`, capacity: 1_000_000 }] : [];
        }).filter(choice => choice.model.length <= 192);
        return choices.length ? { kind: 'models' as const, choices } : undefined;
      },
      get approvalModes() { return { current: mode, choices, pending }; },
      async setApprovalMode(next: string) {
        if (modeRequest || !choices.includes(next) || !events.policies) return false;
        if (next === mode) { events.policies.write(id, mode); pending = undefined; return true; }
        const request_id = randomUUID(); modeRequest = { id: request_id, next };
        const reply = await exchange(`control:${request_id}`, { type: 'control_request', request_id, request: { subtype: 'set_permission_mode', mode: next } }).finally(() => { modeRequest = undefined; });
        if (reply.subtype === 'success') {
          pending = undefined;
        } else if (reply.subtype === 'error' && (
          next === 'bypassPermissions' && !arm && /not launched with --dangerously-skip-permissions/.test(reply.error) ||
          /(?:unknown|unsupported) (?:control request|subtype).*set_permission_mode/i.test(reply.error)
        )) pending = next;
        else return false;
        events.policies.write(id, next); return true;
      },
      async providerUsage(signal: AbortSignal) {
        const model = settings.current ?? '';
        // Unlike a prompt/setter, a slow telemetry request must never close the pipe.
        const request_id = randomUUID(), key = `control:${request_id}`;
        const cancel = () => received(key, {});
        const response = await new Promise<Frame>((resolve, reject) => {
          waiting.set(key, { resolve, reject, timer: setTimeout(cancel, 5000) });
          signal.addEventListener('abort', cancel, { once: true });
          if (signal.aborted) cancel();
          else write({ type: 'control_request', request_id, request: { subtype: 'get_usage', skip_behaviors: true } });
        }).finally(() => signal.removeEventListener('abort', cancel));
        return readClaudeAccountUsage(claudeAllowance(model, response.subtype === 'success' ? response.response : undefined, rateEvent));
      },
      get activeTurnId() { return ack && turn ? turn : undefined; },
      async steer(text: string, expectedTurnId: string): Promise<'rejected_scope' | 'invoked' | 'uncertain'> {
        if (!ack || !turn || expectedTurnId !== turn || closed) return 'rejected_scope';
        const uuid = randomUUID(), seen = observe(`ack:${uuid}`, 20_000);
        steers.set(uuid, text);
        write({ type: 'user', uuid, session_id: id, parent_tool_use_id: null, message: { role: 'user', content: text } });
        return await seen ? 'invoked' : 'uncertain';
      },
      async cancelTurn(expectedTurnId?: string) {
        if (!ack || !turn || steers.size || expectedTurnId && expectedTurnId !== turn) throw Error('No matching active turn');
        const done = observe(`result:${turn}`, 60_000);
        permissions.clear('turn interrupted');
        const reply = await control('interrupt');
        if (reply.subtype !== 'success' || reply.response?.still_queued?.length || !await done) throw Error('Cancellation not confirmed');
      },
      // The /compact replay arrives only once compaction ends; its queue receipt is the ack.
      async compact() {
        if (turn) throw Error('Claude Code turn in progress');
        turn = randomUUID(); promptText = '/compact';
        const seen = observe(`ack:${turn}`, 30_000);
        write({ type: 'user', uuid: turn, session_id: id, parent_tool_use_id: null, message: { role: 'user', content: promptText } });
        if (!await seen) { close(); throw Error('Claude Code did not acknowledge compaction'); }
      },
      async prompt(text: string) {
        if (turn) throw Error('Claude Code turn in progress');
        const uuid = turn = randomUUID(); promptText = text;
        await exchange(`prompt:${turn}`, { type: 'user', uuid: turn, session_id: id, parent_tool_use_id: null, message: { role: 'user', content: text } }, true);
        return uuid;
      },
      navigation: {
        // A user entry is cut with its own turn; an assistant entry keeps its turn, so the cut
        // falls on the next prompt. Claude refuses a stale last-seen user message.
        async rewind(entry: string): Promise<true | string> {
          const at = order.findIndex(e => e.id === entry);
          if (at < 0) return 'Claude Code does not know that message.';
          // Claude Code cuts at the start of a turn: an assistant message rewinds to the next prompt.
          const target = order[at].prompt ? entry : order.slice(at + 1).find(e => e.prompt)?.id;
          if (!target) return 'there is no later prompt to cut at; Claude Code rewinds to the start of a turn. Choose a later prompt or an earlier reply.';
          if (turn || closed) return 'Claude Code is busy.';
          if (!resumable || !lastUser) return 'this conversation has no saved turn to rewind yet.';
          const reply = await control('rewind_conversation', { target_message_uuid: target, last_seen_user_message_uuid: lastUser });
          return reply.subtype === 'success' && reply.response?.rewound === true ? true : `Claude Code refused: ${String(reply.response?.error ?? reply.error ?? 'unknown reason').slice(0, 160)}.`;
        },
        // The branch keeps the entry's whole turn: it resumes up to the chain entry before the
        // next prompt, or the current leaf when the entry is in the last, settled turn.
        branch(entry: string) {
          const at = order.findIndex(e => e.id === entry);
          if (at < 0) return undefined;
          const next = order.slice(at + 1).find(e => e.prompt);
          const point = next ? before.get(next.id) : turn ? undefined : tail;
          if (!point) return undefined;
          return { id: randomUUID(), origin: resumable || !origin ? { source: id, at: point } : { source: origin.source, at: point } };
        },
      },
      async abort() { permissions.clear('turn interrupted'); return (await control('interrupt')).subtype === 'success'; },
      /** Moves a running Bash or Agent call to the background; the turn continues and the result arrives as a task notification. */
      async background(toolUseId: string) { const reply = await control('background_tasks', { tool_use_id: toolUseId }); return reply.subtype === 'success' && (reply.response as { backgrounded?: boolean } | undefined)?.backgrounded === true; },
    };
  } catch (e) { close(); throw e; }
}
