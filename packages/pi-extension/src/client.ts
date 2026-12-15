import { recordOperation, type RecordResult } from '../../protocol/src/conversation-records.ts';
import { effectiveProfile, type ProfileContext } from '../../protocol/src/agent-profiles.ts';
import { workflowOperation, type WorkflowResult } from '../../protocol/src/workflows.ts';
import { channelOperation, type ChannelResult } from '../../protocol/src/channels.ts';
import { sessionMailOperation, type SessionMailResult } from '../../protocol/src/agent-mail.ts';
import type { BodyCursor } from '../../protocol/src/message-body.ts';
import { legacyApprovalMode } from '../../protocol/src/approval-mode.ts';
import { AGY_NEW_SESSION_HEADER, AGY_SKIP_HEADER } from '../../protocol/src/agy-launch-policy.ts';
import { sign, randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { serverFrame, MAX_FRAME, MAX_CATALOG_BYTES, MAX_CATALOG_MODELS, signaturePayload, MAX_CONTENT_FRAME, MAX_CONTENT_ROWS, MAX_MEDIA_FRAME, MAX_COMMAND_FRAME, type HistoryPage, type ContentRow, type ToolMetadata, type Activity, type MachineConfig, type Summary, type Command, type Outcome, type QuestionRequest, type QuestionResponse, type TodoTask, type ArchiveSearchMatch } from '../../protocol/src/index.ts';
import { MAX_FORM_FRAME } from '../../protocol/src/forms.ts';
import { USAGE_PROVENANCE_HEADER } from '../../protocol/src/usage.ts';
import { secureUrl } from '../../protocol/src/local.ts';
import type { FileOperation, FileResult } from '../../protocol/src/files.ts';
import type { TreePage } from '../../protocol/src/tree.ts';
import type { ProjectAgentState, ProjectPlan } from '../../protocol/src/projects.ts';
import { isThreadOperation, peerOperation, SESSION_ARCHIVE_HEADER, THREAD_ANSWER_HEADER, FILE_CHANGES_HEADER, SESSION_SWITCH_HEADER, type PeerOperation, type PeerResult } from '../../protocol/src/peers.ts';
import { PEER_APPROVAL_HEADER } from '../../protocol/src/workspaces.ts';

/** Splits a list across frames under MAX_FRAME; the coordinator appends frames marked continued. */
export function listFrames<T>(items: T[], frame: (part: T[], continued: boolean) => object): object[] {
  const room = MAX_FRAME - Buffer.byteLength(JSON.stringify(frame([], true)));
  const frames: object[] = []; let part: T[] = [], used = 0;
  for (const item of items) {
    const size = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (part.length && used + size > room) { frames.push(frame(part, frames.length > 0)); part = []; used = 0; }
    part.push(item); used += size;
  }
  frames.push(frame(part, frames.length > 0));
  return frames;
}

interface Options { repoProfiles?: () => import('../../protocol/src/agent-profiles.ts').RepoProfilesReport; scratchpad?: boolean; clearContext?: boolean; /** Steering and follow-ups sent during compaction are held and delivered afterwards. */ compactionHold?: boolean; resumePeer?: (ref: Pick<Command, 'runtime' | 'id' | 'seq'>) => Promise<Outcome | null>; questionForms?: boolean; /** Offer conversation goals without peer support (native harness hosts). */ goals?: boolean; providerLogin?: import('../../protocol/src/provider-login.ts').ProviderLogin; claudeLogin?: import('../../protocol/src/claude-login.ts').ClaudeLogin; redirect?: boolean; executeHumanBatch?: (commands: Command[]) => Promise<Outcome[]>; agyNewSession?: boolean; agySkipRunning?: boolean; piSourceFile?: boolean; exactSourceArchive?: boolean; bridgeReload?: boolean; sourceArchive?: boolean; messagePage?: (cursor: BodyCursor) => string | null; harnesses?: import('../../protocol/src/native-harness.ts').NativeHarness[]; wakeups?: boolean; receipts?: (commands: { id: string; seq: number }[]) => { id: string; seq: number; outcome: Outcome | null }[]; providerUsage?: (signal: AbortSignal) => Promise<import('../../protocol/src/usage.ts').ProviderUsage | null>; linkedSessions?: (offset: number) => Promise<import('../../protocol/src/linked-sessions.ts').LinkedSessionsResult | null>; config: MachineConfig; runtime: string; version?: string; advancedControls?: boolean; socket?: (url: URL) => WebSocket; summary: () => Summary; execute: (command: Command) => Outcome | Promise<Outcome>; answer?: (response: QuestionResponse) => void; status: (status: string) => void; peers?: boolean; messageChannels?: boolean; resumeSessions?: boolean; branchSessions?: boolean; launchDirectories?: (operation: import('../../protocol/src/launch-directory-schema.ts').DirectoryOperation) => Promise<import('../../protocol/src/launch-directory-schema.ts').DirectoryResult>; namedLaunchSessions?: boolean; descriptiveTmux?: boolean; cancelTools?: boolean; backgroundTools?: boolean; toolDetails?: (id: string) => Extract<ContentRow, { kind: 'tool' }> | undefined; toolMedia?: (id: string) => { mime: string; data: string } | undefined; toolFind?: (ids: string[], required: string[], any: string[]) => { match: { rowId: string; excerpt: string } | null; partial: boolean }; archiveSearch?: (required: string[], any: string[]) => ArchiveSearchMatch | null; migration?: (operation: import('../../protocol/src/migration.ts').MigrationOperation) => Promise<import('../../protocol/src/migration.ts').MigrationResult>; content?: boolean; modelWhileBusy?: boolean; thinkingControls?: boolean; thinkingWhileBusy?: boolean; subagents?: boolean; models?: (signal?: AbortSignal) => { models: string[]; omitted: number } | Promise<{ models: string[]; omitted: number }>; restore?: () => { row: ContentRow; history?: true; at?: number }[]; capture?: (connected: boolean, lazyTools?: boolean, restoring?: boolean) => void; uploadResume?: boolean; largeFileReads?: boolean; largeFiles?: boolean; localFileImport?: boolean; localFileState?: string; localFileProof?: (id: string) => string | undefined; imageThumbnails?: boolean; files?: (operation: FileOperation, localId: string) => FileResult | Promise<FileResult>; tree?: (offset: number) => TreePage; history?: (before: string | null, anchor?: { at: number; row: ContentRow }, compact?: boolean) => HistoryPage | null; slashCommands?: import('zod').infer<typeof import('../../protocol/src/index.ts').slashDescriptor>[]; lifecycle?: { detach: boolean; end: boolean; newSession?: boolean; restart?: boolean; compact?: boolean }; navigation?: { command: string; source: string }; }
export class AgentClient {
  private catalog?: { revision: string; models: string[]; omitted: number; offset: number };
  private catalogTimer?: ReturnType<typeof setInterval>;
  private catalogLoad?: AbortController;
  private clearModels() { clearInterval(this.catalogTimer); this.catalog = undefined; this.catalogLoad?.abort(); this.catalogLoad = undefined; }
  private async queueModels() {
    if (!this.options.models || this.catalog || this.catalogLoad) return;
    const controller = new AbortController(); this.catalogLoad = controller;
    let source: { models: string[]; omitted: number };
    try { source = await this.options.models(controller.signal); }
    catch { if (this.catalogLoad === controller) this.catalogLoad = undefined; return; }
    if (controller.signal.aborted || this.catalogLoad !== controller || !this.ready) return;
    this.catalogLoad = undefined;
    const models: string[] = []; let bytes = 0;
    for (const model of source.models) {
      bytes += Buffer.byteLength(JSON.stringify(model)) + 1;
      if (models.length >= MAX_CATALOG_MODELS || bytes > MAX_CATALOG_BYTES - 1024) break;
      models.push(model);
    }
    this.catalog = { revision: randomUUID(), models, omitted: Math.min(1_000_000, source.omitted + source.models.length - models.length), offset: 0 };
    this.catalogTimer = setInterval(() => this.flushModels(), 250); this.flushModels();
  }
  private flushModels() {
    const catalog = this.catalog;
    if (!catalog || !this.ready || this.ws?.readyState !== WebSocket.OPEN || this.ws.bufferedAmount > MAX_FRAME) return;
    const models: string[] = []; let bytes = 0;
    for (const model of catalog.models.slice(catalog.offset, catalog.offset + 80)) {
      bytes += Buffer.byteLength(JSON.stringify(model)) + 1;
      if (bytes > MAX_FRAME - 1024) break;
      models.push(model);
    }
    const complete = catalog.offset + models.length === catalog.models.length;
    this.send({ v: 1, type: 'models', revision: catalog.revision, offset: catalog.offset, models, complete, omitted: catalog.omitted });
    catalog.offset += models.length;
    if (complete) this.clearModels();
  }
  private ws?: WebSocket;
  private outbox: string[] = [];
  private outboxBytes = 0;
  private pumpTimer?: ReturnType<typeof setTimeout>;
  private clearOutbox() { this.outbox = []; this.outboxBytes = 0; clearTimeout(this.pumpTimer); this.pumpTimer = undefined; }
  private retry?: ReturnType<typeof setTimeout>;
  private beat?: ReturnType<typeof setInterval>;
  private lastBeat = 0;
  private lastBeatSummary?: string;
  private watchdog?: ReturnType<typeof setInterval>;
  private stopped = true;
  private ready = false;
  private directoryCapability = true;
  private folderBrowsingCapability = true;
  private attentionCapability = true;
  private backgroundActivityReady = false;
  private claudeModesReady = false;
  private agyPolicyReady = false;
  private agyFormsReady = false;
  get supportsInputBodies() { return this.ready && this.messageBodies; }
  get supportsAgyForms() { return this.ready && this.agyFormsReady; }
  get supportsAgyPolicy() { return this.ready && this.agyPolicyReady; }
  private approvalModesReady = false;
  get supportsApprovalModes() { return this.ready && this.approvalModesReady; }
  private contextSettingsReady = false;
  private piBudgetsReady = false;
  get supportsPiBudgets() { return this.ready && this.piBudgetsReady; }
  private repoProfilesReady = false;
  private repoProfilesLast?: string;
  private reportRepoProfiles() {
    if (!this.repoProfilesReady || !this.options.repoProfiles) return;
    let report = this.options.repoProfiles();
    let payload = JSON.stringify({ v: 1, type: 'repo_profiles', report });
    if (Buffer.byteLength(payload) > MAX_MEDIA_FRAME) { report = { status: 'invalid', error: 'Repository profiles are too large to report.' }; payload = JSON.stringify({ v: 1, type: 'repo_profiles', report }); }
    if (payload !== this.repoProfilesLast) { this.repoProfilesLast = payload; this.send(JSON.parse(payload)); }
  }
  private profile?: ProfileContext;
  agentProfile(model?: string) { return effectiveProfile(this.profile, model ?? this.options.summary().model); }
  private goalReady = false;
  private focusReady = false;
  private sessionFileReady = false;
  get supportsGoals() { return this.ready && this.goalReady; }
  get supportsBackgroundActivity() { return this.ready && this.backgroundActivityReady; }
  get supportsSessionFile() { return this.ready && this.sessionFileReady; }
  private attentionReady = false;
  get supportsAttention() { return this.ready && this.attentionReady; }
  private branchCapability = true;
  private receiptCapability = true;
  private usageCapability = true;
  private usageLoad?: AbortController;
  private clearUsage() { this.usageLoad?.abort(); this.usageLoad = undefined; }
  private summary(): Summary {
    const { contextSettings, approvalModes, harnessMode, claudeResolvedModel, ...rest } = this.options.summary();
    const base = this.ready && this.claudeModesReady && claudeResolvedModel ? { ...rest, claudeResolvedModel } : rest;
    const baseSummary = harnessMode && (this.ready && this.agyPolicyReady || harnessMode.length <= 32) ? { ...base, harnessMode } : base;
    const compatibleModes = this.agyPolicyReady || this.claudeModesReady ? approvalModes : approvalModes && legacyApprovalMode.safeParse(approvalModes.current).success ? { current: approvalModes.current, choices: approvalModes.choices.filter(id => legacyApprovalMode.safeParse(id).success) } : undefined;
    const summary = this.supportsApprovalModes && compatibleModes ? { ...baseSummary, approvalModes: compatibleModes } : baseSummary; const value = this.ready && this.contextSettingsReady && contextSettings ? { ...summary, contextSettings } : summary; const { needsAttention, ...withoutAttention } = value; const attended = this.attentionReady ? value : withoutAttention; const { focus: _focus, ...withoutFocus } = attended; const compatible = this.focusReady ? attended : withoutFocus; if (this.usageCapability) return compatible; const { usage: _usage, billing: _billing, providerIssue: _issue, ...legacy } = compatible; return legacy; }
  private messageBodies = false;
  private approvalToolIds = false;
  private permissionReceipts = false;
  private contentRow(row: ContentRow): ContentRow {
    if (row.kind !== 'message') return row;
    const { failure, body, approvalToolId, permissionReceipt, ...base } = row;
    return { ...base, ...(permissionReceipt && this.permissionReceipts ? { permissionReceipt } : {}), ...(approvalToolId && this.approvalToolIds ? { approvalToolId } : {}), ...(failure && this.usageCapability ? { failure } : {}), ...(body && this.messageBodies ? { body } : {}) };
  }
  private peerReady = false;
  private peerPending = new Map<string, { finish: (result: PeerResult) => void }>();
  private recordsReady = false;
  private recordPending = new Map<string, (result: RecordResult) => void>();
  private clearRecords() {
    this.recordsReady = false; this.workflowsReady = false; this.channelsReady = false; this.mailReady = false;
    for (const finish of this.mailPending.values()) finish({ error: 'uncertain', message: 'Connection lost. Do not retry a send.' });
    for (const finish of this.channelPending.values()) finish({ kind: 'error', error: 'uncertain' });
    for (const finish of this.recordPending.values()) finish({ kind: 'error', error: 'uncertain' });
    for (const finish of this.workflowPending.values()) finish({ kind: 'error', error: 'uncertain' });
  }
  private mailReady = false;
  private mailPending = new Map<string, (result: SessionMailResult) => void>();
  async sessionMail(operation: unknown, signal?: AbortSignal): Promise<SessionMailResult> {
    const parsed = sessionMailOperation.safeParse(operation);
    if (!parsed.success) return { error: 'invalid', message: parsed.error.issues[0]?.message };
    if (!this.mailReady || this.ws?.readyState !== WebSocket.OPEN || signal?.aborted) return { error: 'unavailable', message: 'Agent Mail is not available on this connection.' };
    const id = randomUUID(), frame = { v: 1, type: 'mail_request', id, operation: parsed.data };
    if (Buffer.byteLength(JSON.stringify(frame)) > MAX_FRAME) return { error: 'limited', message: 'Message exceeds the session frame size.' };
    if (this.mailPending.size >= 4 || this.ws.bufferedAmount > MAX_FRAME) return { error: 'limited' };
    return new Promise(resolve => {
      const finish = (result: SessionMailResult) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); this.mailPending.delete(id); resolve(result); };
      const abort = () => finish({ error: 'uncertain', message: 'Check the outcome before doing anything else. Do not resend.' });
      const timer = setTimeout(abort, 50_000);
      signal?.addEventListener('abort', abort, { once: true });
      this.mailPending.set(id, finish);
      this.send(frame);
    });
  }
  private channelsReady = false;
  private channelPending = new Map<string, (result: ChannelResult) => void>();
  async channels(operation: unknown, signal?: AbortSignal): Promise<ChannelResult> {
    const parsed = channelOperation.safeParse(operation);
    if (!parsed.success) return { kind: 'error', error: 'invalid', message: parsed.error.issues[0]?.message.slice(0, 500) };
    if (!this.channelsReady || this.ws?.readyState !== WebSocket.OPEN || signal?.aborted) return { kind: 'error', error: 'unavailable', message: 'The Starchoir coordinator does not offer channels on this connection.' };
    if (this.channelPending.size >= 4 || this.ws.bufferedAmount > MAX_FRAME) return { kind: 'error', error: 'limited' };
    const id = randomUUID();
    return new Promise(resolve => {
      const finish = (result: ChannelResult) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); this.channelPending.delete(id); resolve(result); };
      const abort = () => finish({ kind: 'error', error: 'uncertain' });
      const timer = setTimeout(abort, 10_000);
      signal?.addEventListener('abort', abort, { once: true });
      this.channelPending.set(id, finish);
      this.send({ v: 1, type: 'channel_request', id, operation: parsed.data });
    });
  }
  private workflowsReady = false;
  private workflowPending = new Map<string, (result: WorkflowResult) => void>();
  async workflows(operation: unknown, signal?: AbortSignal): Promise<WorkflowResult> {
    const parsed = workflowOperation.safeParse(operation);
    if (!parsed.success) return { kind: 'error', error: 'invalid', message: parsed.error.issues[0]?.message.slice(0, 500) };
    if (!this.workflowsReady || this.ws?.readyState !== WebSocket.OPEN || signal?.aborted) return { kind: 'error', error: 'unavailable', message: 'The Starchoir coordinator does not offer workflows on this connection.' };
    if (this.workflowPending.size >= 4 || this.ws.bufferedAmount > MAX_FRAME) return { kind: 'error', error: 'limited' };
    const id = randomUUID(); const frame = { v: 1, type: 'workflow_request', id, operation: parsed.data };
    // The coordinator drops the connection for oversized agent frames, so check before sending.
    if (Buffer.byteLength(JSON.stringify(frame)) > MAX_FRAME) return { kind: 'error', error: 'limited', message: 'The workflow is too large to send. Shorten the body.' };
    return new Promise(resolve => {
      const finish = (result: WorkflowResult) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); this.workflowPending.delete(id); resolve(result); };
      const abort = () => finish({ kind: 'error', error: 'uncertain' });
      const timer = setTimeout(abort, 10_000); signal?.addEventListener('abort', abort, { once: true });
      this.workflowPending.set(id, finish);
      this.send(frame);
    });
  }
  async conversationRecords(operation: unknown, signal?: AbortSignal): Promise<RecordResult> {
    const parsed = recordOperation.safeParse(operation);
    if (!parsed.success) return { kind: 'error', error: 'invalid' };
    if (!this.recordsReady || this.ws?.readyState !== WebSocket.OPEN || signal?.aborted) return { kind: 'error', error: 'unavailable' };
    if (this.recordPending.size >= 4 || this.ws.bufferedAmount > MAX_FRAME) return { kind: 'error', error: 'limited' };
    return new Promise(resolve => {
      const id = randomUUID();
      const finish = (result: RecordResult) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); this.recordPending.delete(id); resolve(result); };
      const abort = () => finish({ kind: 'error', error: 'uncertain' });
      const timer = setTimeout(abort, 10_000); signal?.addEventListener('abort', abort, { once: true });
      this.recordPending.set(id, finish);
      this.send({ v: 1, type: 'record_request', id, operation: parsed.data });
    });
  }
  private projectPending = new Map<string, { resolve: (value: unknown) => void }>();
  private wakeupPending = new Map<string, { resolve: (value: unknown) => void }>();
  private wakeupReady = false;
  private clearPeers() { this.peerReady = false; for (const item of [...this.peerPending.values()]) item.finish({ kind: 'error', error: 'uncertain' }); }
  private clearProjects() { for (const item of this.projectPending.values()) item.resolve(undefined); this.projectPending.clear(); }
  private clearWakeups() { this.wakeupReady = false; this.wakeupRepeatReady = false; for (const item of this.wakeupPending.values()) item.resolve(undefined); this.wakeupPending.clear(); }
  projectState(signal?: AbortSignal): Promise<ProjectAgentState | undefined> {
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return Promise.resolve(undefined);
    if (signal?.aborted || this.projectPending.size >= 2) return Promise.resolve(undefined);
    return new Promise(resolve => { const id = randomUUID(); const finish = (value: unknown) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); this.projectPending.delete(id); resolve(value as ProjectAgentState | undefined); }; const abort = () => finish(undefined); const timer = setTimeout(abort, 15_000); signal?.addEventListener('abort', abort, { once: true }); this.projectPending.set(id, { resolve: finish }); this.send({ v: 1, type: 'project_state_request', id }); });
  }
  applyProjects(plan: ProjectPlan, signal?: AbortSignal): Promise<{ created: number; updated: number; assignments: number } | { error: string } | undefined> {
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return Promise.resolve(undefined);
    if (signal?.aborted || this.projectPending.size >= 2) return Promise.resolve(undefined);
    return new Promise(resolve => { const id = randomUUID(); const finish = (value: unknown) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); this.projectPending.delete(id); resolve(value as { created: number; updated: number; assignments: number } | { error: string } | undefined); }; const abort = () => finish(undefined); const timer = setTimeout(abort, 15_000); signal?.addEventListener('abort', abort, { once: true }); this.projectPending.set(id, { resolve: finish }); this.send({ v: 1, type: 'project_apply_request', id, plan }); });
  }
  get wakeupSupport() { return this.wakeupReady; }
  private wakeupRepeatReady = false;
  /** The coordinator accepts repeating wake-ups; older ones reject the field. */
  get supportsWakeupRepeat() { return this.ready && this.wakeupRepeatReady; }
  /** File or cancel durable wake-ups. Returns undefined when the coordinator cannot answer. */
  wakeups(request: { dueAt?: number; note?: string; end?: boolean; repeat?: import('../../protocol/src/wakeups.ts').WakeupRepeat } | { ids?: string[]; all?: boolean }, signal?: AbortSignal): Promise<import('./wakeups.ts').WakeupReply | undefined> {
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN || !this.wakeupReady) return Promise.resolve(undefined);
    if (signal?.aborted || this.wakeupPending.size >= 2) return Promise.resolve(undefined);
    const schedule = 'dueAt' in request && request.dueAt !== undefined;
    const repeat = 'repeat' in request ? request.repeat : undefined;
    if (repeat && !this.wakeupRepeatReady) return Promise.resolve(undefined);
    return new Promise(resolve => {
      const id = randomUUID();
      const finish = (value: unknown) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); this.wakeupPending.delete(id); resolve(value as import('./wakeups.ts').WakeupReply | undefined); };
      const abort = () => finish(undefined); const timer = setTimeout(abort, 15_000);
      signal?.addEventListener('abort', abort, { once: true }); this.wakeupPending.set(id, { resolve: finish });
      this.send(schedule ? { v: 1, type: 'wakeup_request', id, dueAt: request.dueAt, ...('note' in request && request.note !== undefined ? { note: request.note } : {}), ...('end' in request && request.end !== undefined ? { end: request.end } : {}), ...(repeat ? { repeat } : {}) } : { v: 1, type: 'wakeup_cancel_request', id, ...('ids' in request && request.ids?.length ? { ids: request.ids } : {}), ...('all' in request && request.all ? { all: true } : {}) });
    });
  }
  private operatorRelayReady = false;
  private threadsReady = false;
  private sessionArchiveReady = false;
  private threadAnswersReady = false;
  private fileChangesReady = false;
  private sessionSwitchReady = false;
  private secretFormsReady = false;
  /** The coordinator relays Markdown secret prompts and multi-secret forms. */
  get supportsSecretForms() { return this.ready && this.secretFormsReady; }
  private formsReady = false;
  /** The coordinator accepts ask_form requests (QuestionRequest.form). */
  get supportsForms() { return this.ready && this.formsReady; }
  peer(operation: PeerOperation, signal?: AbortSignal): Promise<PeerResult> {
    const parsed = peerOperation.safeParse(operation);
    if (!parsed.success) return Promise.resolve({ kind: 'error', error: 'invalid' });
    // A coordinator that predates operator relays rejects the field: send a plain message and say so.
    const plain = parsed.data.method !== 'archive_session' && 'onBehalfOfOperator' in parsed.data && parsed.data.onBehalfOfOperator && !this.operatorRelayReady;
    if (plain && 'onBehalfOfOperator' in parsed.data) delete parsed.data.onBehalfOfOperator;
    if (!this.ready || !this.peerReady || !this.options.peers || this.ws?.readyState !== WebSocket.OPEN) return Promise.resolve({ kind: 'error', error: 'unavailable' });
    // Older coordinators reject unknown operations and drop the connection.
    if (parsed.data.method === 'thread_create' && parsed.data.profile && !this.repoProfilesReady) return Promise.resolve({ kind: 'error', error: 'unsupported' });
    if (parsed.data.method === 'thread_answer' && !this.threadAnswersReady || parsed.data.method === 'file_changed' && !this.fileChangesReady) return Promise.resolve({ kind: 'error', error: 'unsupported' });
    if (isThreadOperation(parsed.data) && !this.threadsReady || parsed.data.method === 'archive_session' && !this.sessionArchiveReady || parsed.data.method === 'session_switch' && !this.sessionSwitchReady) return Promise.resolve({ kind: 'error', error: 'unsupported' });
    if (signal?.aborted) return Promise.resolve({ kind: 'error', error: 'unavailable' });
    if (this.peerPending.size >= 4 || this.ws.bufferedAmount > MAX_FRAME) return Promise.resolve({ kind: 'error', error: 'limited' });
    return new Promise(resolve => {
      const id = randomUUID();
      const finish = (result: PeerResult) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); this.peerPending.delete(id); resolve(result.kind === 'error' && (operation.method === 'send' || operation.method === 'reply') ? { ...result, id: operation.id } : plain && result.kind === 'message' ? { ...result, operator: 'unsupported' } : result); };
      const abort = () => finish({ kind: 'error', error: 'uncertain' });
      const timer = setTimeout(abort, operation.method === 'search' ? 30_000 : 10_000);
      signal?.addEventListener('abort', abort, { once: true }); this.peerPending.set(id, { finish });
      this.send({ v: 1, type: 'peer_request', id, operation: parsed.data });
    });
  }
  private attempts = 0;
  private denials = 0;
  private readyAt = 0;
  private lastPong = 0;
  private generation?: string;
  private pendingQuestion?: QuestionRequest;
  private contentTimer?: ReturnType<typeof setInterval>;
  private pending = new Map<string, { row: ContentRow; history?: boolean; at?: number }>();
  private pendingMedia: { rowId: string; mime: string; data: string }[] = [];
  private sentMedia = new Set<string>();
  private contentSequence = 0;
  private lazyTools = false;
  private dropped = 0;
  private lastMediaAt = 0;
  private clearCapture() { clearInterval(this.contentTimer); this.generation = undefined; this.messageBodies = false; this.pending.clear(); this.pendingMedia = []; this.sentMedia.clear(); this.contentSequence = 0; this.lazyTools = false; this.dropped = 0; this.options.capture?.(false); }
  archiveReady() { if (this.ready && this.options.history) this.send({ v: 1, type: 'archive_ready' }); }
  content(row: ContentRow, options: { history?: boolean; at?: number } = {}) {
    if (!this.ready || !this.generation) return;
    this.pending.set(row.id, { row: this.contentRow(row), ...options });
    if (this.pending.size > MAX_CONTENT_ROWS) {
      const oldestTool = [...this.pending].find(([, value]) => value.row.kind === 'tool')?.[0];
      const oldestFinished = [...this.pending].find(([, value]) => value.row.state !== 'streaming')?.[0];
      this.pending.delete(oldestTool ?? oldestFinished ?? this.pending.keys().next().value!); this.dropped = Math.min(1_000_000, this.dropped + 1);
    }
  }
  media(rowId: string, mime: string, data: string) {
    if (!this.ready || !this.generation || this.sentMedia.has(rowId) || this.pendingMedia.some(item => item.rowId === rowId)) return;
    // Bounded preview queue: a slow link drops the oldest preview instead of growing without limit.
    if (this.pendingMedia.length >= 4) this.pendingMedia.shift();
    this.pendingMedia.push({ rowId, mime, data });
  }
  // A bounded registration snapshot precedes all live deltas on this socket. It
  // bypasses the lossy coalescing queue and its per-tick streaming cadence.
  private restoreContent(entries: { row: ContentRow; history?: boolean; at?: number }[]) {
    const ws = this.ws!;
    const envelope = { v: 1, type: 'content_restore', generation: this.generation };
    let rows: typeof entries = [], bytes = Buffer.byteLength(JSON.stringify({ ...envelope, rows: [], final: false }));
    const overhead = bytes;
    const flush = (final: boolean) => {
      ws.send(JSON.stringify({ ...envelope, rows, final }), error => { if (error) ws.terminate(); });
      this.contentSequence += rows.length; rows = []; bytes = overhead;
    };
    for (const entry of entries) {
      const item = { ...entry, row: this.contentRow(entry.row) };
      const size = Buffer.byteLength(JSON.stringify(item));
      if (overhead + size > MAX_CONTENT_FRAME) throw Error('Oversized native capture row');
      if (rows.length === 20 || bytes + 1 + size > MAX_CONTENT_FRAME) flush(false);
      bytes += (rows.length ? 1 : 0) + size; rows.push(item);
    }
    flush(true);
  }
  private flushContent() {
    if (!this.ready || !this.generation || this.ws?.readyState !== WebSocket.OPEN || this.ws.bufferedAmount > MAX_FRAME * 2) return;
    const pending = [...this.pending.values()].sort((a, b) => Number(!!a.history) - Number(!!b.history));
    const next = pending[0];
    if (next && this.lazyTools) {
      const rows: { row: ContentRow; history?: boolean; at?: number }[] = []; let payload = '';
      for (const item of pending) {
        const candidate = [...rows, { row: item.row, ...(item.history ? { history: true } : {}), ...(item.at === undefined ? {} : { at: item.at }) }];
        const encoded = JSON.stringify({ v: 1, type: 'content_batch', generation: this.generation, seq: this.contentSequence + 1, dropped: this.dropped, rows: candidate });
        if (candidate.length > 20 || Buffer.byteLength(encoded, 'utf8') > MAX_CONTENT_FRAME) break;
        rows.push(candidate.at(-1)!); payload = encoded;
      }
      if (rows.length) {
        for (const item of rows) this.pending.delete(item.row.id);
        this.contentSequence += rows.length; this.dropped = 0;
        this.ws.send(payload, error => { if (error) this.ws?.terminate(); });
      } else { this.pending.delete(next.row.id); this.dropped = Math.min(1_000_000, this.dropped + 1); }
    } else if (next) {
      const { row } = next;
      const payload = JSON.stringify({ v: 1, type: 'content', generation: this.generation, seq: this.contentSequence + 1, dropped: this.dropped, row, ...(next.history ? { history: true } : {}), ...(next.at === undefined ? {} : { at: next.at }) });
      this.pending.delete(row.id);
      if (Buffer.byteLength(payload, 'utf8') <= MAX_CONTENT_FRAME) {
        this.contentSequence++; this.dropped = 0;
        this.ws.send(payload, error => { if (error) this.ws?.terminate(); });
      } else this.dropped = Math.min(1_000_000, this.dropped + 1);
    }
    const preview = this.pendingMedia[0];
    // Previews are large: at most one per second, so a busy session cannot disconnect itself.
    if (!preview || Date.now() - this.lastMediaAt < 1000) return;
    const payload = JSON.stringify({ v: 1, type: 'media', generation: this.generation, rowId: preview.rowId, seq: this.contentSequence + 1, mime: preview.mime, data: preview.data });
    if (Buffer.byteLength(payload, 'utf8') > MAX_MEDIA_FRAME) { this.pendingMedia.shift(); return; }
    this.pendingMedia.shift(); this.contentSequence++; this.lastMediaAt = Date.now(); this.sentMedia.add(preview.rowId);
    if (this.sentMedia.size > MAX_CONTENT_ROWS) this.sentMedia.delete(this.sentMedia.values().next().value!);
    this.ws.send(payload, error => { if (error) this.ws?.terminate(); });
  }
  constructor(private options: Options) {}
  get isConnected() { return this.ready && this.ws?.readyState === WebSocket.OPEN; }
  get isStopped() { return this.stopped; }
  start() { if (!this.stopped) return; this.stopped = false; this.connect(); }
  stop() {
    this.options.providerLogin?.close(); this.options.claudeLogin?.close();
    this.stopped = true; this.ready = false; this.pendingQuestion = undefined; this.clearCapture(); this.clearModels(); this.clearPeers(); this.clearProjects(); this.clearRecords(); this.clearWakeups(); this.clearUsage();
    clearTimeout(this.retry); clearInterval(this.beat); clearInterval(this.watchdog); this.clearOutbox();
    this.ws?.terminate(); this.ws = undefined;
    this.options.status('disconnected');
  }
  private send(frame: unknown) {
    const ws = this.ws;
    if (ws?.readyState !== WebSocket.OPEN) return;
    const payload = JSON.stringify(frame);
    if (!this.outbox.length && ws.bufferedAmount <= MAX_MEDIA_FRAME * 2) { ws.send(payload, error => { if (error) ws.terminate(); }); return; }
    const size = Buffer.byteLength(payload, 'utf8');
    // A large file response can legitimately fill the socket. Queue small control frames
    // instead of dropping the session; only a runaway backlog is fatal.
    if (this.outboxBytes + size > MAX_MEDIA_FRAME * 64) { ws.terminate(); return; }
    this.outbox.push(payload); this.outboxBytes += size; this.pumpOutbox();
  }
  private pumpOutbox() {
    if (this.pumpTimer || !this.outbox.length) return;
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) { this.clearOutbox(); return; }
    if (ws.bufferedAmount > MAX_MEDIA_FRAME * 2) {
      this.pumpTimer = setTimeout(() => { this.pumpTimer = undefined; this.pumpOutbox(); }, 25); this.pumpTimer.unref?.(); return;
    }
    const payload = this.outbox.shift()!; this.outboxBytes -= Buffer.byteLength(payload, 'utf8');
    ws.send(payload, error => { if (error) ws.terminate(); });
    if (this.outbox.length) { this.pumpTimer = setTimeout(() => { this.pumpTimer = undefined; this.pumpOutbox(); }, 0); this.pumpTimer.unref?.(); }
  }
  private sendFile(payload: string) {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount <= MAX_MEDIA_FRAME * 2) { ws.send(payload, error => { if (error) ws.terminate(); }); return; }
    // Wait for the transfer to drain. If the peer is truly stuck, leave the request to
    // time out instead of tearing down the live session.
    const started = Date.now();
    const wait = () => {
      if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
      if (ws.bufferedAmount <= MAX_MEDIA_FRAME * 2) { ws.send(payload, error => { if (error) ws.terminate(); }); return; }
      if (Date.now() - started >= 12_000) return;
      setTimeout(wait, 25).unref?.();
    };
    setTimeout(wait, 25).unref?.();
  }
  subagents(snapshot: import('../../protocol/src/subagents.ts').SubagentSnapshot) { for (const frame of listFrames(snapshot.entries, (entries, continued) => ({ v: 1, type: 'subagents', snapshot: { ...snapshot, entries }, ...(continued ? { continued: true } : {}) }))) this.send(frame); }
  question(request: QuestionRequest | null) {
    if (request) {
      const payload = JSON.stringify({ v: 1, type: 'question', request });
      if (Buffer.byteLength(payload, 'utf8') > (request.form ? MAX_FORM_FRAME : MAX_FRAME)) { this.question(null); return; }
      this.pendingQuestion = request;
    } else this.pendingQuestion = undefined;
    // A coordinator without forms would reject the frame and drop the connection.
    if (this.ready && (!request?.form || this.formsReady)) this.send({ v: 1, type: 'question', request });
  }
  event(event: Activity, tool?: ToolMetadata) { if (this.ready) this.send({ v: 1, type: 'event', event, ...(tool ? { tool } : {}) }); }
  todos(tasks: TodoTask[]) { if (this.ready && this.options.content) for (const frame of listFrames(tasks, (part, continued) => ({ v: 1, type: 'todos', tasks: part, ...(continued ? { continued: true } : {}) }))) this.send(frame); }
  // Many Pi events request a summary refresh. An unchanged summary within a second of the last
  // heartbeat is redundant; any change is sent at once so it stays ordered with other frames.
  refresh() {
    if (!this.ready) return;
    const summary = this.summary(); const serialized = JSON.stringify(summary);
    if (serialized === this.lastBeatSummary && Date.now() - this.lastBeat < 1000) return;
    this.lastBeat = Date.now(); this.lastBeatSummary = serialized;
    this.send({ v: 1, type: 'heartbeat', summary });
  }
  private connect() {
    if (this.stopped) return;
    const url = secureUrl(this.options.config.url);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'; url.pathname = '/agent';
    this.options.status('connecting');
    const ws = this.options.socket?.(url) ?? new WebSocket(url, { maxPayload: MAX_COMMAND_FRAME, perMessageDeflate: false, handshakeTimeout: 15_000, headers: { ...(this.options.repoProfiles ? { 'x-starchoir-repo-profiles': '1' } : {}), ...(this.options.scratchpad && this.options.files ? { 'x-starchoir-scratchpad': '1' } : {}), ...(this.options.clearContext ? { 'x-starchoir-clear-context': '1' } : {}), ...(this.options.compactionHold ? { 'x-starchoir-compaction-hold': '1' } : {}), ...(this.options.resumePeer ? { 'x-starchoir-peer-recovery': '1' } : {}), 'x-starchoir-profiles': '1', 'x-starchoir-large-commands': '1', 'x-starchoir-wakeup-repeat': '1', 'x-starchoir-operator-relay': '1', 'x-starchoir-threads': '1', [SESSION_ARCHIVE_HEADER]: '1', [THREAD_ANSWER_HEADER]: '1', [FILE_CHANGES_HEADER]: '1', [SESSION_SWITCH_HEADER]: '1', 'x-starchoir-peer-pages': '1', 'x-starchoir-secret-forms': '1', 'x-starchoir-forms': '1', ...(this.options.providerLogin ? { 'x-starchoir-provider-login':'1', 'x-starchoir-provider-keys':'1' } : {}), ...(this.options.claudeLogin ? { 'x-starchoir-claude-login':'1' } : {}), ...(this.options.providerUsage ? { [USAGE_PROVENANCE_HEADER]: '1' } : {}), ...(this.options.executeHumanBatch ? { 'x-starchoir-human-batch': '1' } : {}), ...(this.options.redirect ? { 'x-starchoir-turn-redirect': '1' } : {}), ...(this.options.agyNewSession && !this.readyAt ? { [AGY_NEW_SESSION_HEADER]: '1' } : {}), ...(this.options.questionForms ? { 'x-starchoir-agy-forms': '1' } : {}), ...(this.options.agySkipRunning !== undefined ? { 'x-starchoir-approval-tool-ids': '1', 'x-starchoir-agy-forms': '1', [AGY_SKIP_HEADER]: this.options.agySkipRunning ? '1' : '0' } : {}), ...(this.options.imageThumbnails && this.options.files ? { 'x-starchoir-image-thumbnails':'1', 'x-starchoir-file-versions':'1' } : {}), ...(this.options.bridgeReload ? { 'x-starchoir-bridge-reload': '1' } : {}), ...(this.options.piSourceFile ? { 'x-starchoir-pi-source-file': '1' } : {}), ...(this.options.exactSourceArchive ? { 'x-starchoir-exact-source-archive': '1' } : {}), ...(this.options.sourceArchive ? { 'x-starchoir-source-archive': '1' } : {}), 'x-starchoir-records': '1', 'x-starchoir-workflows': '1', 'x-starchoir-channels': '1', 'x-starchoir-mail': '1', 'x-starchoir-focus': '1', 'x-starchoir-background-activity': '1', 'x-starchoir-context-settings': '1', 'x-starchoir-pi-budgets': '1', 'x-starchoir-approval-modes': '1', ...(this.options.version === 'starchoir-claude' ? { 'x-starchoir-claude-modes': '1', 'x-starchoir-claude-busy-modes': '1', 'x-starchoir-approval-tool-ids': '1' } : {}), ...(this.options.restore ? { 'x-starchoir-content-restore': '1' } : {}), ...(this.options.messagePage ? { 'x-starchoir-message-bodies': '1' } : {}), ...(this.options.harnesses?.length ? { 'x-starchoir-harnesses': this.options.harnesses.join(',') } : {}), ...(this.options.peers ? { [PEER_APPROVAL_HEADER]: '1', 'x-starchoir-goals':'1', 'x-starchoir-session-file': '1' } : {}), ...(this.options.goals ? { 'x-starchoir-goals': '1' } : {}) } });
    this.ws = ws; this.ready = false; this.attentionReady = false; this.lastPong = Date.now();
    ws.on('error', () => {});
    ws.on('pong', () => { this.lastPong = Date.now(); });
    this.watchdog = setInterval(() => { if (Date.now() - this.lastPong > 120_000) ws.terminate(); else if (ws.readyState === WebSocket.OPEN) ws.ping(); }, 5000);
    let challenged = false;
    const authTimer = setTimeout(() => { if (!this.ready) ws.terminate(); }, 20_000);
    ws.on('message', async (raw, binary) => {
      if (this.stopped || this.ws !== ws) return;
      try {
        if (binary) throw new Error('Binary frame');
        const frame = serverFrame.parse(JSON.parse(raw.toString()));
        if (Buffer.byteLength(raw.toString()) > (['command', 'human_input_batch', 'question_answer', 'record_response', 'workflow_response', 'channel_response', 'agent_profile'].includes(frame.type) ? MAX_COMMAND_FRAME : ['file_request', 'migration_request'].includes(frame.type) ? MAX_MEDIA_FRAME : MAX_FRAME)) throw new Error('Frame limit');
        if (frame.type === 'challenge' && !challenged && !this.ready) {
          challenged = true;
          const { machine, privateKey } = this.options.config;
          const hello = { v: 1, type: 'hello', machine, runtime: this.options.runtime, piVersion: this.options.version ?? 'unknown', ...(this.usageCapability && this.options.providerUsage ? { providerUsage: true } : {}), ...(this.options.peers ? { peers: true } : {}), ...(this.options.linkedSessions ? { linkedSessions: true } : {}), ...(this.options.messageChannels ? { messageChannels: true } : {}), ...(this.attentionCapability ? { attention: true } : {}), content: this.options.content ?? false, advancedControls: this.options.advancedControls ?? true, modelWhileBusy: this.options.modelWhileBusy ?? false, resumeSessions: this.options.resumeSessions ?? false, ...(this.branchCapability && this.options.branchSessions ? { branchSessions: true } : {}), ...(this.receiptCapability && this.options.receipts ? { receiptLookup: true } : {}), launchSessions: this.options.resumeSessions ?? false, ...(this.directoryCapability && this.options.resumeSessions && this.options.launchDirectories ? { launchDirectories: true } : {}), ...(this.options.namedLaunchSessions ? { namedLaunchSessions: true } : {}), ...(this.options.descriptiveTmux ? { descriptiveTmux: true } : {}), ...(this.options.cancelTools ? { cancelTools: true } : {}), ...(this.options.backgroundTools ? { backgroundTools: true } : {}), ...(this.options.toolDetails ? { toolDetails: true } : {}), migration: !!this.options.migration, thinkingControls: this.options.thinkingControls ?? false, thinkingWhileBusy: this.options.thinkingWhileBusy ?? this.options.thinkingControls ?? false, ...(this.options.models ? { modelCatalog: true } : {}), ...(this.options.files ? { files: true, ...(this.options.largeFileReads ? { largeFileReads: true } : {}), ...(this.options.largeFiles ? { largeFiles: true } : {}), ...(this.options.localFileImport && this.options.localFileState && this.options.localFileProof ? { localFileImport: true, localFileState: this.options.localFileState } : {}), folderApproval: true, ...(this.folderBrowsingCapability ? { folderBrowsing: true } : {}), ...(this.options.uploadResume ? { uploadResume: true } : {}) } : {}), ...(this.options.subagents ? { subagents: true } : {}), ...(this.options.tree ? { tree: true } : {}), ...(this.options.history ? { history: true } : {}), ...(this.options.lifecycle ? { lifecycle: this.options.lifecycle } : {}), ...(this.options.slashCommands ? { slashCommands: [...this.options.slashCommands] } : {}), ...(this.options.navigation ? { navigation: this.options.navigation } : {}), wakeups: this.options.wakeups ?? true, summary: this.summary(), signature: sign(null, Buffer.from(signaturePayload(frame.nonce, machine, this.options.runtime)), privateKey).toString('base64') };
          while (hello.slashCommands?.length && Buffer.byteLength(JSON.stringify(hello)) > MAX_FRAME) hello.slashCommands.pop();
          this.send(hello);
        } else if (frame.type === 'registered' && challenged && !this.ready) {
          this.profile = undefined;
          this.repoProfilesReady = frame.repoProfiles === true; this.repoProfilesLast = undefined;
          this.sessionArchiveReady = frame.sessionArchive === true;
          this.threadAnswersReady = frame.threadAnswers === true; this.fileChangesReady = frame.fileChanges === true;
          this.sessionSwitchReady = frame.sessionSwitch === true;
          this.ready = true; this.recordsReady = frame.records === true; this.agyFormsReady = frame.agyForms === true; this.claudeModesReady = frame.claudeModes === true; this.agyPolicyReady = frame.agyPolicy === true; this.backgroundActivityReady = frame.backgroundActivity === true; this.approvalModesReady = frame.approvalModes === true; this.contextSettingsReady = frame.contextSettings === true; this.piBudgetsReady = frame.piBudgets === true; this.goalReady = frame.goals === true; this.focusReady = frame.focus === true; this.sessionFileReady = frame.sessionFile === true; this.attentionReady = frame.attention === true; this.peerReady = frame.peers === true; this.wakeupReady = frame.wakeups === true; this.wakeupRepeatReady = frame.wakeupRepeat === true; this.operatorRelayReady = frame.operatorRelay === true; this.threadsReady = 'threads' in frame && frame.threads === true; this.secretFormsReady = frame.secretForms === true; this.formsReady = frame.forms === true; this.attempts = 0; this.readyAt = Date.now(); clearTimeout(authTimer);
          if (frame.localFileProbe) { let proof: string | undefined; try { proof = this.options.localFileProof?.(frame.localFileProbe); } catch { /* The coordinator may not share this filesystem. */ } if (proof) this.send({ v: 1, type: 'local_file_proof', id: frame.localFileProbe, proof }); }
          this.clearCapture();
          if (this.options.content && frame.capture) {
            this.permissionReceipts = frame.capture.permissionReceipts === true;
            this.approvalToolIds = frame.capture.approvalToolIds === true;
            this.messageBodies = frame.capture.messageBodies === true; this.generation = frame.capture.generation; this.lazyTools = frame.toolDetails === true;
            const restore = frame.capture.restore && this.options.restore;
            this.options.capture?.(true, this.lazyTools, !!restore);
            if (restore) this.restoreContent(restore());
            this.flushContent();
            this.contentTimer = setInterval(() => this.flushContent(), 250);
          }
          this.options.status(this.generation ? 'connected · live content shared' : 'connected · metadata only');
          if (this.pendingQuestion && (this.pendingQuestion.native?.kind !== 'form' || this.supportsAgyForms)) this.question(this.pendingQuestion);
          this.lastBeatSummary = undefined; this.refresh(); this.reportRepoProfiles();
          this.beat = setInterval(() => { this.refresh(); this.reportRepoProfiles(); }, Math.max(50, Math.min(frame.heartbeatMs, 10_000)));
        } else if (frame.type === 'peer_response' && this.ready) {
          this.peerPending.get(frame.id)?.finish(frame.result);
        } else if (frame.type === 'record_response') {
          this.recordPending.get(frame.id)?.(frame.result);
        } else if (frame.type === 'workflow_response') {
          this.workflowPending.get(frame.id)?.(frame.result);
        } else if (frame.type === 'mail_ready' && this.ready) {
          this.mailReady = true;
        } else if (frame.type === 'mail_response') {
          this.mailPending.get(frame.id)?.(frame.result);
        } else if (frame.type === 'channel_response') {
          this.channelPending.get(frame.id)?.(frame.result);
        } else if (frame.type === 'channels_ready' && this.ready) {
          this.channelsReady = true;
        } else if (frame.type === 'workflows_ready' && this.ready) {
          this.workflowsReady = true;
        } else if (frame.type === 'project_state_response') {
          this.projectPending.get(frame.id)?.resolve(frame.state);
        } else if (frame.type === 'project_apply_response') {
          this.projectPending.get(frame.id)?.resolve(frame.result);
        } else if (frame.type === 'wakeup_response') {
          this.wakeupPending.get(frame.id)?.resolve(frame);
        } else if (frame.type === 'wakeup_cancel_response') {
          this.wakeupPending.get(frame.id)?.resolve(frame);
        } else if (frame.type === 'human_input_batch' && this.ready) {
          if (!this.options.executeHumanBatch) throw Error('Batch unsupported');
          const results = await this.options.executeHumanBatch(frame.commands).catch(() => []);
          if (this.stopped || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
          frame.commands.forEach(({ id, seq }, i) => this.send({ v: 1, type: 'result', id, seq, outcome: results[i] ?? 'uncertain' }));
          this.refresh();
        } else if (frame.type === 'agent_profile' && this.ready) {
          this.profile = frame.context ?? undefined;
        } else if (frame.type === 'command' && this.ready) {
          // A local persistence failure must not kill the session: the honest outcome is
          // 'uncertain' and the connection stays up. Only malformed frames close the socket.
          let result: Outcome;
          try { result = await this.options.execute(frame); }
          catch { result = 'uncertain'; }
          // An outcome that settles after a reconnect goes out on the current connection; the coordinator accepts it
          // for the same runtime. One that settles while disconnected is found by the receipt lookup instead.
          if (this.stopped || !this.ready || this.ws?.readyState !== WebSocket.OPEN) return;
          this.send({ v: 1, type: 'result', id: frame.id, seq: frame.seq, outcome: result });
          this.refresh();
        } else if (frame.type === 'resume_peers' && this.ready && this.options.resumePeer) {
          const resume = this.options.resumePeer;
          const receipts = await Promise.all(frame.commands.map(async ref => {
            const outcome = await resume(ref).catch(() => null);
            return { id: ref.id, seq: ref.seq, outcome };
          }));
          if (this.ready && this.ws === ws) this.send({ v: 1, type: 'receipt_response', id: frame.id, receipts });
        } else if (frame.type === 'receipt_request' && this.ready) {
          if (!this.receiptCapability || !this.options.receipts) throw new Error('Receipt lookup unavailable');
          let receipts: { id: string; seq: number; outcome: Outcome | null }[] = [];
          try { if (frame.runtime === this.options.runtime && frame.localId === this.summary().localId) receipts = this.options.receipts?.(frame.commands) ?? []; } catch { /* unavailable ledger remains unconfirmed */ }
          this.send({ v: 1, type: 'receipt_response', id: frame.id, receipts });
        } else if (frame.type === 'usage_request' && this.ready) {
          let result: import('../../protocol/src/usage.ts').ProviderUsage | null = null;
          const selected = `${frame.provider}/${frame.model}`; const controller = new AbortController();
          if (!this.usageLoad && this.usageCapability && this.options.providerUsage && frame.runtime === this.options.runtime && frame.localId === this.summary().localId && this.summary().model === selected) {
            this.usageLoad = controller;
            try { result = await this.options.providerUsage(controller.signal); } catch { /* Metrics do not alter model execution. */ }
            finally { if (this.usageLoad === controller) this.usageLoad = undefined; }
          }
          if (this.stopped || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
          if (controller.signal.aborted || this.summary().model !== selected) result = null;
          if (result && !frame.provenance) {
            const { observedAt, ...legacy } = result;
            result = { ...legacy, checkedAt: observedAt ?? legacy.checkedAt, source: legacy.source === 'session_estimate' ? 'account' : legacy.source };
          }
          this.send({ v: 1, type: 'usage_response', id: frame.id, result });
        } else if (frame.type === 'history_request' && this.ready) {
        let page: HistoryPage | null = null;
        try { page = this.options.history?.(frame.before, frame.anchor, frame.compact) ?? null; } catch { /* unavailable branch */ }
        if (page && !this.usageCapability) page = { ...page, rows: page.rows.map(entry => ({ ...entry, row: this.contentRow(entry.row) })) };
        const payload = JSON.stringify({ v: 1, type: 'history_response', id: frame.id, page });
        if (Buffer.byteLength(payload) <= MAX_FRAME) this.send(JSON.parse(payload));
        else this.send({ v: 1, type: 'history_response', id: frame.id, page: null });
      } else if (frame.type === 'tool_find_request' && this.ready) {
        let result: { match: { rowId: string; excerpt: string } | null; partial: boolean } = { match: null, partial: true };
        try { result = this.options.toolFind?.(frame.rows, frame.required, frame.any) ?? result; } catch { /* unavailable capture */ }
        this.send({ v: 1, type: 'tool_find_response', id: frame.id, ...result });
      } else if (frame.type === 'archive_search_request' && this.ready) {
        let match: ArchiveSearchMatch | null = null;
        try { match = this.options.archiveSearch?.(frame.required, frame.any) ?? null; } catch { /* unavailable archive */ }
        this.send({ v: 1, type: 'archive_search_response', id: frame.id, match });
      } else if (frame.type === 'body_request' && this.ready && this.messageBodies) {
        let text: string | null = null;
        try { text = this.options.messagePage?.(frame.cursor) ?? null; } catch { /* Row no longer available. */ }
        this.send({ v: 1, type: 'body_response', id: frame.id, page: text ? { ...frame.cursor, text } : null });
      } else if (frame.type === 'tool_request' && this.ready) {
        let row: Extract<ContentRow, { kind: 'tool' }> | null = null;
        try { row = this.options.toolDetails?.(frame.rowId) ?? null; if (row) { const media = this.options.toolMedia?.(frame.rowId); if (media) this.media(frame.rowId, media.mime, media.data); } } catch { /* unavailable tool */ }
        const payload = JSON.stringify({ v: 1, type: 'tool_response', id: frame.id, row });
        if (Buffer.byteLength(payload) <= MAX_FRAME) this.send(JSON.parse(payload));
        else this.send({ v: 1, type: 'tool_response', id: frame.id, row: null });
      } else if (frame.type === 'tree_request' && this.ready) {
          let page: TreePage | null = null;
          try { page = this.options.tree?.(frame.offset) ?? null; } catch { /* unavailable snapshot */ }
          const payload = JSON.stringify({ v: 1, type: 'tree_response', id: frame.id, page });
          if (Buffer.byteLength(payload) <= MAX_FRAME) this.send(JSON.parse(payload));
          else this.send({ v: 1, type: 'tree_response', id: frame.id, page: null });
        } else if (frame.type === 'linked_sessions_request' && this.ready) {
          let result: import('../../protocol/src/linked-sessions.ts').LinkedSessionsResult | null = null;
          try { if (frame.runtime === this.options.runtime && frame.localId === this.options.summary().localId) result = await this.options.linkedSessions?.(frame.offset) ?? null; } catch { /* Peer unavailable. */ }
          if (!this.stopped && this.ws === ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ v: 1, type: 'linked_sessions_response', id: frame.id, result }));
        } else if (frame.type === 'provider_login_request' && this.ready) {
          if (this.ws !== ws) return;
          const result = this.options.providerLogin && this.options.resumeSessions && frame.runtime === this.options.runtime && frame.localId === this.options.summary().localId
            ? await this.options.providerLogin.request(frame.owner,frame.operation) : {state:'unavailable'};
          if (this.ws === ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({v:1,type:'provider_login_response',id:frame.id,result}));
        } else if (frame.type === 'claude_login_request' && this.ready) {
          if (this.ws !== ws) return;
          const result = this.options.claudeLogin && this.options.resumeSessions && frame.runtime === this.options.runtime && frame.localId === this.options.summary().localId
            ? await this.options.claudeLogin.request(frame.owner,frame.operation) : {state:'disabled'};
          if (this.ws === ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({v:1,type:'claude_login_response',id:frame.id,result}));
        } else if (frame.type === 'directory_request' && this.ready) {
          let result: import('../../protocol/src/launch-directory-schema.ts').DirectoryResult;
          try { result = frame.runtime === this.options.runtime && frame.localId === this.options.summary().localId && this.options.launchDirectories ? await this.options.launchDirectories(frame.operation) : { status: 'denied' }; }
          catch { result = { status: frame.operation.create ? 'uncertain' : 'unavailable' }; }
          if (this.stopped || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
          ws.send(JSON.stringify({ v: 1, type: 'directory_response', id: frame.id, result }));
        } else if (frame.type === 'migration_request' && this.ready) {
          let result: import('../../protocol/src/migration.ts').MigrationResult;
          try { result = frame.runtime === this.options.runtime && frame.localId === this.options.summary().localId && this.options.migration ? await this.options.migration(frame.operation) : { error: 'denied' }; }
          catch { result = { error: 'uncertain' }; }
          if (this.stopped || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
          ws.send(JSON.stringify({ v: 1, type: 'migration_response', id: frame.id, result }));
        } else if (frame.type === 'file_request' && this.ready) {
          const result = frame.runtime === this.options.runtime && frame.localId === this.options.summary().localId && this.options.files ? await this.options.files(frame.operation, frame.localId) : { error: 'denied' as const };
          if (this.stopped || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
          this.sendFile(JSON.stringify({ v: 1, type: 'file_response', id: frame.id, result: frame.localId === this.options.summary().localId ? result : {error:'denied'} }));
        } else if (frame.type === 'models_request' && this.ready) { void this.queueModels();
        } else if (frame.type === 'question_answer' && this.ready) {
          if (frame.response.id === this.pendingQuestion?.id) this.options.answer?.(frame.response);
        } else if (frame.type === 'revoke') { this.stop(); this.options.status('revoked'); }
        else throw new Error('Unexpected frame');
      } catch { ws.close(1008, 'Invalid frame or local persistence failure'); }
    });
    ws.on('close', (code, reason) => {
      clearTimeout(authTimer); clearInterval(this.beat); clearInterval(this.watchdog);
      if (this.ws !== ws || this.stopped) return;
      this.options.providerLogin?.close(); this.options.claudeLogin?.close();
      const wasReady = this.ready; this.ready = false; this.clearOutbox(); this.clearCapture(); this.clearModels(); this.clearPeers(); this.clearProjects(); this.clearRecords(); this.clearWakeups(); this.clearUsage();
      if (code === 1008 && challenged && !wasReady && this.attentionCapability) { this.attentionCapability = false; this.retry = setTimeout(() => this.connect(), 250); return; }
      if (code === 1008 && challenged && !wasReady && this.folderBrowsingCapability && this.options.files) { this.folderBrowsingCapability = false; this.retry = setTimeout(() => this.connect(), 250); return; }
      if (code === 1008 && challenged && !wasReady && this.receiptCapability && this.options.receipts) { this.receiptCapability = false; this.options.status('reconnecting · receipt lookup unsupported'); this.retry = setTimeout(() => this.connect(), 250); return; }
      if (code === 1008 && challenged && !wasReady && this.branchCapability && this.options.branchSessions) { this.branchCapability = false; this.options.status('reconnecting · separate branching unsupported'); this.retry = setTimeout(() => this.connect(), 250); return; }
      if (code === 1008 && challenged && !wasReady && this.usageCapability && (this.options.providerUsage || this.summary().usage)) { this.usageCapability = false; this.options.status('reconnecting · usage metadata unsupported'); this.retry = setTimeout(() => this.connect(), 250); return; }
      if (code === 1008 && challenged && !wasReady && this.directoryCapability && this.options.resumeSessions && this.options.launchDirectories) { this.directoryCapability = false; this.options.status('reconnecting · compatibility'); this.retry = setTimeout(() => this.connect(), 250); return; }
      // A rejected frame must not retire the session for good: the coordinator is a single-user
      // relay and a transient refusal is worth retrying before asking the operator to reconnect.
      if (code === 1008) {
        if (wasReady && Date.now() - this.readyAt > 60_000) this.denials = 0;
        this.denials++;
        if (this.denials <= 4) { this.options.status(`reconnecting · coordinator rejected the connection${reason?.length ? ` (${reason.toString().slice(0, 40)})` : ''}`); this.retry = setTimeout(() => this.connect(), Math.min(30_000, 1_000 * 2 ** this.denials)); return; }
        // Keep trying slowly: a coordinator fix or redeploy then reconnects every session by itself.
        this.options.status('denied; retrying every 5 min, or reconnect locally'); this.retry = setTimeout(() => this.connect(), 300_000); return;
      }
      this.options.status('reconnecting');
      this.retry = setTimeout(() => this.connect(), Math.min(30_000, 500 * 2 ** Math.min(this.attempts++, 6)) * (0.75 + Math.random() * 0.5));
    });
  }
}
