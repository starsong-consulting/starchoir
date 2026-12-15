import '../../protocol/src/legacy-env.ts';
import { ProviderLogin } from '../../protocol/src/provider-login.ts';
import { ClaudeLogin } from '../../protocol/src/claude-login.ts';
import { VERSION, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { randomUUID, createHash } from 'node:crypto';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { navigationReceipt } from '../../protocol/src/tree.ts';
import { join, resolve } from 'node:path';
import { machineConfig, questionRequest, type Activity, type QuestionRequest } from '../../protocol/src/index.ts';
import { readPrivate, writePrivate, agentStateDir } from '../../protocol/src/local.ts';
import { AgentClient } from './client.ts';
import { readRepoProfiles } from './repo-profiles.ts';
import { inspectLaunchDirectory } from '../../protocol/src/launch-directory.ts';
import { migrationPlanTool } from './migration-plan.ts';
import { SessionMigration } from './migration.ts';
import { SessionFiles, referencedUploadPaths } from './files.ts';
import { fileTools } from './file-tools.ts';
import { plotGraphTool } from './plot-graph.ts';
import { filePresentation } from './file-presentation.ts';
import { starchoirUsage } from './starchoir-usage.ts';
import { SecretRequests, secretTool } from './secrets.ts';
import { registerConversationRecords } from './conversation-records.ts';
import { FormRequests, registerForms } from './forms.ts';
import { registerWorkflows } from './workflows.ts';
import { projectTools } from './projects.ts';
import { wakeupTools } from './wakeups.ts';
import { bindLaunch } from './session-metadata.ts';
import { acquireSessionLock } from '../../protocol/src/launch.ts';
import { configuredHarnesses } from '../../protocol/src/launch.ts';
import { canResumeSessions, resumeSession } from './resume.ts';
import { launchPi } from '../../protocol/src/launch.ts';
import { sessionTree } from './tree.ts';
import { HistoryReader } from './history.ts';
import { applyNewSession, captureSessionName, clearContext, contextRoot, restoreSessionName } from './new-session.ts';
import { requiresUserInput } from './ui-prompt.ts';
import { CompactionState } from './compaction-state.ts';
import { NativeDialogs } from './native-dialogs.ts';
import { BackgroundActivity } from './background-activity.ts';
import { SubagentMonitor } from './subagents.ts';
import { slashCommands } from './commands.ts';
import { peerListener, peerTools } from './peers.ts';
import { clawTool } from './claw.ts';
import { releaseIdleWake } from './idle-wake.ts';
export { coordinatorPeers, requestPeer } from './peers.ts';
import type { Control } from '../../protocol/src/index.ts';
import type { Command, Outcome } from '../../protocol/src/index.ts';
import { Ledger } from './ledger.ts';
import { PiBudgets } from './context-budget.ts';
import { refreshModelCatalog, getSummary, invokeControl } from './adapter.ts';
import { ToolActivityTracker } from './tool-activity.ts';
import { ToolCancellation, toolCancellationSupported } from './tool-cancellation.ts';
import { branchSession } from './branch-session.ts';
import { initialHistory, findToolRows, LiveCapture } from './live-content.ts';
import { historyTasks, tasksFromDetails } from './todos.ts';
import { ProviderMonitor } from './provider-usage.ts';
import { managedControlAllowed, managedInput, remoteModeAllowed, type ManagedRpcHost } from './managed-rpc.ts';
import { indexedArchive, archivePointer, vibeHandoff } from './source-archive.ts';
import { attentionTool } from './attention.ts';
import { focusTool } from './focus.ts';

import { conversationGoals } from './goals.ts';
export default function remoteAgent(pi: ExtensionAPI) {
  let client: AgentClient | undefined;
  const currentGoal = conversationGoals(pi, () => client?.refresh());
  const attention = attentionTool(pi, () => client?.refresh(), () => !!client?.supportsAttention);
  const focus = focusTool(pi, () => client?.refresh());
  const managedRpc = process.env.STARCHOIR_MANAGED_RPC === '1';
  let managedHost: ManagedRpcHost | undefined;
  for (const name of ['starchoir:managed-rpc-host', 'conning:managed-rpc-host', 'pi-remote:managed-rpc-host']) pi.events.on(name, value => {
    if (managedRpc && value && typeof value === 'object' && typeof (value as { input?: unknown }).input === 'function') managedHost = (value as { input: ManagedRpcHost }).input;
  });
  migrationPlanTool(pi, () => client?.refresh());
  let peerUnsubscribe: (() => void) | undefined;
  peerTools(pi, (operation, signal) => client?.peer(operation, signal) ?? Promise.resolve({ kind: 'error', error: 'unavailable' }));
  let ledger: Ledger | undefined;
  let budgets: PiBudgets | undefined;
  let files: SessionFiles | undefined;
  let migration: SessionMigration | undefined;
  fileTools(pi, () => files);
  plotGraphTool(pi);
  filePresentation(pi, () => client?.isStopped === false ? files : undefined);
  starchoirUsage(pi, () => !managedRpc && client?.isStopped === false, model => client?.agentProfile(model), () => files?.scratchpadPath);
  let subagents: SubagentMonitor | undefined;
  let current: ExtensionContext | undefined;
  let runtime = '';
  let waiting = false;
  let running = false;
  // Steering and follow-ups that arrived while Pi could not take input.
  let heldInputs = 0, heldInput: Promise<void> = Promise.resolve();
  // Identifies the current agent run, so a redirect cancels only the turn the operator saw.
  let turnId: string | undefined;
  let redirecting = false;
  const settleWaiters = new Set<() => void>();
  function releaseSettleWaiters() { for (const resolve of settleWaiters) resolve(); settleWaiters.clear(); }
  let waitingForInput = false;
  let terminalUi: import('../../protocol/src/index.ts').Summary['terminalUi'];
  const compaction = new CompactionState();
  const usage = new ProviderMonitor();
  let background: BackgroundActivity | undefined;
  let tools: ToolActivityTracker | undefined;
  const toolCancellation = new ToolCancellation(pi, () => current);
  let capture: LiveCapture | undefined;
  let pendingQuestion: QuestionRequest | undefined;
  let nativeDialogs: NativeDialogs | undefined;
  const secrets = new SecretRequests(request => {
    if (request && (!client || !contentEnabled || pendingQuestion || !files)) return false;
    if (!request && !pendingQuestion?.secret) return false;
    pendingQuestion = request ?? undefined; client?.question(request); client?.refresh(); return true;
    }, () => client?.supportsSecretForms === true);
  secretTool(pi, secrets, () => files);
  registerConversationRecords(pi, () => client);
  const forms = new FormRequests(request => {
    if (request && (!client?.supportsForms || !contentEnabled || (pendingQuestion && pendingQuestion.id !== request.id))) return false;
    if (!request && !pendingQuestion?.form) return false;
    pendingQuestion = request ?? undefined; client?.question(request); client?.refresh(); return true;
  });
  registerForms(pi, forms);
  registerWorkflows(pi, () => client);
  projectTools(pi, () => client);
  wakeupTools(pi, () => client);
  let lifecycleTimer: ReturnType<typeof setTimeout> | undefined;
  let lifecyclePending = false;
  let reloadTimer: ReturnType<typeof setTimeout> | undefined;
  let reloadPending = false;
  let pendingNavigation: Command | undefined;
  let pendingNew: Command | undefined;
  let pendingClear: { frame: Command; leaf: string | null; target: string } | undefined;
  let clearing = false;
  let pendingNewName: { name?: string } | undefined;
  let navigationTimer: ReturnType<typeof setTimeout> | undefined;
  let navigation: { command: string; source: string } | undefined;
  const contentEnabled = process.env.STARCHOIR_CONTENT !== 'off';
  let status = 'not configured';
  const stateDir = agentStateDir();
  clawTool(pi, stateDir, (operation, signal) => client?.peer(operation, signal) ?? Promise.resolve({ kind: 'error', error: 'unavailable' }));
  function navigationPath(file: string) { return join(stateDir, `navigation-${createHash('sha256').update(file).digest('hex')}.json`); }
  function show(value: string) { status = value; if (current?.hasUI) current.ui.setStatus('starchoir', `Remote: ${value}`); }
  let releaseSessionLock: (() => void) | undefined;
  function stop() { releaseSessionLock?.(); releaseSessionLock = undefined; toolCancellation.dispose(); secrets.cancel(); forms.cancel(); terminalUi = undefined; nativeDialogs?.dispose(); nativeDialogs = undefined; compaction.finish(); subagents?.stop(); subagents = undefined; clearTimeout(lifecycleTimer); lifecycleTimer = undefined; lifecyclePending = false; clearTimeout(navigationTimer); navigationTimer = undefined; pendingNavigation = undefined; pendingNew = undefined; pendingClear = undefined; if (reloadTimer) clearTimeout(reloadTimer); reloadTimer = undefined; reloadPending = false; client?.stop(); client = undefined; files?.dispose(); files = undefined; void migration?.dispose(); migration = undefined; pendingQuestion = undefined; budgets = undefined; ledger?.close(); ledger = undefined; }
  function scheduleReload() {
    if (!reloadPending || reloadTimer) return;
    const generation = runtime; const localId = current?.sessionManager.getSessionId();
    reloadTimer = setTimeout(() => {
      reloadTimer = undefined;
      if (!reloadPending || !current || runtime !== generation || current.sessionManager.getSessionId() !== localId) { reloadPending = false; return; }
      if (!current.isIdle() || (current.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion || compaction.active || lifecyclePending || pendingNavigation || pendingNew) { scheduleReload(); return; }
      pi.sendUserMessage('/starchoir-apply-reload', { expandPromptTemplates: true });
    }, 250);
  }
  function connect() {
    // Explicit recovery reloads repaired configuration but preserves this runtime and its durable ledger.
    if (client?.isStopped) stop();
    if (!current || client) return;
    try {
      const config = machineConfig.parse(JSON.parse(readPrivate(join(stateDir, 'machine.json'))));
      ledger = new Ledger(stateDir);
      const context = current;
      const generation = runtime;
      const localId = context.sessionManager.getSessionId();
      if (!managedRpc) { releaseSessionLock?.(); releaseSessionLock = acquireSessionLock(stateDir, localId); }
      if (!managedRpc) budgets = new PiBudgets(pi, ledger.db, localId);
      const history = new HistoryReader();
      const sessionLedger = ledger;
      const inScope = () => ledger === sessionLedger && !!current && runtime === generation && current.sessionManager.getSessionId() === localId;
      const inputBlocked = (peer: boolean) => !!current && ((peer || managedRpc) && compaction.active || !running && (compaction.active || !current.isIdle()));
      function enqueue(peer: boolean, deliver: () => Outcome): Promise<Outcome> {
        heldInputs++; client?.refresh();
        const turn = heldInput.then(async (): Promise<Outcome> => {
          const deadline = Date.now() + 30 * 60_000;
          while (inScope() && inputBlocked(peer) && (peer || Date.now() < deadline)) await new Promise(resolve => setTimeout(resolve, 100));
          return inScope() ? deliver() : 'rejected_scope';
        });
        const release = () => { heldInputs--; client?.refresh(); };
        heldInput = turn.then(release, release);
        return turn;
      }
      const deliverPeer = (ref: Pick<Command, 'runtime' | 'id' | 'seq'>) => enqueue(true, () =>
        sessionLedger.deliverHeldPeer(ref, config.machine, localId, frame => {
          if (lifecyclePending || redirecting) return 'rejected_busy';
          if (managedRpc) return managedInput(frame, managedHost) ?? 'rejected_scope';
          return invokeControl(pi, current!, frame.control, undefined, frame.peer, message => {
            capture?.message(message, 'start'); capture?.message(message, 'end');
          });
        }) ?? 'uncertain');
      if (!managedRpc && canResumeSessions() && contentEnabled) migration = new SessionMigration(join(stateDir, 'migrations'), () => current, { stateDir });
      if (contentEnabled && !managedRpc) { try { files = new SessionFiles(stateDir, context.cwd, localId, () => referencedUploadPaths(context.sessionManager.getEntries())); } catch { files = undefined; } }
      client = new AgentClient({ config, runtime, compactionHold: true, resumePeer: deliverPeer, ...(!managedRpc ? { repoProfiles: () => readRepoProfiles((current ?? context).cwd) } : {}), ...(!managedRpc && canResumeSessions() ? {providerLogin:new ProviderLogin(), claudeLogin:new ClaudeLogin()} : {}), sourceArchive: !managedRpc, exactSourceArchive: !managedRpc, version: VERSION, receipts: commands => current && runtime === generation && current.sessionManager.getSessionId() === localId ? ledger?.receipts(runtime, commands) ?? [] : [], peers: true, harnesses: !managedRpc && canResumeSessions() ? configuredHarnesses() : [], messageChannels: typeof pi.sendMessage === 'function', resumeSessions: !managedRpc && canResumeSessions(), branchSessions: !managedRpc && contentEnabled && context.hasUI && canResumeSessions(), ...(!managedRpc ? { launchDirectories: inspectLaunchDirectory } : {}), namedLaunchSessions: !managedRpc && canResumeSessions(), descriptiveTmux: !managedRpc && canResumeSessions(), cancelTools: toolCancellationSupported(), redirect: !managedRpc, summary: () => { const target = current ?? context; const sessionFile = client?.supportsSessionFile ? target.sessionManager.getSessionFile() : undefined; return { ...getSummary(pi, target, waitingForInput || !!pendingQuestion, compaction.active, client?.supportsPiBudgets ? budgets?.settings(target) : undefined), ...(heldInputs > 0 ? { pending: true } : {}), ...(running && turnId ? { activeTurnId: turnId } : {}), ...(client?.supportsBackgroundActivity ? { background: background?.snapshot(target.sessionManager.getSessionId()) } : {}), ...(sessionFile ? { sessionFile } : {}), ...(contentEnabled && client?.supportsGoals ? {goal:currentGoal()} : {}), ...(attention.active ? { needsAttention: true } : {}), ...(focus.current ? { focus: focus.current } : {}), ...(terminalUi ? { terminalUi } : {}), ...usage.summary(target) }; }, providerUsage: signal => usage.account(current ?? context, signal), models: signal => refreshModelCatalog(current ?? context, signal), status: show,
        ...(migration ? { migration: (operation: import('../../protocol/src/migration.ts').MigrationOperation) => {
          if (!current || runtime !== generation || current.sessionManager.getSessionId() !== localId) return Promise.resolve({ error: 'denied' as const });
          if (['prepare', 'check'].includes(operation.kind) && (terminalUi || pendingQuestion || compaction.active || lifecyclePending || reloadPending || pendingNavigation || pendingNew)) return Promise.resolve({ error: 'busy' as const });
          return migration!.execute(operation);
        } } : {}),
        answer: response => {
          if (pendingQuestion?.id !== response.id) return;
          if (pendingQuestion.secret) { if (response.cancelled) secrets.cancel(response.id); }
          else if (pendingQuestion.form) forms.answer(response);
          else if (pendingQuestion.native) nativeDialogs?.answer(response);
          else pi.events.emit('rpiv:ask-user:remote-answer', response);
        },
        ...(contentEnabled && typeof context.sessionManager.getTree === 'function' ? { tree: (offset: number) => sessionTree(current ?? context, offset) } : {}),
        ...(contentEnabled ? { history: (before: string | null, anchor?: { at: number; row: import('../../protocol/src/index.ts').ContentRow }, compact?: boolean) => current && runtime === generation && current.sessionManager.getSessionId() === localId ? history.page(current.sessionManager.getBranch(), before, anchor, compact) : null, archiveSearch: (required: string[], any: string[]) => current && runtime === generation && current.sessionManager.getSessionId() === localId ? history.search(current.sessionManager.getBranch(), required, any) : null, toolDetails: (id: string) => current && runtime === generation && current.sessionManager.getSessionId() === localId ? capture?.detail(id) ?? history.detail(current.sessionManager.getBranch(), id, raw => tools?.id(raw)) : undefined, toolMedia: (id: string) => current && runtime === generation && current.sessionManager.getSessionId() === localId ? capture?.media(id) ?? history.media(current.sessionManager.getBranch(), id, raw => tools?.id(raw)) : undefined, toolFind: (ids: string[], required: string[], any: string[]) => {
          if (!current || runtime !== generation || current.sessionManager.getSessionId() !== localId) return { match: null, partial: true };
          const missing = ids.filter(id => !capture?.detail(id)); const recovered = missing.length ? history.details(current.sessionManager.getBranch(), missing, raw => tools?.id(raw)) : undefined;
          return findToolRows(ids, required, any, id => capture?.detail(id) ?? recovered?.get(id));
        } } : {}),
        ...(navigation ? { navigation } : {}),
        ...(files ? { scratchpad: true, imageThumbnails:true, uploadResume: true, largeFileReads: true, largeFiles: true, localFileImport: true, localFileState: createHash('sha256').update(`${resolve(stateDir)}\0${realpathSync(stateDir)}`).digest('hex'), localFileProof: (id: string) => { const value = readPrivate(join(stateDir, 'incoming', `probe-${id}`)); return /^[a-f0-9]{64}$/.test(value) ? createHash('sha256').update(value).digest('hex') : undefined; }, files: (operation: import('../../protocol/src/files.ts').FileOperation, requestedId: string) => current && runtime === generation && current.sessionManager.getSessionId() === requestedId && requestedId === localId ? operation.kind === 'secret' || operation.kind === 'secrets' ? secrets.submit(operation, files!) : operation.kind === 'thumbnail' ? files!.imageThumbnail(operation.path, operation.digest, operation.version) : files!.execute(operation) : { error: 'denied' as const } } : {}),
        subagents: contentEnabled && !managedRpc,
        slashCommands: managedRpc ? [] : slashCommands(pi, context),
        clearContext: !managedRpc && context.mode === 'tui',
        lifecycle: { detach: true, end: !managedRpc && typeof context.shutdown === 'function', newSession: !managedRpc, restart: !managedRpc && canResumeSessions() && typeof context.shutdown === 'function' },
        modelWhileBusy: typeof pi.setModel === 'function',
        thinkingControls: typeof pi.getThinkingLevel === 'function' && typeof pi.setThinkingLevel === 'function',
        content: contentEnabled, capture: (connected, lazyTools) => {
          subagents?.stop(); subagents = undefined;
          if (connected && contentEnabled && !managedRpc) { subagents = new SubagentMonitor(pi, snapshot => client?.subagents(snapshot)); subagents.start(); }
          capture = connected ? new LiveCapture((row, options) => client?.content(row, options), (rowId, mime, data) => client?.media(rowId, mime, data), lazyTools) : undefined;
          // Seed the tail of this session so a freshly opened dashboard is not empty.
          if (capture) { try { const branch = context.sessionManager.getBranch(); const rows = initialHistory(branch, lazyTools); history.seed(branch, rows[0]?.row.id); capture.seed(rows); client?.todos(historyTasks(context.sessionManager.getBranch()) ?? []); client?.archiveReady(); } catch { /* history is best effort */ } }
        },
        execute: frame => {
          if (!current || runtime !== generation || current.sessionManager.getSessionId() !== localId) return 'rejected_scope';
          if (frame.peer && (frame.peer.id !== frame.id || frame.peer.recipient.machine !== config.machine || frame.peer.recipient.runtime !== runtime || frame.peer.recipient.localId !== localId || !['steer', 'follow_up'].includes(frame.control.kind))) return 'rejected_scope';
          if (managedRpc && frame.control.kind !== 'clear_attention' && !managedControlAllowed(frame.control.kind)) return 'rejected_scope';
          if (frame.control.kind === 'branch_session') return contentEnabled ? branchSession(frame, current, { runtime, localId, stateDir }) : 'rejected_scope';
          if (frame.control.kind === 'launch_session' || frame.control.kind === 'resume_session') return resumeSession(frame, { runtime, localId, machine: config.machine, stateDir });
          if (frame.control.kind === 'context_budget') {
            const { model, tokens } = frame.control;
            return ledger!.executeAsync(frame, runtime, localId, async () => {
              if (!budgets || !current || !client?.supportsPiBudgets) return 'rejected_scope';
              if (lifecyclePending || running || compaction.active || pendingQuestion) return 'rejected_busy';
              const result = await budgets.change(current, model, tokens);
              client?.refresh(); return result;
            });
          }
          if (frame.control.kind === 'redirect') {
            const { expectedTurnId, text } = frame.control;
            return ledger!.executeAsync(frame, runtime, localId, async () => {
              if (lifecyclePending) return 'rejected_busy';
              if (redirecting || !running || turnId !== expectedTurnId || waiting || pendingQuestion || compaction.active) return 'rejected_scope';
              // Other input is held off until the correction is submitted; the cancelled turn is no longer redirectable.
              redirecting = true; turnId = undefined;
              let timer: ReturnType<typeof setTimeout> | undefined; let release: (() => void) | undefined;
              try {
                const settled = new Promise<void>(resolve => { release = resolve; settleWaiters.add(resolve); });
                current!.abort(); client?.refresh();
                await Promise.race([settled, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('Cancellation unconfirmed')), Math.max(0, frame.expiresAt - Date.now())); })]);
                await new Promise(resolve => setTimeout(resolve, 0));
                if (!current || runtime !== generation || current.sessionManager.getSessionId() !== localId || running || !current.isIdle() || Date.now() > frame.expiresAt) return 'uncertain';
                const input = { text, wrapped: undefined as string | undefined };
                pi.events.emit('starchoir:operator-input', input);
                return invokeControl(pi, current, { kind: 'prompt', text: input.wrapped ?? text });
              } catch { return 'uncertain'; }
              finally { clearTimeout(timer); if (release) settleWaiters.delete(release); redirecting = false; client?.refresh(); }
            });
          }
          const invoke = (): Outcome => {
            if (frame.control.kind === 'clear_attention') { attention.clear(); return 'invoked'; }
            if (managedRpc) {
              if (['prompt', 'steer', 'follow_up'].includes(frame.control.kind) && (compaction.active || !current!.isIdle() && !running)) return 'rejected_busy';
              const handled = managedInput(frame, managedHost); if (handled !== undefined) return handled;
            }
            if (lifecyclePending) return 'rejected_busy';
            let control: Control = frame.control;
            if (control.kind === 'source_archive') {
              if (!current!.isIdle() || (current!.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion || compaction.active) return 'rejected_busy';
              const tail = vibeHandoff(control.source, control.instruction, control.recent);
              if (tail) control = { kind: 'prompt', text: tail };
              else {
                const result = indexedArchive(control.source);
                if ('error' in result) return frame.archiveLookup ? result.error : 'rejected_archive';
                control = { kind: 'prompt', text: archivePointer(control.source, result.archive, control.instruction, false, undefined, control.recent) };
              }
            }
            if (control.kind === 'slash') {
              if (!current!.isIdle() || (current!.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion || reloadPending || pendingNavigation) return 'rejected_busy';
              const text = control.text; const name = text.slice(1).split(' ')[0];
              const command = slashCommands(pi, current!).find(command => command.name === name);
              if (!command) return 'rejected_scope';
              if (command.source === 'builtin') {
                if (text !== `/${name}`) return 'rejected_scope';
                control = { kind: name === 'quit' ? 'end' : name === 'reload' ? 'reload' : 'compact' };
              } else {
                lifecyclePending = true;
                lifecycleTimer = setTimeout(() => {
                  lifecycleTimer = undefined; lifecyclePending = false;
                  if (!current || runtime !== generation || current.sessionManager.getSessionId() !== localId || Date.now() > frame.expiresAt) return;
                  if (!current.isIdle() || (current.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion || reloadPending || pendingNavigation || !slashCommands(pi, current).some(command => command.name === name)) { current.ui.notify('Remote command declined: Pi is not ready or the command is unavailable.', 'warning'); return; }
                  try { pi.sendUserMessage(text, { expandPromptTemplates: true }); } catch { current.ui.notify('Remote command did not complete. Check the terminal.', 'warning'); }
                }, 250);
                return 'invoked';
              }
            }
            if (control.kind === 'clear_context') {
              if (current!.mode !== 'tui' || managedRpc) return 'rejected_scope';
              if (!current!.isIdle() || (current!.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion || reloadPending || pendingNavigation || compaction.active || running) return 'rejected_busy';
              const target = contextRoot(current!.sessionManager);
              if (!target) return 'rejected_scope';
              pendingClear = { frame, target, leaf: current!.sessionManager.getLeafId() }; lifecyclePending = true;
              lifecycleTimer = setTimeout(() => {
                lifecycleTimer = undefined;
                if (!current || runtime !== generation || current.sessionManager.getSessionId() !== localId || Date.now() > frame.expiresAt || !current.isIdle() || (current.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion) { pendingClear = undefined; lifecyclePending = false; return; }
                pi.sendUserMessage('/starchoir-history', { expandPromptTemplates: true });
              }, 250);
              return 'invoked';
            }
            if (control.kind === 'new_session') {
              if (!current!.isIdle() || (current!.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion || reloadPending || pendingNavigation || pendingNew) return 'rejected_busy';
              pendingNew = frame; lifecyclePending = true;
              lifecycleTimer = setTimeout(() => { lifecycleTimer = undefined; if (!current || runtime !== generation || current.sessionManager.getSessionId() !== localId || Date.now() > frame.expiresAt || !current.isIdle() || (current.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion) { pendingNew = undefined; lifecyclePending = false; return; } pi.sendUserMessage('/starchoir-new-session', { expandPromptTemplates: true }); }, 250);
              return 'invoked';
            }
            if (control.kind === 'detach' || control.kind === 'end') {
              const kind = control.kind;
              if (kind === 'end' && typeof current!.shutdown !== 'function') return 'failed';
              const force = kind === 'end' && !!control.force;
              if (kind === 'end' && !force && (!current!.isIdle() || (current!.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion || reloadPending || pendingNavigation)) return 'rejected_busy';
              if (force) {
                // Pi can wait indefinitely for an aborted shell stuck in kernel I/O.
                // Only an explicit force quit may terminate the TUI without settling the turn.
                lifecyclePending = true;
                const sameSession = () => current?.mode === 'tui' && runtime === generation && current.sessionManager.getSessionId() === localId;
                lifecycleTimer = setTimeout(() => {
                  if (sameSession()) process.exit(1);
                }, 3000);
                lifecycleTimer.unref();
                setImmediate(() => {
                  if (!sameSession()) return;
                  const session = current!;
                  try { session.abort?.(); } catch { /* still request shutdown */ }
                  try { session.shutdown!(); } catch { /* force quit timer remains armed */ }
                });
                return 'invoked';
              }
              lifecyclePending = true;
              lifecycleTimer = setTimeout(() => {
                lifecycleTimer = undefined; lifecyclePending = false;
                if (!current || runtime !== generation || current.sessionManager.getSessionId() !== localId || Date.now() > frame.expiresAt) return;
                if (kind === 'detach') { stop(); show('disconnected; use /starchoir connect to reconnect'); }
                else if (current.isIdle() && !(current.hasPendingMessages() || heldInputs > 0) && !waiting && !pendingQuestion && !reloadPending && !pendingNavigation) { try { current.shutdown(); } catch { current.ui.notify('Remote end did not complete. Check the terminal.', 'warning'); } }
                else current.ui.notify('Remote end declined: Pi is not idle or has pending work.', 'warning');
              }, 250);
              return 'invoked';
            }
            if (frame.control.kind === 'navigate' || frame.control.kind === 'fork') {
              if (!contentEnabled || !current!.isIdle() || (current!.hasPendingMessages() || heldInputs > 0)) return 'rejected_busy';
              const target = current!.sessionManager.getEntry(frame.control.target);
              if (current!.sessionManager.getLeafId() !== frame.control.leaf || !target || (frame.control.kind === 'fork' && (target.type !== 'message' || target.message.role !== 'user'))) return 'rejected_scope';
              if (pendingNavigation) return 'rejected_busy';
              pendingNavigation = frame;
              navigationTimer = setTimeout(() => { navigationTimer = undefined; pi.sendUserMessage('/starchoir-history', { expandPromptTemplates: true }); }, 250);
              return 'invoked';
            }
            if (['prompt', 'steer', 'follow_up'].includes(control.kind) && (redirecting || !running && (compaction.active || !current!.isIdle()))) return 'rejected_busy';
            if (control.kind === 'cancel_tools') {
              if (waiting || pendingQuestion || compaction.active || !running) return 'rejected_busy';
              return toolCancellation.request(control.tool, current!);
            }
            if (control.kind === 'restart') {
              if (!canResumeSessions() || typeof current!.shutdown !== 'function') return 'rejected_scope';
              if (!current!.isIdle() || (current!.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion || reloadPending || pendingNavigation || pendingNew) return 'rejected_busy';
              lifecyclePending = true;
              lifecycleTimer = setTimeout(async () => {
                lifecycleTimer = undefined; lifecyclePending = false;
                if (!current || runtime !== generation || current.sessionManager.getSessionId() !== localId || Date.now() > frame.expiresAt) return;
                if (!current.isIdle() || (current.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion || reloadPending || pendingNavigation || pendingNew) { current.ui.notify('Remote restart declined: Pi is not idle or has pending work.', 'warning'); return; }
                const target = current; const sessionFile = target.sessionManager.getSessionFile();
                if (!sessionFile || !existsSync(sessionFile)) { target.ui.notify('Remote restart failed: no saved session file is available.', 'warning'); return; }
                try {
                  await launchPi(target.cwd, `pi-restart-${randomUUID()}`, { sessionFile, tmuxExecutable: process.env.STARCHOIR_TMUX_EXECUTABLE, piExecutable: process.env.STARCHOIR_PI_EXECUTABLE });
                  target.shutdown();
                } catch { target.ui.notify('Remote restart could not launch a new Pi process. The current session is unchanged.', 'warning'); }
              }, 250);
              return 'invoked';
            }
            if (control.kind === 'compact') {
              if (!current!.isIdle() || (current!.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion || compaction.active) return 'rejected_busy';
              if (typeof current!.compact !== 'function') return 'failed';
              const finish = () => { if (runtime === generation && current?.sessionManager.getSessionId() === localId) { compaction.finish(); client?.refresh(); } };
              compaction.request(); client?.refresh();
              try { current!.compact({ onComplete: finish, onError: () => { finish(); if (runtime === generation) current?.ui.notify('Remote compaction failed. Check the terminal.', 'warning'); } }); }
              catch { finish(); return 'failed'; }
              return 'invoked';
            }
            if (!frame.peer && !managedRpc && ['prompt', 'follow_up', 'steer'].includes(control.kind) && 'text' in control && current!.isIdle() && !current!.hasPendingMessages() && !waiting && !pendingQuestion) {
              const input = { text: control.text, wrapped: undefined as string | undefined };
              pi.events.emit('starchoir:operator-input', input);
              if (input.wrapped) return invokeControl(pi, current!, { kind: 'prompt', text: input.wrapped });
            }
            return invokeControl(pi, current!, control, () => {
            reloadPending = true; scheduleReload();
          }, frame.peer, message => { capture?.message(message, 'start'); capture?.message(message, 'end'); }); };
          // Keep peer input outside Pi's volatile run queue until automatic or manual compaction finishes.
          if ((frame.control.kind === 'steer' || frame.control.kind === 'follow_up') && (heldInputs > 0 || inputBlocked(!!frame.peer))) {
            if (frame.peer) return sessionLedger.holdPeer(frame, runtime, localId) ?? deliverPeer(frame);
            return sessionLedger.executeAsync(frame, runtime, localId, () => enqueue(false, invoke));
          }
          return ledger!.execute(frame, runtime, localId, invoke);
        } });
      navigation = undefined;
      if (contentEnabled && context.hasUI && context.mode === 'tui') nativeDialogs = new NativeDialogs(context.ui, request => {
        if (!client || pendingQuestion || runtime !== generation || current?.sessionManager.getSessionId() !== localId) return false;
        pendingQuestion = request; client.question(request); client.refresh(); return true;
      }, id => { if (pendingQuestion?.id === id) { pendingQuestion = undefined; client?.question(null); client?.refresh(); } });
      client.start();
      return budgets?.selected(context).then(() => client?.refresh());
    } catch { stop(); show('not configured or local state invalid; use enrollment CLI'); }
  }
  pi.on('session_start', (event, ctx) => {
    peerUnsubscribe?.();
    peerUnsubscribe = peerListener(pi, operation => client?.peer(operation) ?? Promise.resolve({ kind: 'error', error: 'unavailable' }));
    if (event.reason === 'new' && pendingNewName !== undefined) {
      const saved = pendingNewName; pendingNewName = undefined;
      restoreSessionName(pi, saved);
    }
    if ((event.reason === 'fork' || event.reason === 'new') && event.previousSessionFile) {
      const path = navigationPath(event.previousSessionFile);
      try { const saved = JSON.parse(readPrivate(path)); if (saved.expires > Date.now()) navigation = navigationReceipt.parse(saved.receipt); rmSync(path); } catch { /* no pending remote fork */ }
    }
    stop(); current = ctx; usage.seed(ctx); runtime = randomUUID(); waiting = false; waitingForInput = false; tools = new ToolActivityTracker(); background = new BackgroundActivity(ctx.sessionManager.getSessionId(), pi.events);
    if (remoteModeAllowed(ctx.mode, managedRpc)) { if (ctx.mode === 'tui') bindLaunch(ctx.sessionManager.getSessionId()); return connect(); } else show('disabled outside TUI or managed RPC mode');
  });
  pi.on('session_shutdown', () => { running = false; turnId = undefined; releaseSettleWaiters(); peerUnsubscribe?.(); peerUnsubscribe = undefined; stop(); current = undefined; runtime = ''; tools = undefined; background = undefined; capture = undefined; });
  // Lifecycle metadata and explicit text snapshots only. Never dump raw messages or thinking deltas.
  const report = (event: Activity) => (_event: unknown, ctx: ExtensionContext) => { current = ctx; client?.event(event); client?.refresh(); };
  pi.on('agent_start', (event, ctx) => { running = true; turnId = randomUUID(); releaseIdleWake(ctx.sessionManager); nativeDialogs?.detachActive(); waiting = !!terminalUi; waitingForInput = terminalUi ? requiresUserInput(terminalUi.kind) : false; report('run_started')(event, ctx); });
  pi.on('agent_settled', (event, ctx) => { running = false; turnId = undefined; releaseSettleWaiters(); background?.settled(ctx.sessionManager.getSessionId()); toolCancellation.settled((event as { aborted?: boolean }).aborted === true, ctx); nativeDialogs?.detachActive(); waiting = !!terminalUi; waitingForInput = terminalUi ? requiresUserInput(terminalUi.kind) : false; capture?.settle(); report('run_settled')(event, ctx); });
  pi.on('turn_start', (_event, ctx) => usage.start(ctx));
  pi.on('message_start', (event) => { compaction.finish(); capture?.message(event.message, 'start'); });
  pi.on('message_update', (event) => capture?.message(event.message, 'update'));
  pi.on('message_end', (event, ctx) => { current = ctx; usage.message(event.message, ctx); capture?.message(event.message, 'end'); client?.refresh(); });
  pi.on('after_provider_response', (event, ctx) => { usage.headers(event.headers, ctx); });
  pi.on('tool_execution_start', (event, ctx) => {
    background?.start(ctx.sessionManager.getSessionId(), event);
    current = ctx; const tool = tools?.start(event);
    if (tool) { toolCancellation.start(tool.id); client?.event('tool_started', tool); capture?.toolStart(tool, event.args); }
    client?.refresh();
  });
  pi.on('tool_execution_update', event => {
    const id = tools?.id(event.toolCallId); if (id) capture?.toolUpdate(id, event.partialResult);
  });
  pi.on('tool_execution_end', (event, ctx) => {
    current = ctx;
    background?.end(ctx.sessionManager.getSessionId(), event.toolCallId);
    if (event.toolName === 'todo' && !event.isError && contentEnabled) {
      const tasks = tasksFromDetails(event.result?.details);
      if (tasks) client?.todos(tasks);
    }
    const tool = tools?.end(event);
    if (tool?.phase === 'ended') { toolCancellation.end(tool.id); client?.event('tool_ended', tool); capture?.toolUpdate(tool.id, event.result, tool); }
    client?.refresh();
  });
  function reconnectTree(ctx: ExtensionContext) {
    stop(); current = ctx; usage.seed(ctx); runtime = randomUUID(); waiting = false; waitingForInput = false; tools = new ToolActivityTracker(); background = new BackgroundActivity(ctx.sessionManager.getSessionId(), pi.events); return connect();
  }
  pi.on('session_tree', (_event, ctx) => { if (!clearing) return reconnectTree(ctx); });
  pi.on('session_before_compact', (event, ctx) => { current = ctx; compaction.begin(event.signal); client?.refresh(); });
  pi.on('session_compact', (event, ctx) => { compaction.finish(); report('compacted')(event, ctx); });
  pi.on('session_compact_failed', (_event, ctx) => { current = ctx; compaction.finish(); client?.refresh(); });
  pi.events.on('rpiv:ask-user:remote-request', data => {
    if (!contentEnabled || !current || !client || pendingQuestion || !data || typeof data !== 'object') return;
    const payload = data as Record<string, unknown>;
    const request = questionRequest.safeParse(payload);
    if (!request.success) return;
    pendingQuestion = request.data;
    client.question(pendingQuestion);
  });
  pi.events.on('rpiv:ask-user:remote-cleared', data => {
    if (!data || typeof data !== 'object' || (data as { id?: unknown }).id !== pendingQuestion?.id) return;
    pendingQuestion = undefined;
    client?.question(null);
  });
  pi.on('ui_prompt_start', event => { terminalUi = { kind: event.kind ?? 'custom', since: Date.now() }; waiting = true; waitingForInput = requiresUserInput(event.kind); if (waitingForInput) client?.event('waiting_for_user'); client?.refresh(); });
  pi.on('ui_prompt_end', () => { terminalUi = undefined; waiting = false; waitingForInput = false; client?.event('user_ready'); client?.refresh(); });
  pi.on('model_select', async (_event, ctx) => { current = ctx; usage.selected(ctx); await budgets?.selected(ctx); client?.refresh(); });
  pi.on('thinking_level_select', (_event, ctx) => { current = ctx; client?.refresh(); });
  pi.on('session_info_changed', () => client?.refresh());
  pi.registerCommand('starchoir-history', { description: 'Apply a pending remote conversation navigation', handler: async (_args, ctx) => {
    if (pendingClear) {
      const { frame, target, leaf } = pendingClear; pendingClear = undefined;
      try {
        if (frame.runtime !== runtime || frame.localId !== ctx.sessionManager.getSessionId() || frame.expiresAt <= Date.now() || !ctx.isIdle() || (ctx.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion || compaction.active || ctx.sessionManager.getLeafId() !== leaf) return;
        clearing = true;
        if (await clearContext(pi, ctx, target)) navigation = { command: frame.id, source: frame.localId };
        else ctx.ui.notify('Context reset not confirmed. Check the current branch.', 'warning');
      } catch { ctx.ui.notify('Context reset did not complete. Check the current branch.', 'warning'); }
      finally {
        clearing = false; lifecyclePending = false;
        if (frame.runtime === runtime && frame.localId === ctx.sessionManager.getSessionId() && ctx.sessionManager.getLeafId() !== leaf) reconnectTree(ctx);
        navigation = undefined;
      }
      return;
    }
    const frame = pendingNavigation; pendingNavigation = undefined;
    if (!frame || (frame.control.kind !== 'navigate' && frame.control.kind !== 'fork')) return;
    if (frame.runtime !== runtime || frame.localId !== ctx.sessionManager.getSessionId() || frame.expiresAt <= Date.now() || !ctx.isIdle() || (ctx.hasPendingMessages() || heldInputs > 0) || ctx.sessionManager.getLeafId() !== frame.control.leaf) { ctx.ui.notify('Remote history navigation skipped: session changed or is busy.', 'warning'); return; }
    const target = ctx.sessionManager.getEntry(frame.control.target);
    if (!target || (frame.control.kind === 'fork' && (target.type !== 'message' || target.message.role !== 'user'))) return;
    navigation = { command: frame.id, source: frame.localId };
    const sourceFile = ctx.sessionManager.getSessionFile();
    const receiptPath = frame.control.kind === 'fork' && sourceFile ? navigationPath(sourceFile) : undefined;
    try {
      if (receiptPath) writePrivate(receiptPath, JSON.stringify({ receipt: navigation, expires: frame.expiresAt }));
      const result = frame.control.kind === 'fork' ? await ctx.fork(frame.control.target, { position: 'at' }) : await ctx.navigateTree(frame.control.target, { summarize: false });
      if (result.cancelled) { if (receiptPath) rmSync(receiptPath, { force: true }); ctx.ui.notify('Remote history navigation cancelled.', 'warning'); }
    } catch { if (receiptPath) rmSync(receiptPath, { force: true }); ctx.ui.notify('Remote history navigation did not complete.', 'warning'); }
    finally { navigation = undefined; }
  } });
  pi.registerCommand('starchoir-new-session', { description: 'Apply a pending fresh session in the current directory', handler: async (_args, ctx) => {
    const frame = pendingNew; pendingNew = undefined;
    if (!frame) return;
    if (waiting || pendingQuestion || reloadPending || pendingNavigation) { lifecyclePending = false; return; }
    const sourceFile = ctx.sessionManager.getSessionFile(); const path = sourceFile ? navigationPath(sourceFile) : undefined;
    try {
      await applyNewSession(frame, runtime, ctx, () => {
        pendingNewName = captureSessionName(pi);
        if (path) writePrivate(path, JSON.stringify({ receipt: { command: frame.id, source: frame.localId }, expires: frame.expiresAt }));
      });
    } catch { /* outcome may be unknown after session replacement */ }
    finally { pendingNewName = undefined; lifecyclePending = false; if (path) rmSync(path, { force: true }); }
  } });
  pi.registerCommand('starchoir-apply-reload', { description: 'Apply a pending remote extension reload', handler: async (_args, ctx) => {
    if (!reloadPending) return;
    if (ctx.mode !== 'tui') { reloadPending = false; return; }
    if (!ctx.isIdle() || (ctx.hasPendingMessages() || heldInputs > 0) || waiting || pendingQuestion || compaction.active || lifecyclePending || pendingNavigation || pendingNew) { scheduleReload(); return; }
    reloadPending = false;
    await ctx.reload();
  } });
  pi.registerCommand('starchoir', { description: 'Remote coordinator: status, connect, reconnect, disconnect (enroll in a separate terminal)', handler: async (args, ctx) => {
    if (!remoteModeAllowed(ctx.mode, managedRpc)) return;
    if (args.trim() === 'disconnect') stop();
    else if (args.trim() === 'connect') { current = ctx; connect(); }
    else if (args.trim() === 'reconnect') { stop(); current = ctx; connect(); }
    else ctx.ui.notify(`Remote: ${status}. Usage: /starchoir status|connect|reconnect|disconnect. Never paste credentials here.`, 'info');
  } });
}
