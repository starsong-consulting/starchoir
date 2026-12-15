import { ClaudeLogin } from '../../../packages/protocol/src/claude-login.ts';
import { claudeLoginOperation, type ClaudeLoginOperation, type ClaudeLoginResult } from '../../../packages/protocol/src/claude-login-schema.ts';
import { LoginRelay } from './login-relay.ts';
import { KEY_ACTIONS, loginOperation, type LoginOperation, type LoginResult } from '../../../packages/protocol/src/provider-login-schema.ts';
import { fitsHumanBatch } from '../../../packages/protocol/src/human-input.ts';
import { ConversationRecords } from './conversation-records.ts';
import { HarnessSwitches, modelControl, SwitchError, switchInput } from './harness-switch.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, createPublicKey, randomUUID, verify, timingSafeEqual } from 'node:crypto';
import { voiceRequest, voicePayload, voiceLifetime } from '../../../packages/protocol/src/voice.ts';
import { ImageQueue } from './image-queue.ts';
import { localImageDigest } from './thumbnail.ts';
import { closeSync, createReadStream, readFileSync, existsSync, mkdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { acquireServerLock } from './server-lock.ts';
import { pipeline } from 'node:stream/promises';
import { join, extname, resolve } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib';
import { homedir, hostname } from 'node:os';
import type { Socket } from 'node:net';
import { z } from 'zod';
import { entryId } from '../../../packages/protocol/src/tree.ts';
import { inventoryCompared, inventoryDelta, type InventoryDocument } from '../../../packages/protocol/src/inventory-delta.ts';
import { AGY_NEW_SESSION_HEADER, AGY_SKIP_HEADER, agyPolicyRequest, agyPolicyPayload, stageAgySkip } from '../../../packages/protocol/src/agy-launch-policy.ts';
import { checkFormAnswer, MAX_FORM_FRAME } from '../../../packages/protocol/src/forms.ts';
import { agentFrame, browserControl, browserQuestionAnswer, enrollment, MAX_FRAME, MAX_MEDIA_FRAME, COMMAND_TTL, signaturePayload, sessionKey, type Summary, type Command, type QuestionRequest, type TodoTask, type ContentRow, type ExternalSearchMatch, MAX_NATIVE_CAPTURE_ROWS, MAX_GLOBAL_CONTENT, MAX_CONTENT_FRAME, MAX_COMMAND_FRAME } from '../../../packages/protocol/src/index.ts';
import { hash, secret, readPrivate, writePrivate, secureUrl, privateDir, scopedPeerId, agentStateDir } from '../../../packages/protocol/src/local.ts';
import { ProviderLogin } from '../../../packages/protocol/src/provider-login.ts';
import { COMMAND_LEDGER_LIMIT, DEFERRED_RELOAD_OWNER_PREFIX, Store } from './store.ts';
import { SessionRecency } from './session-recency.ts';
import { ConvertError, DocumentConverter } from './document-convert.ts';
import { deleteConversation, DeleteConversationError } from './delete-conversation.ts';
import { isNewSessionReplacement, preserveSessionMetadata } from './preserve-session-metadata.ts';
import { SessionLabels, SessionLabelError } from './labels.ts';
import { SessionTemplates, SessionTemplateError } from './session-templates.ts';
import { Workflows, workflowApi } from './workflows.ts';
import type { WorkflowResult } from '../../../packages/protocol/src/workflows.ts';
import { Links, linkApi } from './links.ts';
import { Channels, ChannelError, channelApi } from './channels.ts';
import { Tags } from './tags.ts';
import { dispatcherResultHint, isDispatcher } from '../../../packages/protocol/src/dispatcher.ts';
import { PinnedModels, PinnedModelError } from './pinned-models.ts';
import { Projects } from './projects.ts';
import { Workspaces } from './workspaces.ts';
import { hasSharedFile, transcript } from './workspace-read.ts';
import { WorkspaceApprovals } from './workspace-approvals.ts';
import { PeerGrants } from './peer-grants.ts';
import { PeerRecovery } from './peer-recovery.ts';
import { DEFAULT_WORKSPACE, PEER_APPROVAL_HEADER, workspaceDecision, workspaceId, workspaceMutation, type ApprovalScope, type PeerAccessKind } from '../../../packages/protocol/src/workspaces.ts';
import { brettoConfigMutation, projectMutation } from '../../../packages/protocol/src/projects.ts';
import { BrettoSync } from './bretto.ts';
import { administrator, authorize, type Principal } from './auth.ts';
import { ActivityLog } from './activity.ts';
import { LiveContentStore } from './live-content.ts';
import { configuredHarnesses, LAUNCHER_LOCAL_ID } from '../../../packages/protocol/src/launch.ts';
import { acpHarness, supportsNativeSteer, harnessLabel, supportsHarnessHandoff, supportsCompaction, supportsExtensionReload, launchIdentity, nativeIdentity, nativeHarness, type NativeHarness } from '../../../packages/protocol/src/native-harness.ts';
import { transcriptDirectory } from './transcript-directory.ts';
import { launchPi, LaunchDirectoryError, LaunchExecutableError, LaunchSessionExistsError, launchRequest, localMachine, resumeRequest, branchRequest, resumeTmuxSession, namedTmuxSession, namedResumeTmuxSession } from './launch.ts';
import { rankCandidates, searchRepresentatives, searchSessions, type SearchCandidate } from './search.ts';
import { CcriderIndex, ccriderLocalId, type CcriderOptions } from './ccrider.ts';
import { ToolSearchRelay } from './tool-search.ts';
import { ArchiveSearchRelay } from './archive-search.ts';
import { ArchiveIndex } from './archive-index.ts';
import { ModelCatalogStore } from './models.ts';
import { ReloadQueue, ReloadQueueError } from './reloads.ts';
import { Wakeups, WakeupError, type WakeDispatch } from './wakeups.ts';
import { reloadRequest, reloadCancellation } from '../../../packages/protocol/src/reloads.ts';
import type { Wakeup } from '../../../packages/protocol/src/wakeups.ts';
import { MigrationRelay, MigrationTransfers } from './migration.ts';
import { migrationPreviewRequest } from '../../../packages/protocol/src/migration.ts';
import { localAgyPreview } from './local-agy-preview.ts';
import { FileRelay } from './files.ts';
import { LaunchDirectoryRelay } from './launch-directory.ts';
import { AssetScope, DOC, ASSET, documentPath, passiveMime, resourcePath, splitFileUrl } from './html-files.ts';
import { HtmlPreviews, HTML_PREVIEW_BYTES, HTML_PREVIEW_CSP, HTML_INTERACTIVE_CSP } from './html-preview.ts';
import { UsageRelay } from './usage.ts';
import { UsageHistory } from './usage-history.ts';
import { WrittenFiles, toolFiles } from './written-files.ts';
import { readClaudeAccountUsage } from '../../../packages/harness-host/claude-quota.ts';
import { WorkPulse } from './work-pulse.ts';
import { reviewSessionRequest, suggestionMutation } from '../../../packages/protocol/src/work.ts';
import { USAGE_PROVENANCE_HEADER, usageModel } from '../../../packages/protocol/src/usage.ts';
import { LinkedSessionsRelay } from './linked-sessions.ts';
import { inspectLaunchDirectory } from '../../../packages/protocol/src/launch-directory.ts';
import { directoryOperation } from '../../../packages/protocol/src/launch-directory-schema.ts';
import { SessionFiles, versionToken } from '../../../packages/pi-extension/src/files.ts';
import { MultipartError, multipartUpload, relayMultipart, localMultipart } from './multipart.ts';
import { DownloadError, IMMUTABLE, REVALIDATE, sendLocalFile, streamDownload } from './download.ts';
import { TreeRelay } from './tree.ts';
import { HistoryRelay } from './history.ts';
import { bodyCursor } from '../../../packages/protocol/src/message-body.ts';
import { MessageBodyRelay } from './message-bodies.ts';
import { ToolDetailRelay } from './tool-details.ts';
import { SubagentStore } from './subagents.ts';
import { PushAlerts } from './push.ts';
import { AgentMail, type MailOptions } from './agent-mail.ts';
import { sessionMailChange } from '../../../packages/protocol/src/agent-mail.ts';
import { fileOperation, fileToken, FILE_CHUNK_BYTES, LEGACY_MAX_FILE_BYTES, type FileResult } from '../../../packages/protocol/src/files.ts';
import { PEER_FILE_CHUNK, SESSION_ARCHIVE_HEADER, THREAD_ANSWER_HEADER, FILE_CHANGES_HEADER, SESSION_SWITCH_HEADER, isThreadOperation, peerResult, type PeerOperation, type PeerResult } from '../../../packages/protocol/src/peers.ts';
import { peerDelivery, type OperatorRelay, type PeerDelivery, type ThreadRelation } from '../../../packages/protocol/src/messages.ts';
import { OPEN_REQUEST_MS, OPERATOR_INPUT_KINDS, OperatorTurns } from './operator-turns.ts';
import { AgentProfiles, profileUpdate } from './agent-profiles.ts';
import { repoProfilesFile, type RepoProfilesReport, type RepoSnapshot, type WorkerRole } from '../../../packages/protocol/src/agent-profiles.ts';
import { Threads, ThreadError, resolveStartupModel, threadKey, type Conversation, type ThreadLaunch } from './threads.ts';
import { ThreadTurns, turnReport } from './thread-turns.ts';
import { threadPeer, type ThreadCaller, type ThreadMember, type ThreadPeerDeps, type ThreadSend } from './thread-peers.ts';
import { threadCreate, threadMutation, defaultThreadTitle, type ThreadCreate } from '../../../packages/protocol/src/threads.ts';

interface Machine { id: string; label: string; publicKey: string; revoked: number; peers: number; }
interface Session { id: string; machine: string; runtime: string; localId: string; summary: string; lastSeen: number; status: string; }
interface CommandRow { id: string; session: string; runtime: string; seq: number; kind: string; created: number; expires: number; status: string; requestHash: string; owner: string; }
interface CaptureRestore { generation: string; bytes: number; rows: { row: ContentRow; history?: true; at?: number }[]; }
// Agents that predate repeating wake-ups reject the extra field.
const agentWakeups = (repeat?: boolean) => (row: Wakeup): Wakeup => { if (repeat) return row; const { repeat: _omitted, ...rest } = row; return rest; };
interface Live { mailTools?: boolean; peerRecovery?: PeerRecovery; repoProfilesCapable?: boolean; repoProfiles?: RepoProfilesReport; scratchpad?: boolean; profiles?: boolean; largeCommands: boolean; threads?: boolean; peerPages?: boolean; wakeupRepeat?: boolean; operatorRelay?: boolean; claudeBusyModes?: boolean; providerLogin?:string; providerKeys?: boolean; claudeLogin?: string; humanBatch?: boolean; turnRedirect?: boolean; restore?: CaptureRestore; agySkipRunning?: boolean; piSourceFile: boolean; exactSourceArchive: boolean; background?: Summary['background']; localAgy?: NonNullable<ReturnType<typeof localAgyPreview>>; bridgeReload: boolean; sourceArchive: boolean; harnesses: NativeHarness[]; attention: boolean; sessionFile?: boolean; peerApprovals?: boolean; compactionHold?: boolean; compaction?: { command: string; started: boolean }; ws: WebSocket; machine: string; runtime: string; session: string; seen: number; connectedAt: number; peers: boolean; messageChannels: boolean; advancedControls: boolean; modelWhileBusy: boolean; resumeSessions: boolean; branchSessions: boolean; receiptLookup: boolean; receiptPending?: { id: string; at: number; commands: Map<string, number> }; receiptAttemptAt?: number; launchSessions: boolean; launchDirectories: boolean; linkedSessions: boolean; namedLaunchSessions: boolean; descriptiveTmux: boolean; migration: boolean; cancelTools: boolean; backgroundTools?: boolean; providerUsage: boolean; usageProvenance?: boolean; toolDetails: boolean; thinkingControls: boolean; thinkingWhileBusy: boolean; modelCatalog: boolean; modelRequestedAt: number; modelRequestedRevision?: string; files: boolean; largeFileReads: boolean; largeFiles: boolean; localFileImport: boolean; localFileState?: string; wakeups: boolean; localSocket: boolean; localVerified?: boolean; localProbe?: { id: string; path: string; expected: string; timer: ReturnType<typeof setTimeout> }; uploadResume: boolean; folderApproval: boolean; folderBrowsing: boolean; imageThumbnails:boolean; fileVersions:boolean; tree: boolean; history: boolean; subagents: boolean; slashCommands?: import('zod').infer<typeof import('../../../packages/protocol/src/index.ts').slashDescriptor>[]; lifecycle?: { detach: boolean; end: boolean; newSession?: boolean; clearContext?: boolean; restart?: boolean; compact?: boolean }; navigation?: { command: string; source: string }; }
interface Options { agentMail?: MailOptions; dir: string; origin: string; localAgentOrigin?: string; voiceOrigin?: string; port?: number; /** Listen address; 127.0.0.1 unless the operator opts in to network exposure. */ host?: string; heartbeatMs?: number; webDir?: string; launchSessions?: boolean; localLaunchSessions?: boolean; localAgentDir?: string; piExecutable?: string; tmuxExecutable?: string; pushSender?: ConstructorParameters<typeof PushAlerts>[2]; /** ccrider's session index on this host, searched as full harness history. */ ccrider?: CcriderOptions; }
// Every rejection carries a fixed, human-readable reason; never echo request or agent data.
const HTTP_REASONS: Record<number, string> = { 400: 'The request was not valid.', 401: 'Sign in again to continue.', 403: 'This action is not allowed for this session.', 404: 'That item no longer exists.', 409: 'The session changed. Refresh and try again.', 413: 'The request is too large.', 415: 'Unsupported request format.', 429: 'Too many requests. Wait a moment and try again.', 503: 'The session is not ready yet. It will retry when the session is live.' };
const NOT_READY = 'The session is reconnecting. Try again when it is live.';
class HttpError extends Error { constructor(public status: number, reason?: string) { super(reason ?? HTTP_REASONS[status] ?? 'Request failed.'); } }
// Per-minute frame allowances. A busy session legitimately produces bursts of one kind
// (tree reads, subagent snapshots, activity events); those must not starve each other or
// the shared budget, or a healthy socket stops reporting and looks offline. Kinds not
// listed here share the general allowance.
const FRAME_BUDGETS: Record<string, number> = { content: 1500, content_batch: 1500, content_restore: 1500, body_response: 3000, media: 300, migration_response: 4096, file_response: 4096, tree_response: 600, subagents: 600, event: 600 };
const GENERAL_FRAME_BUDGET = 600;
/** How long the operator has to decline resuming an ended thread that got a message. */
const THREAD_RESUME_DELAY = 10_000;
const CHANNEL_INGEST = /^\/api\/channels\/([a-z0-9][a-z0-9-]{0,63})\/events$/;

export function createCoordinator(options: Options) {
  const origin = secureUrl(options.origin).origin;
  const expectedHost = new URL(origin).host;
  const voice = secureUrl(options.voiceOrigin ?? origin);
  if (voice.origin !== origin && (voice.protocol !== 'https:' || voice.host === expectedHost)) throw Error('Voice requires a distinct HTTPS machine origin');
  const voiceApprovals = new Map<string, number>();
  let localAgentHost: string | undefined;
  if (options.localAgentOrigin !== undefined) {
    // Match the literal IPv4 listener only; never accept DNS aliases or URL-normalized IP spellings.
    if (!/^http:\/\/127\.0\.0\.1(?::[1-9][0-9]{0,4})?\/?$/.test(options.localAgentOrigin)) throw new Error('Local agent origin must use the literal HTTP loopback listener');
    const localOrigin = secureUrl(options.localAgentOrigin);
    if (Number(localOrigin.port || 80) !== (options.port ?? 8787)) throw new Error('Local agent origin must match the listening port');
    localAgentHost = localOrigin.host;
  }
  const heartbeatMs = options.heartbeatMs ?? 5_000;
  // A session stays controllable while any agent frame arrived within this window. The sweep
  // disconnects later, matching the agent's own 120 s pong watchdog; both ride out event loop stalls shorter than that, so 'stale' is observable.
  const liveWindow = heartbeatMs * 6; const sweepWindow = heartbeatMs * 24;
  privateDir(options.dir);
  const lock = join(options.dir, 'server.lock');
  acquireServerLock(lock); // Fail closed: only one writer/server may recover this database.
  const store = new Store(options.dir);
const recency = new SessionRecency(store);
const converter = new DocumentConverter(join(options.dir, 'libreoffice-profile'));
  const labels = new SessionLabels(store);
  const systemTags = new Tags(store);
  const templates = new SessionTemplates(store);
  const pinned = new PinnedModels(store);
  const projects = new Projects(store);
  const workspaces = new Workspaces(store);
  const workflowApprovals = new WorkspaceApprovals<WorkflowResult>();
  const workflows = new Workflows(store, workspaces, ({ session, context, workflow, existing, commit }) => {
    const from = { name: (context.name ?? 'Unnamed session').slice(0, 120), session, workspaceId: context.workspace };
    return workflowApprovals.request(randomUUID(), `peer/${context.machine}/${context.localId}`, hash(JSON.stringify(['workflow', workflow])), {
      from, to: { name: 'All workspaces', session: '', workspaceId: '*' }, text: `${existing ? 'Update' : 'New'} global workflow ${workflow.name}: ${workflow.description}\n\n${workflow.body}`, mode: 'follow_up', kind: 'workflow', dispatch: commit,
    });
  });
  const links = new Links(store);
  const workspaceApprovals = new WorkspaceApprovals<PeerResult>();
  const bretto = new BrettoSync(projects);
  store.db.exec("UPDATE sessions SET status='offline'; UPDATE commands SET status='uncertain' WHERE status='accepted'; UPDATE launches SET status='uncertain' WHERE status IN ('launching','accepted')");
  const launching = new Set<Promise<void>>();
  const adminPath = join(options.dir, 'admin-token');
  // A new admin credential (first start, or rotation by deleting the file) signs out every browser.
  if (!existsSync(adminPath)) { writePrivate(adminPath, secret() + '\n', true); store.db.exec('DELETE FROM browser_sessions'); }
  const adminHash = hash(readPrivate(adminPath).trim());
  // Browser logins live in SQLite so restarting the coordinator does not sign the user out.
  store.db.prepare('DELETE FROM browser_sessions WHERE expires<?').run(Date.now());
  const sessionTtl = 8 * 3600_000;
  const live = new Map<string, Live>();
  const heartbeatSummaries = new WeakMap<Live, string>();

  const coordinatorName = (process.env.STARCHOIR_NAME?.trim() || hostname().split('.')[0] || 'Starchoir').slice(0,80);
  const queuePreviews = new Map<string,{session:string;text:string;mode:string;createdAt:number;seenPending:boolean}>();
  const activity = new Map<string, ActivityLog>();
  const questions = new Map<string, QuestionRequest>();
  const todos = new Map<string, TodoTask[]>();
  const models = new ModelCatalogStore();
  const files = new FileRelay();
  const localClaudeLogin = new ClaudeLogin();
  const localLauncherId = randomUUID();
  const claudeRelay = new LoginRelay<ClaudeLoginOperation,ClaudeLoginResult>('claude_login_request',{state:'unavailable'});
  const providerRelay = new LoginRelay<LoginOperation,LoginResult>('provider_login_request',{state:'unavailable'});
  const directories = new LaunchDirectoryRelay();
  const htmlPreviews = new HtmlPreviews(); let htmlPreviewPending = 0;
  const linked = new LinkedSessionsRelay();
  const linkedCache = new Map<string, { until: number; result: Promise<import('../../../packages/protocol/src/linked-sessions.ts').LinkedSessionsResult | null> }>();
  const assetScopes = new Map<string, AssetScope>();
  const downloads = new Map<string, number>(); const downloadWaiters = new Set<() => void>();
  const imageQueue = new ImageQueue(); const hostThumbnailQueue = new ImageQueue(4);
  const uploads = new Set<string>();
  // Inventory polls consult the local machine config repeatedly; re-read it only when the file changes.
  const localMachines = new Map<string, { stamp: string; value: ReturnType<typeof localMachine> }>();
  function currentLocalMachine(dir = options.localAgentDir ?? agentStateDir()) {
    let stamp = 'missing';
    try { const file = statSync(join(dir, 'machine.json')); stamp = `${file.ino}:${file.size}:${file.mtimeMs}`; } catch { /* An absent config is cached as absent. */ }
    const cached = localMachines.get(dir); if (cached?.stamp === stamp) return cached.value;
    const value = localMachine(dir); localMachines.set(dir, { stamp, value }); return value;
  }
  function candidateLocalFileState(row: Session, entry: Live) {
    if (!entry.localSocket || !entry.localFileImport || !entry.localFileState) return undefined;
    const stateDir = options.localAgentDir ?? agentStateDir();
    const local = currentLocalMachine(); const enrolled = machine(row.machine);
    try { return local?.machine === row.machine && enrolled?.publicKey === local.publicKey && entry.localFileState === hash(`${resolve(stateDir)}\0${realpathSync(stateDir)}`) ? stateDir : undefined; }
    catch { return undefined; }
  }
  function localFileState(row: Session, entry: Live) { return entry.localVerified ? candidateLocalFileState(row, entry) : undefined; }
  function legacyAgyRoot(machineId: string, localId: string, cwd: string) {
    const dir = options.localAgentDir ?? agentStateDir();
    const local = currentLocalMachine(dir);
    if (!local || machineId !== local.machine || ![origin, options.localAgentOrigin].includes(local.url) || machine(machineId)?.publicKey !== local.publicKey) return;
    return localAgyPreview(dir, localId, cwd);
  }
  function checkedLegacyRoot(row: Session, entry: Live) {
    if (!entry.localAgy) return;
    const current = legacyAgyRoot(row.machine, row.localId, (JSON.parse(row.summary) as Summary).cwd);
    if (!current || current.pid !== entry.localAgy.pid || current.cwd !== entry.localAgy.cwd || current.stateDir !== entry.localAgy.stateDir) {
      entry.localAgy = undefined;
      throw new HttpError(403);
    }
    return current;
  }
  function clearLocalProbe(entry: Live) { if (!entry.localProbe) return; clearTimeout(entry.localProbe.timer); try { rmSync(entry.localProbe.path); } catch {} entry.localProbe = undefined; }
  const migrationRelay = new MigrationRelay();
  function migrationEndpoint(id: string) {
    const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(id) as unknown as Session | undefined;
    const entry = live.get(id);
    if (!options.launchSessions || !row || !entry?.migration || !canControl(row, Date.now())) return undefined;
    return { session: id, machine: row.machine, runtime: row.runtime, localId: row.localId, ws: entry.ws };
  }
  const migrations = new MigrationTransfers(store, migrationRelay, migrationEndpoint, id => {
    const entry = [...live.values()].find(entry => entry.machine === id && entry.migration && entry.launchSessions && migrationEndpoint(entry.session));
    return entry ? migrationEndpoint(entry.session) : undefined;
  });
  const tree = new TreeRelay();
  const usages = new UsageRelay(); const usageHistory = new UsageHistory(store);
  /** Reads the account usage for the session's selected model and records it in the weekly history. */
  async function readUsage(row: Session, entry: Live, refresh: boolean) {
    const selected = (JSON.parse(row.summary) as Summary).model ?? ''; const split = selected.indexOf('/'); const identity = usageModel.safeParse({ provider: selected.slice(0, split), model: selected.slice(split + 1) });
    if (!identity.success) return { selected, usage: null };
    let usage = await usages.request({ session: row.id, runtime: row.runtime, localId: row.localId, ws: entry.ws, provenance: entry.usageProvenance, ...identity.data }, refresh);
    if (usage?.provider === 'claude' && usage.source === 'account' && usage.observedAt === undefined) {
      // Older local bridges call their session estimate an account reading. Only the local, matching reset can be verified here.
      usage = { ...usage, source: 'session_estimate' };
      const local = entry.localSocket && currentLocalMachine();
      if (local && local.machine === row.machine && machine(row.machine)?.publicKey === local.publicKey && [origin, options.localAgentOrigin].includes(local.url)) usage = await readClaudeAccountUsage(usage);
    }
    if (usage) usageHistory.reading(row.machine, usage);
    return { selected, usage, provider: identity.data.provider };
  }
  const history = new HistoryRelay();
  // Message bodies of older history pages relayed to a dashboard, per live session.
  const historyBodies = new Map<string, Map<string, { version: string; length: number }>>();
  const messageBodies = new MessageBodyRelay();
  const toolDetails = new ToolDetailRelay();
  const toolSearch = new ToolSearchRelay();
  const archiveSearch = new ArchiveSearchRelay();
  const archiveIndex = new ArchiveIndex(store);
  const ccrider = options.ccrider ? new CcriderIndex(options.ccrider) : undefined;
  // Background indexing must neither reserve an interactive history slot nor run a burst of SQLite writes on reconnect.
  const archiveHistory = new HistoryRelay();
  const archiveBackfills = new Map<string, { entry: Live; localId: string; before: string | null; truncated: boolean }>();
  let archiveTimer: ReturnType<typeof setTimeout> | undefined;
  function paceArchive() {
    if (closing || archiveTimer || !archiveBackfills.size) return;
    archiveTimer = setTimeout(async () => {
      const first = archiveBackfills.entries().next().value;
      try {
        if (!first || closing) return;
        const [session, job] = first;
        const { entry, localId, before } = job;
        const page = await archiveHistory.request(session, entry.ws, before);
        if (closing || archiveBackfills.get(session) !== job || live.get(session) !== entry) return;
        archiveBackfills.delete(session);
        if (!page) return;
        archiveIndex.index(entry.machine, localId, page.rows.map(item => ({ ...item, history: true })));
        job.truncated ||= page.rows.some(item => item.row.truncated);
        if (!page.hasMore) { if (!job.truncated) archiveIndex.complete(entry.machine, localId); return; }
        if (!page.cursor || page.cursor === before) return;
        job.before = page.cursor;
        archiveBackfills.set(session, job);
      } catch { /* Archive indexing is best effort. */ }
      finally { archiveTimer = undefined; paceArchive(); }
    }, 200);
    archiveTimer.unref();
  }
  function backfillArchive(session: string, entry: Live) {
    if (!entry.history || archiveBackfills.has(session)) return;
    const localId = (store.db.prepare('SELECT localId FROM sessions WHERE id=?').get(session) as { localId: string } | undefined)?.localId;
    if (!localId || archiveIndex.isComplete(entry.machine, localId)) return;
    archiveBackfills.set(session, { entry, localId, before: null, truncated: false });
    paceArchive();
  }
  const subagents = new SubagentStore();
  const providerLogin = new ProviderLogin(undefined, options.localAgentDir);
  const push = new PushAlerts(store, origin, options.pushSender);
  const agentMail = options.agentMail && new AgentMail(options.agentMail, push);
  function mailSession(id: string) {
    const row = store.db.prepare('SELECT machine,localId,runtime,summary FROM sessions WHERE id=?').get(id) as unknown as Session | undefined;
    if (!row || machine(row.machine)?.revoked) return;
    return { machine: row.machine, localId: row.localId, runtime: row.runtime, label: (JSON.parse(row.summary) as Summary).name || row.localId };
  }
  const shareConversationName = (machineId: string, localId: string, name: string) =>
    store.db.prepare("UPDATE sessions SET summary=json_set(summary,'$.name',?) WHERE machine=? AND localId=? AND coalesce(json_extract(summary,'$.name'),'')<>?").run(name, machineId, localId, name);
  // Rows of older runtimes kept the name they had; the most recently seen runtime's name is the conversation's.
  for (const row of store.db.prepare("SELECT machine,localId,json_extract(summary,'$.name') AS name FROM sessions s WHERE lastSeen=(SELECT max(lastSeen) FROM sessions t WHERE t.machine=s.machine AND t.localId=s.localId) AND json_extract(summary,'$.name') IS NOT NULL AND EXISTS (SELECT 1 FROM sessions u WHERE u.machine=s.machine AND u.localId=s.localId AND coalesce(json_extract(u.summary,'$.name'),'')<>json_extract(s.summary,'$.name'))").all() as { machine: string; localId: string; name: string }[]) shareConversationName(row.machine, row.localId, row.name);
  const waitingPush = new Map<string, ReturnType<typeof setTimeout> | null>();
  // Open and resume requests from agents (the Dispatcher); a focused dashboard carries them out and acknowledges them.
  // Agent requests to show a session: held until a dashboard tab carries them out, the latest one per session.
  const dashboardRequests: { id: string; action: 'open' | 'resume' | 'notify'; session: string; at: number; launched?: true; show?: 'notify'; text?: string }[] = []; let lastDashboardPoll = 0;
  const holdDashboardRequest = (request: typeof dashboardRequests[number]) => dashboardRequests.splice(0, dashboardRequests.length, ...dashboardRequests.filter(item => item.action === 'notify' || item.session !== request.session), request);
  // Notifications queue beside the open and resume requests; the oldest go once 20 wait.
  const holdNotification = (request: typeof dashboardRequests[number]) => { dashboardRequests.push(request); const extra = dashboardRequests.filter(item => item.action === 'notify').length - 20; for (let n = 0; n < extra; n++) dashboardRequests.splice(dashboardRequests.findIndex(item => item.action === 'notify'), 1); };
  const runStarts = new Map<string, number>(); const LONG_RUN_MS = 2 * 60_000;
  // Browser sessions created before the renames carry the __Host-conning or __Host-pi_remote cookie until they expire.
  function sessionCookie(req: IncomingMessage) {
    const cookies = req.headers.cookie?.split(';').map(value => value.trim()) ?? [];
    for (const name of ['__Host-starchoir=', '__Host-conning=', '__Host-pi_remote=']) { const found = cookies.find(value => value.startsWith(name)); if (found) return found.slice(name.length); }
  }
  function browserId(req: IncomingMessage) { return hash(sessionCookie(req) ?? ''); }
  // Display history persists per conversation lineage (machine + Pi session id) so reloads,
  // reconnects and offline sessions still show their last entries.
  const content = new LiveContentStore({ load: lineage => store.loadLineage(lineage), version: lineage => store.lineageVersion(lineage), save: (lineage, rows) => store.saveLineage(lineage, rows), loadTools: lineage => store.loadToolLineage(lineage), saveTools: (lineage, rows) => store.saveToolLineage(lineage, rows) }, { persistDelayMs: 1500, onTool: (session, row, at) => {
    if (row.state !== 'success' || !row.input.includes('path"')) return;
    const owner = store.db.prepare('SELECT machine,localId,summary FROM sessions WHERE id=?').get(session) as { machine: string; localId: string; summary: string } | undefined; if (!owner) return;
    const paths = toolFiles(row, (JSON.parse(owner.summary) as Summary).cwd);
    writtenFiles.record(owner.machine, owner.localId, paths, at, row.id); fileChanged(owner.machine, owner.localId, paths);
    workPulse.noteWrittenFiles(owner.machine, owner.localId, paths);
  } });
  const writtenFiles = new WrittenFiles(store);
  // Recent file changes per conversation, numbered so a browser can tell which came after it opened a preview.
  const fileChanges: { seq: number; machine: string; localId: string; path: string; at: number }[] = []; let fileChangeSeq = 0;
  function fileChanged(machineId: string, localId: string, paths: string[]) {
    const now = Date.now();
    for (const path of paths) fileChanges.push({ seq: ++fileChangeSeq, machine: machineId, localId, path, at: now });
    while (fileChanges.length > 200 || fileChanges.length && now - fileChanges[0].at > 30 * 60_000) fileChanges.shift();
  }
  const workPulse = new WorkPulse(store);
  const wss = new WebSocketServer({ noServer: true, maxPayload: Math.max(MAX_MEDIA_FRAME, MAX_FORM_FRAME), perMessageDeflate: false });
  // One bounded global bucket: this is single-user behind Tailnet ACLs, not an Internet service.
  let requests = 0; let reads = 0; let bodyReads = 0; let ingests = 0;
  let requestWindow = Date.now();
  function rate(req: IncomingMessage) {
    if (Date.now() - requestWindow > 60_000) { requests = 0; reads = 0; bodyReads = 0; ingests = 0; requestWindow = Date.now(); }
    // Webhook sources have their own bucket so an alert storm cannot lock the dashboard out.
    if (req.method === 'POST' && CHANNEL_INGEST.test(req.url ?? '')) { if (++ingests > 600) throw new HttpError(429); return; }
    // Reserve read capacity for inventory even while draining very large native bodies.
    if (req.url?.startsWith('/api/message-body?') && ++bodyReads > 1500) throw new HttpError(429);
    const backgroundRead = req.method === 'GET' && (req.url === '/api/inventory' || req.url === '/api/linked-sessions' || req.url?.startsWith('/api/content?') || req.url?.startsWith('/api/message-body?') || req.url?.startsWith('/api/tool-group?') || req.url?.startsWith('/api/tool-detail?')) || req.method === 'POST' && req.url === '/api/tree';
    if (backgroundRead ? ++reads > 3000 : ++requests > 600) throw new HttpError(429);
  }
  function machine(id: string) { return store.db.prepare('SELECT m.*,COALESCE(p.enabled,0) AS peers FROM machines m LEFT JOIN peer_machines p ON p.machine=m.id WHERE m.id=?').get(id) as unknown as Machine | undefined; }
  function activeLogin(id: string) { return !!store.db.prepare('SELECT 1 FROM browser_sessions WHERE hash=? AND expires>?').get(id, Date.now()); }
  function principal(req: IncomingMessage) {
    const token = sessionCookie(req);
    if (!token) return undefined;
    return activeLogin(hash(token)) ? administrator : undefined;
  }
  function requirePermission(req: IncomingMessage, permission: 'view' | 'control' | 'admin') {
    const user = principal(req);
    if (!authorize(user, permission)) throw new HttpError(401);
    return user!;
  }
  // Leave libuv capacity for filesystem operations while compressing off the event loop.
  let compressing = 0; let queuedCompressionBytes = 0; const compressionQueue: (() => void)[] = [];
  function encodingQuality(req: IncomingMessage, name: string) {
    const parts = req.headers['accept-encoding']?.toLowerCase().split(',') ?? [];
    const part = parts.find(value => value.trim().split(';')[0].trim() === name) ?? parts.find(value => value.trim().split(';')[0].trim() === '*');
    if (!part) return 0; const parameter = part.split(';').slice(1).find(value => /^\s*q\s*=/.test(value));
    if (!parameter) return 1; const quality = Number(parameter.split('=')[1]); return Number.isFinite(quality) && quality >= 0 && quality <= 1 ? quality : 0;
  }
  function preferredEncoding(req: IncomingMessage) { const br = encodingQuality(req, 'br'); const gz = encodingQuality(req, 'gzip'); return br > 0 && br >= gz ? 'br' : gz > 0 ? 'gzip' : undefined; }
  function json(res: ServerResponse, status: number, data: unknown, serialized = JSON.stringify(data)) {
    const bytes = Buffer.from(serialized);
    res.setHeader('Vary', 'Accept-Encoding');
    const send = (payload: Buffer, compressed: boolean) => { if (res.destroyed || res.writableEnded) return; if (compressed) res.setHeader('Content-Encoding', 'gzip'); res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': payload.length }); res.end(payload); };
    const encoding = preferredEncoding(res.req);
    if (encoding && bytes.length >= (res.hasHeader('X-Pi-Inventory-Delta') ? 256 : 1024)) {
      const start = () => {
        if (res.destroyed || res.writableEnded) { compressionQueue.shift()?.(); return; }
        compressing++; const done = (error: Error | null, compressed: Buffer) => { compressing--; compressionQueue.shift()?.(); if (res.destroyed || res.writableEnded) return; if (error) { res.writeHead(503, { 'Retry-After': '2' }); res.end(); return; } res.setHeader('Content-Encoding', encoding); send(compressed, false); };
        if (encoding === 'br') brotliCompress(bytes, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } }, done); else gzip(bytes, done);
      };
      if (compressing < 2) start(); else if (compressionQueue.length < 8 && queuedCompressionBytes + bytes.length <= 32 * 1024 * 1024) { queuedCompressionBytes += bytes.length; compressionQueue.push(() => { queuedCompressionBytes -= bytes.length; start(); }); } else { res.writeHead(503, { 'Retry-After': '2' }); res.end(); }
    } else send(bytes, false);
  }
  const commandFrame = (entry?: Live) => entry?.largeCommands ? MAX_COMMAND_FRAME : MAX_FRAME;
  async function body(req: IncomingMessage, limit = MAX_FRAME) {
    if (req.headers['content-type'] !== 'application/json') throw new HttpError(415);
    let size = 0; const chunks: Buffer[] = [];
    for await (const chunk of req) { size += chunk.length; if (size > limit) throw new HttpError(413); chunks.push(chunk); }
    try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { throw new HttpError(400); }
  }
  // Recurring drops are only traceable if the reason survives the disconnect, so every caller
  // names its cause and the short session id plus connection lifetime land in the log.
  function disconnect(entry: Live, reason = 'socket closed') {
    for (const [id,p] of queuePreviews) if (p.session===entry.session) queuePreviews.delete(id);
    clearLocalProbe(entry);
    if (live.get(entry.session) !== entry) return;
    const seconds = Math.max(0, Math.round((Date.now() - entry.connectedAt) / 1000));
    console.warn(`Agent disconnected (${entry.session.split('/').at(-1)?.slice(0, 8)}, ${entry.machine}, ${seconds}s): ${reason}`);
    live.delete(entry.session);
    workspaceApprovals.invalidate(pending => pending.from.session === entry.session || pending.to.session === entry.session);
    const conversation = store.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(entry.session) as { machine: string; localId: string } | undefined;
    if (conversation && reason !== 'coordinator shutdown') peerGrants.disconnected(conversation);
    questions.delete(entry.session);
    todos.delete(entry.session);
    models.delete(entry.session);
    files.disconnect(entry.session);
    directories.disconnect(entry.session, entry.ws);
    providerRelay.disconnect(entry.ws); claudeRelay.disconnect(entry.ws);
    linked.disconnect(entry.session, entry.ws);
    linkedCache.delete(entry.session);
    migrationRelay.disconnect(entry.session);
    tree.disconnect(entry.session);
    usages.disconnect(entry.session);
    history.disconnect(entry.session); historyBodies.delete(entry.session);
    archiveBackfills.delete(entry.session);
    archiveHistory.disconnect(entry.session);
    messageBodies.disconnect(entry.session);
    toolDetails.disconnect(entry.session);
    toolSearch.disconnect(entry.session);
    archiveSearch.disconnect(entry.session, entry.ws);
    subagents.delete(entry.session);
    clearTimeout(waitingPush.get(entry.session) ?? undefined); waitingPush.delete(entry.session); runStarts.delete(entry.session);
    activity.get(entry.session)?.interrupt();
    content.disconnect(entry.session);
    store.db.prepare("UPDATE sessions SET status='offline',lastSeen=? WHERE id=?").run(entry.seen, entry.session);
    store.db.prepare("UPDATE launches SET status='uncertain' WHERE status='accepted' AND id IN (SELECT id FROM commands WHERE session=? AND status='accepted')").run(entry.session);
    store.db.prepare("UPDATE commands SET status='uncertain' WHERE session=? AND status='accepted'").run(entry.session);
    if (reason !== 'coordinator shutdown') switches.tick(entry.session);
  }
  // An uncertain receipt fences idle work only briefly; the coordinator keeps resolving it through
  // receipt requests, and an unresolved one never causes a resend.
  function outstandingCommand(session: string) {
    return !!store.db.prepare("SELECT 1 FROM commands WHERE session=? AND (status='accepted' OR status='uncertain' AND created>?) LIMIT 1").get(session, Date.now() - 5 * 60_000);
  }
  function receiptRequestAllowed(source: Live) {
    return (!source.receiptPending || Date.now() - source.receiptPending.at > 15_000) && Date.now() - (source.receiptAttemptAt ?? 0) >= 10_000 && source.ws.bufferedAmount <= MAX_FRAME * 2;
  }
  function sendReceiptRequest(source: Live, batch: { id: string; seq: number }[]) {
    if (!batch.length || !receiptRequestAllowed(source)) return;
    const id = randomUUID(); source.receiptAttemptAt = Date.now(); source.receiptPending = { id, at: source.receiptAttemptAt, commands: new Map(batch.map(item => [item.id, item.seq])) };
    source.ws.send(JSON.stringify({ v: 1, type: 'receipt_request', id, runtime: source.runtime, localId: source.session.split('/')[2], commands: batch }), error => { if (error && source.receiptPending?.id === id) source.receiptPending = undefined; });
  }
  /** The coordinator itself asks a connected agent's ledger about every uncertain command it holds. */
  function requestUncertainReceipts(source: Live) {
    if (!source.receiptLookup || live.get(source.session) !== source || source.ws.readyState !== WebSocket.OPEN || !receiptRequestAllowed(source)) return;
    sendReceiptRequest(source, store.db.prepare("SELECT id,seq FROM commands WHERE session=? AND runtime=? AND status='uncertain' ORDER BY created LIMIT 20").all(source.session, source.runtime) as { id: string; seq: number }[]);
  }
  function observeCompaction(entry: Live, summary: Summary) {
    if (!entry.compaction) return;
    if (summary.state === 'compacting') { entry.compaction.started = true; return; }
    // A completed compaction can resume a run without passing through idle.
    if (!entry.compaction.started && summary.state !== 'idle') return;
    const command = store.db.prepare('SELECT status FROM commands WHERE id=?').get(entry.compaction.command) as { status: string } | undefined;
    if (command?.status !== 'accepted') entry.compaction = undefined;
  }
  // The dashboard build: open tabs compare it across inventory polls and offer a reload after a deploy.
  let build: string | undefined;
  const webBuild = () => build ??= (() => { try { return hash(readFileSync(join(resolve(options.webDir ?? 'apps/web/dist'), 'index.html'), 'utf8')).slice(0, 16); } catch { return 'unknown'; } })();
  function canControl(row: Session, now: number) {
    const entry = live.get(row.id);
    return entry && entry.ws.readyState === WebSocket.OPEN && now - entry.seen < liveWindow && !machine(row.machine)?.revoked;
  }
  const operatorTurns = new OperatorTurns(store);
  const threadTurns = new ThreadTurns(store);
  /** Each answer names a question once and picks options that exist, or gives custom text where the question allows it. */
  function answersFit(pending: QuestionRequest, answers: { questionIndex: number; selected: number[]; custom?: string }[]) {
    const indexes = new Set<number>();
    for (const answer of answers) {
      const question = pending.questions[answer.questionIndex];
      if (!question || indexes.has(answer.questionIndex)
        || answer.selected.some(i => i >= question.options.length)
        || new Set(answer.selected).size !== answer.selected.length
        || (!question.multiSelect && (answer.selected.length > 1 || (!!answer.selected.length && !!answer.custom?.trim())))
        || (!answer.selected.length && !answer.custom?.trim())) return false;
      indexes.add(answer.questionIndex);
    }
    return true;
  }
  /** A plain question a thread's parent may answer: not a secret, form or native approval. */
  const parentAnswerable = (request: QuestionRequest | undefined) => request && !request.secret && !request.form && !request.native ? request : undefined;
  function notifyQuestion(session: string, machineId: string, request: QuestionRequest) {
    const row = store.db.prepare('SELECT localId,summary FROM sessions WHERE id=?').get(session) as { localId: string; summary: string } | undefined; if (!row) return;
    const summary = JSON.parse(row.summary) as Summary;
    push.notify({ key: `${machineId}/${row.localId}/question/${request.id}`, session, name: summary.name || summary.cwd.split('/').pop() || harnessLabel(nativeIdentity(row.localId)?.harness), question: request.questions[0].question, current: () => questions.get(session)?.id === request.id });
  }
  /**
   * A thread's plain question goes to its parent first, which answers it with thread_answer or forwards it to the operator.
   * Without a parent that can take it, the operator is notified as before. The question stays open in the dashboard either way.
   */
  function routeQuestion(entry: Live, request: QuestionRequest) {
    const session = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(entry.session) as unknown as Session | undefined;
    const parent = session && parentAnswerable(request) && threads.parent(session);
    const member = parent && threadDeps.member(parent);
    if (!session || !member?.online || !entry.peers) { notifyQuestion(entry.session, entry.machine, request); return; }
    const lines = request.questions.map((q, i) => [`${i + 1}. ${q.question}${q.multiSelect ? ' (several may be chosen)' : ''}`, ...q.options.map((o, j) => `   ${j}: ${o.label}${o.description ? ` (${o.description.replace(/\s+/g, ' ').slice(0, 300)})` : ''}`)].join('\n'));
    const text = `${(JSON.parse(session.summary) as Summary).name ?? 'Your thread'} is waiting for an answer to question ${request.id}:\n\n${lines.join('\n')}\n\nAnswer with thread_answer(to="${session.localId}", question="${request.id}", answers=[{questionIndex, selected: [option indexes], custom?}]) if you can decide it, or pass it to the operator with thread_answer(..., forward=true). The operator can also answer it in the dashboard.`;
    void Promise.resolve(threadPeer(threadDeps, { machine: session.machine, localId: session.localId, id: session.id, runtime: session.runtime }, { method: 'thread_message', id: scopedPeerId('thread-question', request.id), to: 'parent', mode: 'follow_up', text, requestedAt: Date.now() }))
      .then(result => { if (result.kind !== 'message' || !['accepted', 'invoked'].includes(result.status)) notifyQuestion(entry.session, entry.machine, request); }, () => notifyQuestion(entry.session, entry.machine, request));
  }
  /** Input from a thread's parent (its brief included) was invoked: the turn it starts is the parent's. */
  function parentInput(command: string, session?: string) {
    const row = store.db.prepare('SELECT c.id,c.kind,c.owner,c.created,c.status,s.id session,s.machine,s.localId FROM commands c JOIN sessions s ON s.id=c.session WHERE c.id=?').get(command) as { id: string; kind: string; owner: string; created: number; status: string; session: string; machine: string; localId: string } | undefined;
    if (!row || row.status !== 'invoked' || !['prompt', 'steer', 'follow_up'].includes(row.kind)) return;
    const parent = threads.parent(row);
    if (parent && row.owner === `peer/${parent.machine}/${parent.localId}`) threadTurns.started(session ?? row.session, row.id, row.created);
  }
  /** A turn the thread ran for its parent ended without its own report: the parent gets the thread's last reply. */
  function reportTurn(session: Session, started: number, command: string) {
    const record = threads.get(session);
    if (!record?.parentLocalId || record.reportAt !== null && record.reportAt >= started) return;
    // A message to the parent in the same turn (thread_message, remote_reply, remote_message) already told it.
    if (store.db.prepare(`SELECT 1 FROM commands c JOIN sessions s ON s.id=c.session WHERE c.owner=? AND s.machine=? AND s.localId=? AND c.created>=? AND c.status IN ('accepted','invoked','uncertain') LIMIT 1`)
      .get(`peer/${session.machine}/${session.localId}`, record.parentMachine, record.parentLocalId, started)) return;
    const reply = (content.view(session.id)?.rows ?? []).filter(entry => entry.at >= started && entry.row.kind === 'message' && entry.row.role === 'assistant' && entry.row.text.trim()).at(-1);
    if (!reply || reply.row.kind !== 'message') return;
    const text = `${(JSON.parse(session.summary) as Summary).name ?? 'The thread'} ended a turn you started without sending a report. Its last reply:\n\n${turnReport(reply.row.text)}`;
    void Promise.resolve(threadPeer(threadDeps, { machine: session.machine, localId: session.localId, id: session.id, runtime: session.runtime }, { method: 'thread_report', id: scopedPeerId('turn-report', command), text, requestedAt: Date.now() })).catch(() => {});
  }
  const threads = new Threads(store);
  const profiles = new AgentProfiles(store, threads, workspaces);
  function refreshProfiles() {
    for (const agent of live.values()) {
      if (!agent.profiles) continue;
      const target = store.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(agent.session) as unknown as Conversation | undefined;
      if (target) sendProfile(agent, target);
    }
  }
  const reportedProfiles = (entry?: Live) => entry?.repoProfiles?.status === 'ok' ? entry.repoProfiles.profiles : [];
  function sendProfile(entry: Live, row: Conversation) {
    if (!entry.profiles || entry.ws.readyState !== WebSocket.OPEN) return;
    entry.ws.send(JSON.stringify({ v: 1, type: 'agent_profile', context: profiles.resolve(row, undefined, reportedProfiles(entry))?.context ?? null }));
  }
  /**
   * The Dispatcher is the conversation tagged role=dispatcher. The first Claude conversation named Dispatcher on the local machine
   * gets the tag when none exists yet; after that a name alone confers nothing.
   */
  function dispatcherConversation() {
    const local = currentLocalMachine()?.machine; if (!local) return undefined;
    const tagged = systemTags.holder(local, 'role', 'dispatcher'); if (tagged) return tagged;
    const rows = store.db.prepare(`SELECT machine,localId,summary FROM sessions WHERE machine=? AND localId LIKE 'claude:%' AND summary LIKE '%"name":"Dispatcher"%' ORDER BY status='online' DESC,lastSeen DESC LIMIT 20`).all(local) as unknown as Session[];
    const found = rows.find(row => isDispatcher({ localId: row.localId, summary: JSON.parse(row.summary) as Summary }));
    if (!found) return undefined;
    const adopted = { machine: found.machine, localId: found.localId }; systemTags.set(adopted, 'role', 'dispatcher'); return adopted;
  }
  const isDispatcherSession = (row: Pick<Session, 'machine' | 'localId'>) => { const found = dispatcherConversation(); return found?.machine === row.machine && found.localId === row.localId; };
  /** Dashboard input to a session: the turn it starts carries the operator's authority for tools that ask for it. */
  function operatorInput(id: string, session: string, user: string, control: z.infer<typeof browserControl>['control']) {
    if (!OPERATOR_INPUT_KINDS.has(control.kind) || !('text' in control)) return;
    const hint = dispatcherResultHint(id);
    const marked = control.text.endsWith(hint);
    operatorTurns.accepted(id, session, user, Date.now(), marked ? control.text.slice(0, -hint.length) : control.text);
    const row = store.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(session) as { machine: string; localId: string } | undefined;
    if (row) workPulse.markReviewed(row.machine, row.localId);
    if (marked && row && isDispatcherSession(row)) store.db.prepare('INSERT OR IGNORE INTO dispatcher_requests(command,session,at) VALUES (?,?,?)').run(id, session, Date.now());
  }
  // A queued follow-up can be accepted while a different request is still running.
  // Bind the result to the original command, and release it only after the reporting turn.
  const readyResults = store.db.prepare('SELECT command,turn FROM dispatcher_requests WHERE session=? AND outcome IS NOT NULL');
  function deliverDispatcherResults(entry: Live, summary: Summary) {
    for (const { command, turn } of readyResults.all(entry.session) as unknown as { command: string; turn: string | null }[]) {
      if (summary.state !== 'idle' && !(turn && summary.activeTurnId && turn !== summary.activeTurnId)) continue;
      const result = store.db.prepare('DELETE FROM dispatcher_requests WHERE command=? RETURNING outcome,text,at').get(command) as { outcome: string; text: string | null; at: number };
      if (result.outcome === 'done' || Date.now() - result.at > OPEN_REQUEST_MS || !isDispatcherSession({ machine: entry.machine, localId: summary.localId })) continue;
      const text = result.outcome === 'visit' ? result.text ?? 'Open the Dispatcher for the full response.' : result.text!;
      holdNotification({ id: command, action: 'notify', session: entry.session, at: Date.now(), text });
      push.message({ key: `dispatcher/${command}`, session: entry.session, name: 'Dispatcher', message: text, current: () => dashboardRequests.some(item => item.id === command) });
    }
  }
  function submitControl(data: z.infer<typeof browserControl>, owner: string, fingerprint = hash(JSON.stringify(data)), peer?: PeerDelivery, offlinePeerTarget?: Session, switchDispatch = false, batch?: Command[]) {
    const previous = store.db.prepare('SELECT * FROM commands WHERE id=?').get(data.id) as unknown as CommandRow | undefined;
    if (previous) {
      if (batch) throw new HttpError(409);
      if (previous.owner !== owner || previous.requestHash !== fingerprint) throw new HttpError(409);
      return { id: previous.id, status: previous.status };
    }
    // Request IDs make delivery idempotent; the sender's clock plays no part. Commands get their expiry from the coordinator clock below.
    const now = Date.now();
    const row = (store.db.prepare('SELECT * FROM sessions WHERE id=?').get(data.session) as unknown as Session | undefined) ?? (offlinePeerTarget?.id === data.session ? offlinePeerTarget : undefined);
    if (!row) throw new HttpError(404);
    const commands = store.count('commands');
    if (commands >= COMMAND_LEDGER_LIMIT) throw new HttpError(429, 'The coordinator command ledger is full.');
    if (owner.startsWith(DEFERRED_RELOAD_OWNER_PREFIX) && commands >= COMMAND_LEDGER_LIMIT - 1_000) throw new HttpError(429, 'Deferred maintenance is waiting for command ledger space.');
    const recent = store.db.prepare('SELECT count(*) AS n FROM commands WHERE session=? AND created>?').get(row.id, now - 60_000) as { n: number };
    if (recent.n >= 600) throw new HttpError(429);
    const entry = live.get(row.id);
    const summary = JSON.parse(row.summary) as Summary;
    const slashName = data.control.kind === 'slash' ? data.control.text.slice(1).split(' ')[0] : undefined;
    const native = nativeIdentity(row.localId);
    // During a harness switch only new input would race the handoff queue; other controls stay available.
    if (!switchDispatch && ['prompt', 'steer', 'follow_up', 'redirect', 'slash'].includes(data.control.kind) && switches.blocks(data.session)) throw new HttpError(409, 'A harness switch is in progress for this conversation. Queue input through the switch or wait for it to finish.');
    let archiveLookup: Command['archiveLookup'];
    let handoffContext: string | undefined;
    if (data.control.kind === 'source_archive') {
      if (peer || serviceConversationPredicate()({ machine: row.machine, localId: data.control.source }) ||
          !switchDispatch && store.db.prepare('SELECT 1 FROM harness_switches s JOIN launch_handoffs h ON h.id=s.id WHERE h.machine=? AND h.source=? AND h.destination=?').get(row.machine,data.control.source,row.localId) ||
          !store.db.prepare('SELECT 1 FROM launch_handoffs WHERE machine=? AND destination=? AND source=?').get(row.machine, row.localId, data.control.source)) throw new HttpError(409);
      if (entry?.exactSourceArchive) {
        archiveLookup = {};
        if (nativeIdentity(data.control.source)?.harness === 'vibe' && !data.control.recent) {
          const link = store.db.prepare('SELECT sourceSession FROM launch_handoffs WHERE id=? AND machine=? AND destinationSession=? AND destination=? AND source=?').get(summary.launchId ?? '', row.machine, row.id, row.localId, data.control.source);
          if (typeof link?.sourceSession === 'string') handoffContext = recentContext(link.sourceSession);
        }
        if (entry.piSourceFile && !nativeIdentity(data.control.source)) {
          const link = store.db.prepare(`SELECT s.summary,h.piSessionFile FROM launch_handoffs h JOIN sessions s ON s.id=h.sourceSession AND s.machine=h.machine AND s.localId=h.source
            WHERE h.id=? AND h.machine=? AND h.destinationSession=? AND h.destination=? AND h.source=?`).get(summary.launchId ?? '', row.machine, row.id, row.localId, data.control.source);
          const origin: Summary | undefined = link && JSON.parse(String(link.summary));
          if (origin?.sessionFile && origin.sessionFile === link?.piSessionFile && origin.cwd === summary.cwd) archiveLookup.piSource = { sessionFile: origin.sessionFile, cwd: origin.cwd };
        }
      }
    }
    const unsupported = (data.control.kind === 'source_archive' && (!entry?.sourceArchive || !nativeIdentity(data.control.source) && !entry.piSourceFile)) || (data.control.kind === 'reload' && !supportsExtensionReload(row.localId, entry?.advancedControls) && !entry?.bridgeReload) || (data.control.kind === 'compact' && !supportsCompaction(row.localId, entry?.advancedControls, entry?.lifecycle))
      || (data.control.kind === 'redirect' && (!entry?.turnRedirect || !!peer))
      || (!!native && data.control.kind === 'follow_up' && !peer && !summary.nativeQueue)
      || (data.control.kind === 'steer' && (native ? !!peer || !supportsNativeSteer(native.harness) || !summary.nativeQueue || !data.control.expectedTurnId : !!data.control.expectedTurnId))
      || (data.control.kind === 'branch_session' && (!options.launchSessions || !entry?.branchSessions)) || (!!peer && !entry?.messageChannels) || (data.control.kind === 'resume_session' && !entry?.resumeSessions) || (data.control.kind === 'launch_session' && !entry?.launchSessions)
      || (!['prompt', 'steer', 'follow_up', 'abort'].includes(data.control.kind) && !entry?.advancedControls)
      || (data.control.kind === 'launch_session' && !!data.control.name && !entry?.namedLaunchSessions)
      || (['launch_session', 'resume_session'].includes(data.control.kind) && 'tmuxName' in data.control && !!data.control.tmuxName && !entry?.descriptiveTmux)
      || (data.control.kind === 'slash' && !entry?.slashCommands?.some(command => command.name === slashName))
      || (data.control.kind === 'new_session' && !entry?.lifecycle?.newSession)
      || (data.control.kind === 'clear_context' && (!entry?.lifecycle?.clearContext || !!peer))
      || ((data.control.kind === 'detach' || data.control.kind === 'end') && !entry?.lifecycle?.[data.control.kind])
      || (data.control.kind === 'restart' && !entry?.lifecycle?.restart)
      || (data.control.kind === 'clear_attention' && !entry?.attention)
      || (data.control.kind === 'cancel_tools' && !entry?.cancelTools)
      || (data.control.kind === 'background_tool' && !entry?.backgroundTools)
      || (data.control.kind === 'approval_mode' && (!!peer || !native || !summary.approvalModes?.choices.includes(data.control.mode)))
      || (data.control.kind === 'context_budget' && (summary.contextSettings?.kind !== 'resume' && summary.contextSettings?.kind !== 'pi' ||
        (summary.contextSettings.kind === 'resume' ? native?.harness !== 'codex' || !data.control.model.startsWith('codex/') : !!native || !data.control.model.startsWith('openai-codex/')) ||
        data.control.model !== summary.model || data.control.tokens !== null && ![summary.contextSettings.standard, summary.contextSettings.maximum].includes(data.control.tokens)))
      || (data.control.kind === 'model' && native?.harness === 'claude' && (!entry?.modelCatalog || data.control.provider !== 'claude' || !(summary.models?.includes(`claude/${data.control.modelId}`) || models.get(row.id)?.models.includes(`claude/${data.control.modelId}`))))
      || (data.control.kind === 'thinking' && !entry?.thinkingControls)
      || (['navigate', 'fork'].includes(data.control.kind) && !entry?.tree);
    // Agents that hold input through compaction take steering and follow-ups; a prompt still waits for idle.
    const compacting = (data.control.kind === 'prompt' || !entry?.compactionHold && ['steer', 'follow_up'].includes(data.control.kind)) && (!!entry?.compaction || summary.state === 'compacting');
    const archivePending = data.control.kind === 'source_archive' && store.db.prepare(`SELECT 1 FROM commands c JOIN sessions s ON s.id=c.session
      WHERE s.machine=? AND s.localId=? AND c.kind='source_archive' AND c.status IN ('accepted','uncertain') LIMIT 1`).get(row.machine, row.localId);
    const forced = (data.control.kind === 'end' || data.control.kind === 'reload') && !!data.control.force;
    const nativeLifecycle = !!native && ['end', 'reload'].includes(data.control.kind) && !forced;
    const lifecycleBusy = nativeLifecycle && (summary.state !== 'idle' || summary.pending || summary.terminalUi || questions.has(row.id) ||
      workspaceApprovals.list().some(pending => pending.from.session === row.id || pending.to.session === row.id) ||
      outstandingCommand(row.id));
    const busy = lifecycleBusy || compacting || (data.control.kind === 'source_archive' || data.control.kind === 'approval_mode' && !entry?.claudeBusyModes && entry?.agySkipRunning === undefined) && (summary.state !== 'idle' || summary.pending || questions.has(row.id));
    const missingPiSource = data.control.kind === 'source_archive' && !nativeIdentity(data.control.source) && !archiveLookup?.piSource;
    const staleRedirect = data.control.kind === 'redirect' && (data.control.expectedTurnId !== summary.activeTurnId || summary.state !== 'working' || questions.has(row.id));
    const status = !canControl(row, now) ? 'rejected_offline' : unsupported ? 'rejected_unsupported' : staleRedirect ? 'rejected_scope' : archivePending ? 'rejected_pending_archive' : busy ? 'rejected_busy' : missingPiSource ? 'rejected_archive_source' : 'accepted';
    const text = 'text' in data.control ? data.control.text : data.control.kind === 'thinking' ? data.control.level : data.control.kind === 'rename' ? data.control.name : data.control.kind === 'model' ? `${data.control.provider}/${data.control.modelId}` : '';
    const record = () => {
      store.db.prepare('INSERT INTO counters VALUES (?,1) ON CONFLICT(runtime) DO UPDATE SET seq=seq+1').run(row.runtime);
      const { seq } = store.db.prepare('SELECT seq FROM counters WHERE runtime=?').get(row.runtime) as { seq: number };
      const frame: Command = { v: 1, type: 'command', id: data.id, runtime: row.runtime, localId: row.localId, seq, issuedAt: now, expiresAt: now + COMMAND_TTL, control: data.control, ...(archiveLookup ? { archiveLookup } : {}), ...(peer ? { peer } : {}) };
      if (handoffContext && frame.control.kind === 'source_archive') frame.control = { ...frame.control, recent: handoffContext };
      const payload = JSON.stringify(frame);
      if (Buffer.byteLength(payload, 'utf8') > commandFrame(entry)) throw new HttpError(413);
      store.db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(data.id, row.id, row.runtime, seq, data.control.kind, hash(text), text.length, now, now + COMMAND_TTL, status, fingerprint, owner);
      if (peer && status === 'accepted') store.db.prepare('INSERT INTO peer_routes VALUES (?,?,?,?,?)').run(peer.id, peer.sender.session, peer.recipient.session, peer.threadId, peer.replyTo ?? null);
      if (batch) batch.push(frame);
      return payload;
    };
    if (batch) { // The batch caller owns the transaction and the one socket write.
      if (status !== 'accepted') throw new HttpError(409);
      record(); return { id: data.id, status };
    }
    const payload = store.transaction(record);
    if (status === 'accepted') {
      if (!peer && summary.state!=='idle' && content.meta(row.id)?.mode==='live' && ['prompt','steer','follow_up','redirect'].includes(data.control.kind)) {
        queuePreviews.set(data.id,{session:row.id,text,mode:data.control.kind,createdAt:now,seenPending:summary.pending});
        if(queuePreviews.size>128)queuePreviews.delete(queuePreviews.keys().next().value!);
      }
      if (data.control.kind === 'compact' || data.control.kind === 'slash' && data.control.text === '/compact' && entry!.slashCommands?.some(command => command.name === 'compact' && command.source === 'builtin')) entry!.compaction = { command: data.id, started: false };
      if (entry!.ws.bufferedAmount > commandFrame(entry) * 2) { entry!.ws.terminate(); disconnect(entry!, 'control backlog'); }
      else entry!.ws.send(payload, error => { if (error) { entry!.ws.terminate(); disconnect(entry!, 'control send failed'); } });
    }
    return { id: data.id, status: (store.db.prepare('SELECT status FROM commands WHERE id=?').get(data.id) as { status: string }).status };
  }
  const records = new ConversationRecords(store);
  /** The latest user and assistant messages of a conversation, oldest first, for the harness that takes it over. */
  function recentContext(session: string) {
    const rows = (content.view(session)?.rows ?? []).flatMap(entry => entry.row.kind === 'message' && (entry.row.role === 'user' || entry.row.role === 'assistant') && entry.row.text.trim() ? [{ role: entry.row.role, text: entry.row.text.trim() }] : []);
    const picked: string[] = []; let size = 0;
    for (const row of rows.slice(-16).reverse()) {
      const text = row.text.length > 2000 ? `${row.text.slice(0, 2000)} [cut]` : row.text;
      const line = `${row.role === 'user' ? 'User' : 'Assistant'}: ${text}`;
      if (size + line.length > 12000) break;
      picked.unshift(line); size += line.length;
    }
    return picked.length ? picked.join('\n\n') : undefined;
  }
  const switches = new HarnessSwitches(store, id => {
    const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(id) as unknown as Session | undefined;
    if (!row || serviceConversationPredicate()(row)) return;
    const entry = live.get(id); const summary = JSON.parse(row.summary) as Summary;
    const idleBlocker = questions.has(id) ? 'Waiting for a question to be resolved.'
      : summary.terminalUi ? 'Waiting for terminal input.'
      : summary.state !== 'idle' ? `Waiting for idle (currently ${summary.state}).`
      : summary.pending ? 'Waiting for pending work.'
      : summary.activeTurnId ? 'Waiting for the active turn.'
      : entry?.compaction ? 'Waiting for compaction.'
      : workspaceApprovals.list().some(p => p.from.session === id || p.to.session === id) ? 'Waiting for workspace approval.'
      : outstandingCommand(id) ? 'Waiting for an outstanding command receipt.'
      : store.db.prepare('SELECT 1 FROM native_approval_attempts WHERE session=?').get(id) ? 'Waiting for native approval confirmation.' : undefined;
    const catalog = (requested: string) => {
      const list = models.get(id)?.models;
      if (list) return list;
      if (summary.models?.includes(requested)) return summary.models;
      if (entry?.modelCatalog && (!summary.models?.length || summary.models.length >= 80) && entry.ws.readyState === WebSocket.OPEN) {
        if (!entry.modelRequestedAt) {
          entry.modelRequestedAt = Date.now();
          entry.ws.send(JSON.stringify({ v: 1, type: 'models_request' }));
        }
        if (Date.now() - entry.modelRequestedAt < 10_000) return undefined;
      }
      return summary.models ?? [];
    };
    return { online: !!canControl(row, Date.now()), connected: !!entry, catalog, idleBlocker, end: !!entry?.advancedControls && !!entry.lifecycle?.end,
      archive: !!entry?.advancedControls && entry.sourceArchive, localId: row.localId, cwd: summary.cwd, launchId: summary.launchId, workspace: workspaces.get(row) };
  }, (id, session, control) => submitControl({ id, session, requestedAt: Date.now(), control }, administrator.id, undefined, undefined, undefined, true), recentContext, (source, destination) => threads.replace(source, destination, true));
  const reloads = new ReloadQueue(store, id => {
    let row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(id) as unknown as Session | undefined;
    // A bridge that reconnects (after a coordinator restart, say) gets a new runtime; a waiting job follows its conversation.
    if (row && !live.has(id)) row = (store.db.prepare('SELECT * FROM sessions WHERE machine=? AND localId=? ORDER BY lastSeen DESC').all(row.machine, row.localId) as unknown as Session[]).find(other => live.has(other.id)) ?? row;
    if (row) id = row.id;
    if (!row || machine(row.machine)?.revoked !== 0) return;
    const entry = live.get(id); const summary = JSON.parse(row.summary) as Summary;
    return { id, machine: row.machine, runtime: row.runtime, localId: row.localId, seen: entry?.seen ?? 0, connected: !!canControl(row, Date.now()), supported: !!entry?.bridgeReload || supportsExtensionReload(row.localId, entry?.advancedControls), restart: entry?.lifecycle?.restart === true, ready: summary.state === 'idle' && !summary.pending && !summary.terminalUi && !questions.has(id) && !(entry?.bridgeReload && entry.background?.jobs) && (!entry?.bridgeReload || !workspaceApprovals.list().some(p => p.from.session === id || p.to.session === id) && !outstandingCommand(id)) };
  }, (session, id, owner, kind) => submitControl({ id, session, requestedAt: Date.now(), control: { kind } }, owner));
  /** Relaunch a suspended conversation. The dashboard resume endpoint keeps its own idempotent
   * request handling; this path exists so a scheduled wake-up can relaunch without an HTTP caller. */
  function resumeConversation(machineId: string, localId: string): WakeDispatch {
    const row = store.db.prepare('SELECT * FROM sessions WHERE machine=? AND localId=? ORDER BY lastSeen DESC LIMIT 1').get(machineId, localId) as unknown as Session | undefined;
    if (!row) return { status: 'rejected_missing', reason: 'The conversation is no longer known to the coordinator.' };
    const config = currentLocalMachine();
    const unavailable = resumeUnavailable(row, config);
    if (unavailable) return { status: 'rejected_offline', reason: unavailable };
    const local = localResume(row, config);
    const broker = local ? undefined : resumeBroker(row);
    const summary = JSON.parse(row.summary) as Summary;
    const legacy = resumeTmuxSession(row.machine, row.localId);
    const saved = store.db.prepare('SELECT name FROM resume_tmux_names WHERE machine=? AND localId=?').get(machineId, localId) as { name: string } | undefined;
    const descriptive = !broker || broker.descriptiveTmux;
    if (saved && saved.name !== legacy && !descriptive) return { status: 'rejected_unsupported', reason: 'Update or reload the Pi launcher extension on this host before resuming this conversation.' };
    if (saved?.name === legacy && descriptive && store.db.prepare("SELECT 1 FROM launches WHERE tmuxSession=? AND status IN ('accepted','launching','uncertain') LIMIT 1").get(legacy)) return { status: 'rejected_existing', reason: 'A launch for this conversation is already in flight.' };
    const now = Date.now();
    const counts = launchCounts(now);
    if (counts.total >= 10_000 || counts.limited) return { status: 'rejected_limited', reason: 'Launch limit reached. Allow five seconds between launches and at most 25 in three minutes.' };
    const tmuxSession = saved && (saved.name !== legacy || !descriptive) ? saved.name : descriptive ? namedResumeTmuxSession(machineId, localId, summary.cwd, summary.name) : legacy;
    const id = randomUUID();
    store.db.prepare('INSERT INTO resume_tmux_names VALUES (?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET name=excluded.name').run(machineId, localId, tmuxSession);
    store.db.prepare('INSERT INTO launches VALUES (?,?,?,?,?)').run(id, hash(JSON.stringify({ wake: machineId, localId, tmuxSession })), tmuxSession, now, 'launching');
    if (broker) {
      try {
        const result = submitControl({ id, session: broker.session, requestedAt: now, control: { kind: 'resume_session', cwd: summary.cwd, targetId: localId, ...(summary.sessionFile && broker.sessionFile ? { sessionFile: summary.sessionFile } : {}), ...(descriptive ? { tmuxName: tmuxSession } : {}) } }, administrator.id);
        store.db.prepare('UPDATE launches SET status=? WHERE id=?').run(result.status, id);
        return { status: result.status };
      } catch { store.db.prepare("UPDATE launches SET status='uncertain' WHERE id=?").run(id); return { status: 'uncertain', reason: 'Resume dispatch was not confirmed; check the machine.' }; }
    }
    const job = (async () => {
      try {
        const title = summary.name && !/^(?:claude|codex|agy|gemini|vibe): [^/]*$/.test(summary.name) ? summary.name : undefined;
        const directory = await launchPi(summary.cwd, tmuxSession, { ...options, launchId: id, localId, ...(title ? { sessionName: title } : {}), ...(descriptive ? { legacyResumeName: legacy } : {}) });
        store.transaction(() => {
          store.db.prepare("UPDATE launches SET status='launched' WHERE id=?").run(id);
          store.db.prepare('INSERT INTO launch_paths VALUES (?,?) ON CONFLICT(path) DO UPDATE SET updated=excluded.updated').run(directory, Date.now());
          store.db.exec('DELETE FROM launch_paths WHERE path NOT IN (SELECT path FROM launch_paths ORDER BY updated DESC,path LIMIT 10)');
        });
      } catch (error) {
        store.db.prepare('UPDATE launches SET status=? WHERE id=?').run(error instanceof LaunchDirectoryError ? 'rejected_directory' : error instanceof LaunchExecutableError ? 'rejected_launcher' : error instanceof LaunchSessionExistsError ? 'rejected_existing' : 'uncertain', id);
      }
    })();
    launching.add(job); void job.finally(() => launching.delete(job));
    return { status: 'launching' };
  }
  const wakeups = new Wakeups(store, {
    conversation: (machineId, localId) => {
      const rows = store.db.prepare('SELECT * FROM sessions WHERE machine=? AND localId=? ORDER BY lastSeen DESC LIMIT 4').all(machineId, localId) as unknown as Session[];
      for (const row of rows) {
        const entry = live.get(row.id); if (!entry || !canControl(row, Date.now())) continue;
        const summary = JSON.parse(row.summary) as Summary;
        return { session: row.id, runtime: row.runtime, machine: machineId, localId, connected: true, ready: summary.state === 'idle' && !summary.pending && !summary.terminalUi && !questions.has(row.id), endSupported: entry.lifecycle?.end === true, seen: entry.seen, name: summary.name ?? '' };
      }
      return undefined;
    },
    end: (session, id, owner) => {
      try { return { status: submitControl({ id, session, requestedAt: Date.now(), control: { kind: 'end' } }, owner).status }; }
      catch (error) { return { status: error instanceof HttpError ? `rejected_${error.status}` : 'rejected_invalid' }; }
    },
    prompt: (session, id, owner, text) => {
      try { return { status: submitControl({ id, session, requestedAt: Date.now(), control: { kind: 'prompt', text } }, owner).status }; }
      catch (error) { return { status: error instanceof HttpError ? `rejected_${error.status}` : 'rejected_invalid' }; }
    },
    resume: (machineId, localId) => resumeConversation(machineId, localId),
  }, administrator.id);
  const channels = new Channels(store, workspaces, {
    conversation: (machineId, localId) => {
      const rows = store.db.prepare('SELECT * FROM sessions WHERE machine=? AND localId=? ORDER BY lastSeen DESC LIMIT 4').all(machineId, localId) as unknown as Session[];
      for (const row of rows) {
        const entry = live.get(row.id); if (!entry || !canControl(row, Date.now())) continue;
        const summary = JSON.parse(row.summary) as Summary;
        const blocked = !!summary.terminalUi || questions.has(row.id) || !!entry.compaction;
        return { session: row.id, ready: summary.state === 'idle' && !summary.pending && !blocked, working: summary.state === 'working' && !blocked };
      }
      return undefined;
    },
    send: (session, mode, text) => {
      const attempt = (control: z.infer<typeof browserControl>['control']) => {
        const id = randomUUID();
        try { return { id, status: submitControl({ id, session, requestedAt: Date.now(), control }, administrator.id).status }; }
        catch (error) { return { id, status: error instanceof HttpError ? `rejected_${error.status}` : 'rejected_invalid' }; }
      };
      if (mode === 'prompt') return attempt({ kind: 'prompt', text });
      const row = store.db.prepare('SELECT localId,summary FROM sessions WHERE id=?').get(session) as { localId: string; summary: string } | undefined;
      const turn = row && nativeIdentity(row.localId) ? (JSON.parse(row.summary) as Summary).activeTurnId : undefined;
      const steered = attempt({ kind: 'steer', text, ...(turn ? { expectedTurnId: turn } : {}) });
      // Harnesses without steering queue the notification behind the current turn.
      return steered.status === 'rejected_unsupported' ? attempt({ kind: 'follow_up', text }) : steered;
    },
    resume: (machineId, localId) => resumeConversation(machineId, localId),
    dispatcher: dispatcherConversation,
    escalate: event => push.announce({ key: `channel/${event.id}/${event.revision}`, title: `Unclaimed: ${event.title}`, body: `Critical event on ${event.channel}; no session has taken it.` }),
    requestAccess: (self, channel, role, grant) => {
      const row = representative(self); if (!row) return false;
      const text = `Subscribe to role ${role} on channel ${channel.name}`;
      if (workspaceApprovals.list().some(pending => pending.kind === 'channel' && pending.from.session === row.id && pending.text === text)) return true;
      return workspaceApprovals.request(randomUUID(), `peer/${row.machine}/${row.localId}`, hash(JSON.stringify(['channel', channel.id, role])), {
        from: { name: ((JSON.parse(row.summary) as Summary).name ?? 'Unnamed session').slice(0, 120), session: row.id, workspaceId: workspaces.get(row) },
        to: { name: `Channel ${channel.name}`, session: '', workspaceId: channel.workspaceId }, text, mode: 'follow_up', kind: 'channel',
        dispatch: scope => { grant(scope); return { kind: 'error', error: 'approval_pending' } as const; },
      });
    },
  });
  let channelHealthAt = 0, wakeupFailuresSince = Date.now();
  function channelHealth(now: number) {
    if (now - channelHealthAt < 10_000) return; channelHealthAt = now;
    const failed = store.db.prepare("SELECT id,machine,localId,note,reason,updated FROM wakeups WHERE status='failed' AND updated>? ORDER BY updated LIMIT 20").all(wakeupFailuresSince) as { id: string; machine: string; localId: string; note: string; reason: string | null; updated: number }[];
    for (const row of failed) {
      wakeupFailuresSince = Math.max(wakeupFailuresSince, row.updated);
      channels.internal({ key: `wakeup/${row.id}`, status: 'info', severity: 'warning', title: 'A scheduled wake-up failed', summary: `${row.reason ?? 'No reason recorded.'} Conversation ${row.localId} on machine ${machine(row.machine)?.label ?? row.machine}.`, payload: { machine: row.machine, localId: row.localId, note: row.note.slice(0, 500) } });
    }
  }
  const peerRates = new Map<string, { since: number; count: number }>();
  // A reload or coordinator restart keeps "for this session" grants; the conversation ending does not.
  const peerGrants = new PeerGrants(store, conversation => liveConversation(conversation), sweepWindow);
  const granted = (source: Session, target: string, kind: PeerAccessKind) => peerGrants.has(source, target, kind);
  function grantPeer(source: Session, sourceWorkspace: string, target: string, kind: PeerAccessKind, scope: ApprovalScope) {
    if (scope === 'always') workspaces.grantAccess(sourceWorkspace, target, kind);
    else peerGrants.grant(source, target, kind, scope);
  }
  /** Conversation search behind the dashboard search box and the search_sessions agent tool. */
  async function searchConversations(data: { query: string; machine?: string; workspaceId?: string }, signal: AbortSignal, include: (row: Session) => boolean = () => true, limit = 50) {
          const isService = serviceConversationPredicate(); const membership = workspaces.snapshot();
          const stored = store.db.prepare('SELECT * FROM sessions ORDER BY lastSeen DESC').all() as unknown as Session[];
          const sessions = stored
            .filter(row => !isService(row) && include(row) && (!data.machine || row.machine === data.machine) && (!data.workspaceId || membership(row) === data.workspaceId))
            .map(row => ({ ...row, summary: JSON.parse(row.summary) as Summary, controllable: !!canControl(row, Date.now()), activity: activity.get(row.id)?.rows ?? [] }));
          const labels = new Map((store.db.prepare('SELECT id,label FROM machines').all() as { id: string; label: string }[]).map(row => [row.id, row.label]));
          const cachedRows = new Map<string, ReturnType<typeof content.searchRows>>();
          const searchRows = (id: string) => { let rows = cachedRows.get(id); if (!rows) { rows = content.searchRows(id); cachedRows.set(id, rows); } return rows; };
          const base = searchSessions(data.query, sessions, searchRows, labels, limit);
          const terms = data.query.toLowerCase().split(/\s+/).filter(Boolean);
          const representatives = searchRepresentatives(sessions);
          const missingOfflineTools = (id: string) => {
            const rows = searchRows(id); const counts = new Map<string, number>();
            for (const entry of rows) if (entry.group && entry.row.kind === 'tool' && !entry.row.groupId) counts.set(entry.group, (counts.get(entry.group) ?? 0) + 1);
            return rows.some(entry => entry.row.kind === 'tool' && !!entry.row.groupId && (entry.row.groupCount ?? 0) > (counts.get(entry.row.groupId) ?? 0));
          };
          const coverage = { offline: 0, unavailable: 0, incomplete: 0, omitted: 0, historyUnavailable: 0 };
          archiveIndex.flush(); const indexed = archiveIndex.search(data.query, representatives, labels);
          const candidates = representatives.flatMap(session => {
            const entry = live.get(session.id);
            if (!session.controllable) { if (missingOfflineTools(session.id)) coverage.offline++; else if (entry?.toolDetails && content.searchToolEntries(session.id).length) coverage.unavailable++; return []; }
            if (!entry?.toolDetails) return []; const rows = content.searchToolEntries(session.id); if (!rows.length) return [];
            const metadata = [session.summary.name, session.summary.cwd, session.summary.branch, session.summary.model, labels.get(session.machine)].filter(Boolean).join(' · ').toLowerCase();
            const required = terms.filter(term => !metadata.includes(term));
            // A metadata-only match is already ranked at its latest shared activity.
            const known = base.matches.find(match => match.session === session.id);
            return !required.length && known?.source === 'session' ? [] : [{ session, entry, rows, required }];
          });
          // ccrider holds this host's full Claude, Codex, Antigravity and Pi logs, so only other sessions need agents to search their history.
          const ccriderHost = ccrider && (!data.machine || data.machine === currentLocalMachine()?.machine) ? currentLocalMachine()?.machine : undefined;
          const archiveCandidates = representatives.flatMap(session => {
            if (archiveIndex.isComplete(session.machine, session.localId)) return [];
            if (ccriderHost && session.machine === ccriderHost && !['gemini', 'vibe'].includes(nativeIdentity(session.localId)?.harness ?? 'pi')) return [];
            const entry = live.get(session.id);
            if (!session.controllable || !entry?.history || content.meta(session.id)?.mode !== 'live') { coverage.historyUnavailable++; return []; }
            const metadata = [session.summary.name, session.summary.cwd, session.summary.branch, session.summary.model, labels.get(session.machine)].filter(Boolean).join(' · ').toLowerCase();
            return [{ session, entry, required: terms.filter(term => !metadata.includes(term)) }];
          });
          coverage.omitted = Math.max(0, Math.max(candidates.length, archiveCandidates.length) - 64);
          // ccrider indexes this host's harness logs; its sessions map to conversations of the local machine.
          const hostMachine = currentLocalMachine()?.machine;
          const hostSearch = ccrider && (!data.machine || data.machine === hostMachine) ? ccrider.search(data.query, signal).catch(() => undefined) : undefined;
            const [extra, archived, hostHits] = await Promise.all([
              Promise.all(candidates.slice(0, 64).map(async ({ session, entry, rows, required }) => {
                const result = await toolSearch.request(session.id, entry.ws, rows.map(row => row.row.id), required, terms, signal);
                if (!result) coverage.unavailable++; else if (result.partial) coverage.incomplete++;
                const match = result?.match; const at = match ? rows.find(row => row.row.id === match.rowId)?.at : undefined;
                return match && at !== undefined ? { session: session.id, at: Math.min(at, Date.now()), source: 'tool' as const, excerpt: match.excerpt } : undefined;
              })),
              Promise.all(archiveCandidates.slice(0, 64).map(async ({ session, entry, required }) => {
                const match = await archiveSearch.request(session.id, entry.ws, required, terms, signal);
                if (match === undefined) { coverage.historyUnavailable++; return undefined; }
                return match ? { session: session.id, ...match, at: Math.min(match.at, Date.now()) } : undefined;
              })),
              hostSearch,
            ]);
            if (signal.aborted) return undefined;
            type Candidate = SearchCandidate & { session?: string; external?: ExternalSearchMatch };
            const found: Candidate[] = [...base.matches, ...indexed, ...extra, ...archived].flatMap(match => match ? [{ ...match, key: match.session, title: match.source === 'title' }] : []);
            const shown = new Map(representatives.filter(session => session.machine === hostMachine).map(session => [session.localId, session.id]));
            const hidden = new Set(stored.filter(row => row.machine === hostMachine).map(row => row.localId));
            for (const hit of hostHits ?? []) {
              const localId = hostMachine ? ccriderLocalId(hit.provider, hit.sessionId) : undefined; const session = localId && shown.get(localId);
              const common = { at: hit.at, source: hit.source, excerpt: hit.excerpt, title: hit.source === 'title', relevance: hit.relevance };
              if (session) found.push({ ...common, key: session, session });
              // Conversations excluded by filters stay excluded; unknown sessions belong to no workspace.
              else if (!(localId && hidden.has(localId)) && !data.workspaceId) found.push({ ...common, key: `ccrider:${hit.provider}:${hit.sessionId}`, external: { provider: hit.provider, id: hit.sessionId, cwd: hit.cwd, title: hit.title, at: hit.at, source: hit.source, excerpt: hit.excerpt } });
            }
            const ranked = rankCandidates(found);
            const matches = ranked.flatMap(({ session, at, source, excerpt }) => session ? [{ session, at, source, excerpt }] : []);
            const external = ranked.flatMap(({ external, at, source, excerpt }) => external ? [{ ...external, at, source: source === 'title' ? 'title' as const : 'message' as const, excerpt }] : []);
            const partial = Object.values(coverage).some(count => count > 0);
            return { matches: matches.slice(0, limit), ...(external.length ? { external: external.slice(0, limit) } : {}), hasMore: base.hasMore || matches.length > limit || external.length > limit, ...(partial ? { partial: true, coverage } : {}) };
  }

  /** The conversation a session key names: from its row, else parsed from the key, which outlives pruned rows. */
  function conversationOfKey(key: string): { machine: string; localId: string } | undefined {
    const row = store.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(key) as { machine: string; localId: string } | undefined;
    if (row) return { machine: row.machine, localId: row.localId };
    const match = /^([^/]+)\/([^/]+)\/(.+)$/s.exec(key);
    return match && z.string().uuid().safeParse(match[1]).success && z.string().uuid().safeParse(match[2]).success && match[3].length <= 128 && !/[\x00-\x1f\x7f]/.test(match[3]) ? { machine: match[1], localId: match[3] } : undefined;
  }
  /**
   * The conversation a peer address names. machine + localId is the address. session may be a session key from any
   * earlier runtime, or the machine id some agents pass there; runtime is ignored. A bare localId picks its conversation,
   * a running one first.
   */
  function addressedConversation(address: { machine?: string; session?: string; localId: string }): { machine: string; localId: string } | undefined {
    if (address.machine) return { machine: address.machine, localId: address.localId };
    if (address.session) {
      if (z.string().uuid().safeParse(address.session).success) return { machine: address.session, localId: address.localId };
      const named = conversationOfKey(address.session);
      return named && { machine: named.machine, localId: address.localId };
    }
    const row = store.db.prepare("SELECT machine FROM sessions WHERE localId=? ORDER BY status='online' DESC,lastSeen DESC LIMIT 1").get(address.localId) as { machine: string } | undefined;
    return row && { machine: row.machine, localId: address.localId };
  }
  /** A conversation's current session: its connected runtime, else its newest row. Every reload or reconnect starts a new runtime. */
  function currentSession(conversation: { machine: string; localId: string }): Session | undefined {
    const rows = store.db.prepare("SELECT * FROM sessions WHERE machine=? AND localId=? ORDER BY status='online' DESC,lastSeen DESC").all(conversation.machine, conversation.localId) as unknown as Session[];
    const now = Date.now();
    return rows.filter(row => canControl(row, now)).sort((a, b) => (live.get(b.id)?.seen ?? 0) - (live.get(a.id)?.seen ?? 0))[0] ?? rows[0];
  }
  function archivePeerSession(source: Session, operation: Extract<PeerOperation, { method: 'archive_session' }>): PeerResult {
    const { localId, machine: machineId, archived, onBehalfOfOperator } = operation;
    if (machineId && !localId) return { kind: 'error', error: 'invalid' };
    // Only the Dispatcher carrying an actual dashboard administrator's current turn can archive outside its family.
    if (onBehalfOfOperator && (!isDispatcherSession(source) || operatorTurns.current(source.id, JSON.parse(source.summary) as Summary)?.user !== administrator.id)) return { kind: 'error', error: 'denied' };
    const candidates = localId ? [source, ...threads.children(source)].filter(row => row.localId === localId && (!machineId || row.machine === machineId)) : [source];
    if (candidates.length > 1 || onBehalfOfOperator && !candidates.length && !machineId) return { kind: 'error', error: 'invalid' };
    const target = onBehalfOfOperator && localId && machineId ? { localId, machine: machineId } : candidates[0];
    const row = target && currentSession(target); const host = row && machine(row.machine);
    if (!row || !host || host.revoked || serviceConversationPredicate()(row)) return { kind: 'error', error: 'not_found' };
    threads.archive(row, archived);
    return { kind: 'session_archive', machine: row.machine, localId: row.localId, archived };
  }
  /** Switching is scoped to descendants, shared workspaces and shared projects, independent of message crosstalk. */
  async function switchPeerSession(source: Session, operation: Extract<PeerOperation, { method: 'session_switch' }>): Promise<PeerResult> {
    const { harness, model } = operation;
    if (!harness && !model || model && !modelControl(model)) return { kind: 'error', error: 'invalid' };
    const found = threadDeps.lookup(operation.localId, operation.machine); if (typeof found === 'string') return { kind: 'error', error: found };
    if (found.machine === source.machine && found.localId === source.localId) return { kind: 'error', error: 'invalid' };
    const target = currentSession(found); const host = target && machine(target.machine);
    if (!target || !host || host.revoked || serviceConversationPredicate()(target)) return { kind: 'error', error: 'not_found' };
    const child = threads.lineage(target).some(row => row.machine === source.machine && row.localId === source.localId);
    if (!child && (!host.peers || workspaces.get(source) !== workspaces.get(target) && !store.db.prepare(`SELECT 1 FROM project_assignments a
      JOIN project_assignments b ON a.projectId=b.projectId WHERE a.machine=? AND a.localId=? AND b.machine=? AND b.localId=?`).get(source.machine, source.localId, target.machine, target.localId))) return { kind: 'error', error: 'denied' };
    const current = nativeIdentity(target.localId)?.harness ?? 'pi';
    const changing = harness && harness !== current;
    if (operation.hold && !changing) return { kind: 'error', error: 'invalid' };
    if (!canControl(target, Date.now())) return { kind: 'error', error: 'unavailable' };
    let resolved = model;
    if (model) {
      const known = liveModelList(target.machine, harness ?? current);
      if (known) {
        resolved = resolveStartupModel(model, known);
        if (!known.includes(resolved)) return { kind: 'error', error: 'invalid', models: closestModels(known, model) };
      }
    }
    const result = (status: Extract<PeerResult, { kind: 'session_switch' }>['status'], id?: string): PeerResult => ({ kind: 'session_switch', machine: target.machine, localId: target.localId, status, ...(id ? { id } : {}) });
    if (switches.blocks(target.id)) return result('rejected_busy');
    if (changing) {
      const id = randomUUID();
      try {
        const launched = await launchSession({ id, machine: target.machine, cwd: (JSON.parse(target.summary) as Summary).cwd, handoffFrom: target.id, seamless: true, ...(harness === 'pi' ? {} : { harness }), ...(operation.hold ? { hold: true as const } : {}), model: resolved });
        return ['accepted', 'launched', 'launching'].includes(launched.body.status) ? result('switching', id) : result('unsupported');
      } catch (error) {
        if (error instanceof SwitchError || error instanceof HttpError && error.status === 409) return result('unsupported');
        return { kind: 'error', error: error instanceof HttpError && error.status === 429 ? 'limited' : 'unavailable' };
      }
    }
    if (!resolved) return result('unsupported');
    const summary = JSON.parse(target.summary) as Summary;
    if (!live.get(target.id)?.modelWhileBusy && (summary.state !== 'idle' || summary.pending)) return result('rejected_busy');
    const control = modelControl(resolved);
    if (!control) return { kind: 'error', error: 'invalid' };
    const id = randomUUID();
    const { status } = submitControl({ id, session: target.id, requestedAt: Date.now(), control }, `peer/${source.machine}/${source.localId}`);
    return result(status === 'accepted' ? 'model_requested' : 'unsupported', id);
  }
  function peer(entry: Live, operation: PeerOperation, thread?: ThreadRelation): PeerResult | Promise<PeerResult> {
    if (!entry.peers || !machine(entry.machine)?.peers || live.get(entry.session) !== entry) return { kind: 'error', error: 'denied' };
    const source = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(entry.session) as unknown as Session;
    if (!canControl(source, Date.now())) return { kind: 'error', error: 'unavailable' };
    const budget = peerRates.get(entry.machine);
    if (!budget || Date.now() - budget.since >= 60_000) peerRates.set(entry.machine, { since: Date.now(), count: 1 });
    else if (++budget.count > 60) return { kind: 'error', error: 'limited' };
    if (operation.method === 'file_changed') {
      const cwd = (JSON.parse(source.summary) as Summary).cwd.replace(/\/+$/, '');
      fileChanged(source.machine, source.localId, operation.paths.map(path => path.startsWith('/') || /^[A-Za-z]:\//.test(path) ? path : `${cwd}/${path.replace(/^\.\//, '')}`));
      return { kind: 'message', id: operation.id, status: 'invoked' };
    }
    if (operation.method === 'dispatcher_result') {
      if (!isDispatcherSession(source)) return { kind: 'error', error: 'denied' };
      const { request, outcome, text } = operation;
      if ((outcome === 'answer' && !text) || (outcome === 'done' && text)) return { kind: 'error', error: 'invalid' };
      const summary = JSON.parse(source.summary) as Summary;
      if (summary.state !== 'working') return { kind: 'error', error: 'unavailable' };
      const recorded = store.db.prepare(`UPDATE dispatcher_requests SET outcome=?,text=?,turn=?
        WHERE command=? AND session=? AND at>=? AND outcome IS NULL
        AND EXISTS (SELECT 1 FROM commands WHERE id=dispatcher_requests.command AND status='invoked')`)
        .run(outcome, text ?? null, summary.activeTurnId ?? null, request, entry.session, Date.now() - OPEN_REQUEST_MS);
      return recorded.changes ? { kind: 'dispatcher_result', request } : { kind: 'error', error: 'not_found' };
    }
    if (operation.method === 'archive_session') return archivePeerSession(source, operation);
    if (operation.method === 'session_switch') return switchPeerSession(source, operation);
    const owner = `peer/${entry.machine}/${source.localId}`;
    const sourceWorkspace = workspaces.get(source);
    const access = workspaces.peerAccess(sourceWorkspace);
    // Members of one thread family (one tree under the same root) always see and message each other, whatever their workspaces.
    const familyRoot = threads.root(source);
    const kin = (row: Session) => { const root = threads.root(row); return root.machine === familyRoot.machine && root.localId === familyRoot.localId; };
    const visibleTo = (membership: (row: Session) => string) => (row: Session) => access(membership(row)).message || access(membership(row)).history || kin(row);
    if (isThreadOperation(operation)) return entry.threads ? threadPeer(threadDeps, source, operation) : { kind: 'error', error: 'denied' };
    if (operation.method === 'history' || operation.method === 'file') return peerRead(entry, source, operation);
    if ((operation.method === 'send' || operation.method === 'reply') && operation.mode === 'steer' && (store.db.prepare('SELECT followUpOnly FROM peer_restrictions WHERE machine=?').get(entry.machine) as { followUpOnly: number } | undefined)?.followUpOnly) return { kind: 'error', error: 'denied' };
    if (operation.method === 'sessions') {
      const isLink = !!(store.db.prepare('SELECT enabled FROM linked_bridges WHERE machine=?').get(entry.machine) as { enabled: number } | undefined)?.enabled;
      const isService = isLink ? serviceConversationPredicate() : () => false;
      const membership = workspaces.snapshot();
      const visible = visibleTo(membership);
      const candidates = (store.db.prepare("SELECT * FROM sessions WHERE status='online' ORDER BY id").all() as unknown as Session[]).filter(row => row.id !== entry.session && !!machine(row.machine)?.peers && !machine(row.machine)?.revoked && canControl(row, Date.now()) && !isService(row));
      const rows = candidates.filter(visible); const hiddenByWorkspace = candidates.length - rows.length;
      const entries: Extract<PeerResult, { kind: 'sessions' }>['entries'] = []; let bytes = 0;
      for (const row of rows.slice(operation.offset, operation.offset + 40)) {
        const summary = JSON.parse(row.summary) as Summary;
        const value = { session: row.id, machine: row.machine, machineName: machine(row.machine)!.label, name: summary.name ?? 'Unnamed session', localId: row.localId, runtime: row.runtime, state: summary.state === 'compacting' ? 'working' as const : summary.state, pending: summary.pending };
        bytes += Buffer.byteLength(JSON.stringify(value)); if (bytes > 24_000) break; entries.push(value);
      }
      const offset = operation.offset + entries.length;
      return { kind: 'sessions', entries, ...(offset < rows.length ? { nextOffset: offset } : {}), ...(entry.peerPages && hiddenByWorkspace ? { hiddenByWorkspace } : {}) };
    }
    if (operation.method === 'search') {
      const membership = workspaces.snapshot(); const visible = visibleTo(membership);
      return searchConversations({ query: operation.query }, AbortSignal.timeout(20_000), row => !machine(row.machine)?.revoked, Infinity).then(found => {
        if (!found) return { kind: 'error', error: 'unavailable' } as const;
        const rowOf = (id: string) => store.db.prepare('SELECT * FROM sessions WHERE id=?').get(id) as unknown as Session | undefined;
        const shown = found.matches.filter(match => { const row = rowOf(match.session); return !row || visible(row); });
        const hiddenByWorkspace = found.matches.length - shown.length; const result = { ...found, matches: shown };
        const offset = entry.peerPages ? operation.offset ?? 0 : 0; const size = entry.peerPages ? operation.limit : Math.min(20, operation.limit);
        const entries: Extract<PeerResult, { kind: 'search' }>['entries'] = []; let bytes = 0, next = offset;
        for (const match of result.matches.slice(offset)) {
          if (entries.length >= size) break;
          next++;
          const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(match.session) as unknown as Session | undefined;
          if (!row) continue;
          const value = { session: row.id, machine: row.machine, machineName: (machine(row.machine)?.label ?? '').slice(0, 80), name: ((JSON.parse(row.summary) as Summary).name ?? 'Unnamed session').slice(0, 120), localId: row.localId, running: row.status === 'online', at: match.at, source: match.source, ...(match.excerpt ? { excerpt: match.excerpt.slice(0, 400) } : {}) };
          bytes += Buffer.byteLength(JSON.stringify(value)); if (bytes > 24_000 && entries.length) { next--; break; }
          entries.push(value);
        }
        return { kind: 'search', entries, partial: !!result.partial, ...(entry.peerPages && next < result.matches.length ? { nextOffset: next } : {}), ...(entry.peerPages && hiddenByWorkspace ? { hiddenByWorkspace } : {}) } as const;
      }, () => ({ kind: 'error', error: 'unavailable' } as const));
    }
    if (operation.method === 'end') {
      // A session that names itself, or no one, is working by definition: it ends once its turn is over, like a parent waiting for its threads.
      if (!operation.localId || operation.localId === source.localId && (!operation.machine || operation.machine === source.machine)) {
        if (!entry.lifecycle?.end) return { kind: 'error', error: 'unavailable' };
        deferEnd(source, owner, randomUUID());
        return { kind: 'end', session: source.id, aborted: false, status: 'ends_after_turn' };
      }
      const membership = workspaces.snapshot();
      const rows = (operation.machine ? store.db.prepare("SELECT * FROM sessions WHERE machine=? AND localId=? AND status='online'").all(operation.machine, operation.localId) : store.db.prepare("SELECT * FROM sessions WHERE localId=? AND status='online'").all(operation.localId)) as unknown as Session[];
      const target = rows.find(row => row.id !== entry.session && !machine(row.machine)?.revoked && !serviceConversationPredicate()(row) && (kin(row) || access(membership(row)).message && !!machine(row.machine)?.peers) && !!canControl(row, Date.now()));
      if (!target) return { kind: 'error', error: 'not_found' };
      // abort force-quits: the session and its threads stop mid-turn instead of waiting to be idle.
      return { kind: 'end', session: target.id, aborted: operation.abort, ...endFamily(target, owner, operation.abort) };
    }
    if (operation.method === 'notify') {
      let target: Session | undefined;
      if (operation.localId) {
        const membership = workspaces.snapshot();
        const rows = (operation.machine ? store.db.prepare('SELECT * FROM sessions WHERE machine=? AND localId=? ORDER BY lastSeen DESC').all(operation.machine, operation.localId) : store.db.prepare('SELECT * FROM sessions WHERE localId=? ORDER BY lastSeen DESC').all(operation.localId)) as unknown as Session[];
        const visible = rows.filter(row => !machine(row.machine)?.revoked && !serviceConversationPredicate()(row) && visibleTo(membership)(row) && (kin(row) || !!machine(row.machine)?.peers));
        target = visible.find(row => row.status === 'online') ?? visible[0];
        if (!target) return { kind: 'error', error: 'not_found' };
      }
      const request = { id: randomUUID(), action: 'notify' as const, session: target?.id ?? '', at: Date.now(), text: operation.text };
      holdNotification(request);
      const senderName = (JSON.parse(source.summary) as Summary).name ?? 'Starchoir';
      const pushed = push.message({ key: `notify/${request.id}`, session: request.session, name: senderName, message: operation.text, current: () => dashboardRequests.some(item => item.id === request.id) });
      return { kind: 'notified', id: request.id, ...(target ? { session: target.id } : {}), pushed };
    }
    if (operation.method === 'dashboard') {
      const membership = workspaces.snapshot();
      const rows = (operation.machine ? store.db.prepare('SELECT * FROM sessions WHERE machine=? AND localId=? ORDER BY lastSeen DESC').all(operation.machine, operation.localId) : store.db.prepare('SELECT * FROM sessions WHERE localId=? ORDER BY lastSeen DESC').all(operation.localId)) as unknown as Session[];
      const visible = rows.filter(row => !machine(row.machine)?.revoked && !serviceConversationPredicate()(row) && visibleTo(membership)(row) && (kin(row) || !!machine(row.machine)?.peers));
      const held = entry.peerPages && Date.now() - lastDashboardPoll > 30_000 ? { held: true as const } : {};
      const resume = (target: Session): Promise<PeerResult> => {
        // Resuming needs no browser: the coordinator launches it and a dashboard tab follows the launch when one is open.
        const id = randomUUID();
        return launchSession(resumeRequest.parse({ id, session: target.id }), hash(JSON.stringify({ dashboard: id, session: target.id })), true).then(result => {
          if (!['accepted', 'launched', 'launching'].includes(result.body.status)) return { kind: 'error', error: result.body.status === 'rejected_limited' ? 'limited' : 'unavailable' } as const;
          if (operation.show !== 'none') holdDashboardRequest({ id, action: 'resume', session: target.id, at: Date.now(), launched: true, ...(operation.show === 'notify' ? { show: 'notify' as const } : {}) });
          return { kind: 'dashboard', id, session: target.id, action: operation.action, running: false, ...held } as const;
        }, error => ({ kind: 'error', error: error instanceof HttpError && error.status === 403 ? 'denied' : error instanceof HttpError && error.status === 429 ? 'limited' : 'unavailable' } as const));
      };
      const target = visible.find(row => row.status === 'online') ?? visible[0];
      if (!target) {
        // A conversation Starchoir has never seen: its transcript on this host gives the directory to resume it in.
        const local = currentLocalMachine()?.machine;
        if (rows.length || operation.action !== 'resume' || !local || operation.machine && operation.machine !== local || !launchIdentity.safeParse(operation.localId).success) return { kind: 'error', error: 'not_found' };
        return transcriptDirectory(operation.localId, ccrider && (localId => ccrider.directory(localId))).then((cwd): PeerResult | Promise<PeerResult> => {
          if (!cwd) return { kind: 'error', error: 'not_found' } as const;
          const runtime = randomUUID();
          const row: Session = { id: sessionKey(local, runtime, operation.localId), machine: local, runtime, localId: operation.localId, summary: JSON.stringify({ localId: operation.localId, cwd, state: 'idle', pending: false }), lastSeen: Date.now(), status: 'offline' };
          store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)').run(row.id, row.machine, row.runtime, row.localId, row.summary, row.lastSeen, row.status);
          return resume(row);
        });
      }
      const running = target.status === 'online';
      if (running || operation.action === 'open') {
        const request = { id: randomUUID(), action: 'open' as const, session: target.id, at: Date.now() };
        if (operation.action === 'open' || !operation.show || operation.show === 'open') holdDashboardRequest(request);
        else if (operation.show === 'notify') holdNotification({ ...request, action: 'notify', text: `${(JSON.parse(target.summary) as Summary).name ?? 'The session'} is running.` });
        return { kind: 'dashboard', id: request.id, session: target.id, action: operation.action, running, ...held };
      }
      return resume(target);
    }
    const id = scopedPeerId(owner, operation.id);
    if (operation.method === 'status') {
      const offer = resumeOffers.get(id);
      if (offer && offer.state !== 'delivered') return { kind: 'message', id: operation.id, status: offer.state === 'rejected' ? 'rejected_scope' : offer.state === 'failed' ? 'rejected_offline' : 'approval_pending' };
      const row = store.db.prepare('SELECT status,owner FROM commands WHERE id=?').get(id) as { status: string; owner: string } | undefined;
      const ticket = entry.peerApprovals && workspaceApprovals.lookup(id);
      const status = row?.owner === owner ? row.status : ticket && ticket.owner === owner ? ticket.status : undefined;
      return status ? peerResult.parse({ kind: 'message', id: operation.id, status }) : { kind: 'error', error: 'not_found' };
    }
    const route = operation.method === 'reply' ? store.db.prepare('SELECT sender,recipient,threadId FROM peer_routes WHERE id=?').get(operation.replyTo) as { sender: string; recipient: string; threadId: string } | undefined : undefined;
    // Routes name the runtimes of the time; either side may have reloaded since, so both ends match by conversation.
    const recipientOfRoute = route && conversationOfKey(route.recipient);
    if (operation.method === 'reply' && (!recipientOfRoute || recipientOfRoute.machine !== source.machine || recipientOfRoute.localId !== source.localId)) return { kind: 'error', error: 'denied' };
    const addressed = operation.method === 'send' ? addressedConversation(operation) : conversationOfKey(route!.sender);
    let target = addressed && currentSession(addressed);
    if (!target && route) {
      // The route's authenticated session key retains the identity after session pruning.
      const match = /^([^/]+)\/([^/]+)\/(.+)$/s.exec(route.sender);
      if (match && z.string().uuid().safeParse(match[1]).success && z.string().uuid().safeParse(match[2]).success && match[3].length <= 128 && !/[\x00-\x1f\x7f]/.test(match[3])) target = { id: route.sender, machine: match[1], runtime: match[2], localId: match[3], summary: '{}', lastSeen: 0, status: 'offline' };
    }
    if (!target) return { kind: 'error', error: 'not_found' };
    if (target.id !== sessionKey(target.machine, target.runtime, target.localId) || target.id === entry.session || !machine(target.machine)?.peers || machine(target.machine)?.revoked) return { kind: 'error', error: 'denied' };
    const address = (row: Session) => ({ session: row.id, machine: row.machine, runtime: row.runtime, localId: row.localId, name: ((JSON.parse(row.summary) as Summary).name ?? 'Unnamed session').slice(0, 120) });
    const { requestedAt: _requestedAt, ...identity } = operation;
    const fingerprint = hash(JSON.stringify(identity));
    const message = (status: string) => peerResult.parse({ kind: 'message', id: operation.id, status });
    const prior = store.db.prepare('SELECT owner,requestHash,status FROM commands WHERE id=?').get(id) as { owner: string; requestHash: string; status: string } | undefined;
    if (prior) return prior.owner === owner && prior.requestHash === fingerprint ? message(prior.status) : { kind: 'error', error: 'invalid' };
    const ticket = workspaceApprovals.lookup(id);
    if (ticket) return entry.peerApprovals && ticket.owner === owner && ticket.fingerprint === fingerprint ? message(ticket.status) : { kind: 'error', error: 'denied' };
    const recipient = target;
    // The sender only asks. The stamp needs the Dispatcher, in a turn the operator's dashboard input started or
    // passing on the operator's latest request that it has not relayed yet.
    let relay: OperatorRelay | undefined, relayResult: NonNullable<Extract<PeerResult, { kind: 'message' }>['operator']> | undefined;
    if (operation.onBehalfOfOperator) {
      const turn = JSON.parse(source.summary) as Summary;
      relay = isDispatcherSession(source) ? operatorTurns.current(source.id, turn) ?? operatorTurns.open(source.id, turn) : undefined;
      relayResult = !isDispatcherSession(source) ? 'not_dispatcher' : !relay ? 'not_operator_turn' : live.get(recipient.id)?.operatorRelay ? 'relayed' : 'unsupported';
      if (relayResult !== 'relayed') relay = undefined;
      else operatorTurns.relayed(source.id, turn);
    }
    const sent = (status: string): PeerResult => ({ ...message(status), ...(relayResult ? { operator: relayResult } : {}) });
    const dispatch = (at: number): PeerResult => {
      try {
        const envelope = peerDelivery.parse({ id, threadId: route?.threadId ?? id, ...(operation.method === 'reply' ? { replyTo: operation.replyTo } : {}), sender: address(source), recipient: address(recipient), ...(relay ? { operator: relay } : {}), ...(thread && live.get(recipient.id)?.threads ? { thread } : {}) });
        const result = submitControl({ id, session: recipient.id, requestedAt: at, control: { kind: operation.mode, text: operation.text } }, owner, fingerprint, envelope, operation.method === 'reply' ? recipient : undefined);
        return sent(result.status);
      } catch (error) { return { kind: 'error', error: error instanceof HttpError && error.status === 429 ? 'limited' : 'invalid' }; }
    };
    const targetWorkspace = workspaces.get(recipient);
    if (access(targetWorkspace).message || granted(source, targetWorkspace, 'message') || kin(recipient)) return dispatch(Date.now());
    if (!entry.peerApprovals) return { kind: 'error', error: 'denied' };
    const now = Date.now();
    const targetEntry = live.get(recipient.id);
    if (!targetEntry || !canControl(recipient, now)) return message('rejected_offline');
    if (!targetEntry.messageChannels) return message('rejected_unsupported');
    const endpoint = (row: Session, workspaceId: string) => ({ name: address(row).name, session: row.id, workspaceId });
    const queued = workspaceApprovals.request(id, owner, fingerprint, {
      from: endpoint(source, sourceWorkspace), to: endpoint(recipient, targetWorkspace), text: operation.text, mode: operation.mode, kind: 'message',
      dispatch: scope => {
        if (live.get(entry.session) !== entry || live.get(recipient.id) !== targetEntry || !canControl(source, Date.now()) || !canControl(recipient, Date.now()) || !machine(source.machine)?.peers || !machine(recipient.machine)?.peers || workspaces.get(source) !== sourceWorkspace || workspaces.get(recipient) !== targetWorkspace) return message('rejected_scope');
        if (operation.mode === 'steer' && (store.db.prepare('SELECT followUpOnly FROM peer_restrictions WHERE machine=?').get(entry.machine) as { followUpOnly: number } | undefined)?.followUpOnly) return message('rejected_scope');
        if (scope !== 'once') grantPeer(source, sourceWorkspace, targetWorkspace, 'message', scope);
        return dispatch(Date.now());
      },
    });
    return queued ? sent('approval_pending') : { kind: 'error', error: 'limited' };
  }
  async function peerRead(entry: Live, source: Session, operation: Extract<PeerOperation, { method: 'history' | 'file' }>): Promise<PeerResult> {
    const denied = { kind: 'error', error: 'denied' } as const;
    const unavailable = { kind: 'error', error: 'unavailable' } as const;
    const addressed = addressedConversation(operation); const target = addressed && currentSession(addressed);
    if (!target || target.id === source.id || serviceConversationPredicate()(target)) return denied;
    const recipient = live.get(target.id);
    const kind: PeerAccessKind = operation.method === 'file' ? 'file' : 'history';
    const reachable = () => live.get(source.id) === entry && !!recipient && live.get(target.id) === recipient && !!machine(source.machine)?.peers && !!machine(target.machine)?.peers && !!canControl(source, Date.now()) && !!canControl(target, Date.now()) && content.meta(target.id)?.mode === 'live';
    const permitted = () => workspaces.peerAccess(workspaces.get(source))(workspaces.get(target))[kind === 'file' ? 'files' : 'history'];
    if (!recipient || !reachable()) return denied;
    if (!permitted() && !granted(source, workspaces.get(target), kind)) {
      // A read the workspace rules don't allow asks the person instead of failing silently; the agent retries once approved.
      if (!entry.peerApprovals) return denied;
      const sourceWorkspace = workspaces.get(source), targetWorkspace = workspaces.get(target);
      const asking = workspaceApprovals.list().some(pending => pending.kind === kind && pending.from.session === source.id && pending.to.session === target.id);
      const summary = (row: Session, workspaceId: string) => ({ name: ((JSON.parse(row.summary) as Summary).name ?? 'Unnamed session').slice(0, 120), session: row.id, workspaceId });
      if (!asking && !workspaceApprovals.request(randomUUID(), `peer/${entry.machine}/${source.localId}`, hash(JSON.stringify([kind, target.id, operation.method === 'file' ? operation.path : ''])), {
        from: summary(source, sourceWorkspace), to: summary(target, targetWorkspace), text: operation.method === 'file' ? operation.path : 'Read the shared conversation', mode: 'follow_up', kind,
        dispatch: scope => { grantPeer(source, sourceWorkspace, targetWorkspace, kind, scope); return { kind: 'error', error: 'approval_pending' } as const; },
      })) return { kind: 'error', error: 'limited' };
      return { kind: 'error', error: 'approval_pending' };
    }
    // Permission was settled above (a one-time grant is spent there); later checks only confirm both ends are still there.
    const allowed = reachable;
    const rows = content.view(target.id)?.rows ?? [];
    if (operation.method === 'file') {
      if (!recipient.files || !recipient.largeFileReads || !hasSharedFile(rows, operation.path)) return denied;
      const file = await files.request(target.id, target.runtime, target.localId, recipient.ws, { kind: 'read', path: operation.path, offset: operation.offset, length: PEER_FILE_CHUNK, ...(operation.version ? { version: operation.version } : {}) });
      if (!allowed() || !hasSharedFile(content.view(target.id)?.rows ?? [], operation.path)) return denied;
      if (file.error === 'denied') return denied;
      if (file.data === undefined || file.offset === undefined || file.total === undefined || file.complete === undefined || !file.name || !file.version || file.data.length > PEER_FILE_CHUNK * 4 / 3) return unavailable;
      return { kind: 'file', name: file.name, data: file.data, offset: file.offset, total: file.total, complete: file.complete, version: file.version, text: file.mime === 'text/plain' };
    }
    if (operation.before?.startsWith('archive:')) {
      if (!recipient.history) return unavailable;
      const before = operation.before.slice(8) || null;
      const oldest = !before ? rows[0] : undefined;
      const page = await history.request(target.id, recipient.ws, before, oldest ? { at: oldest.at, row: oldest.row } : undefined);
      if (!allowed()) return denied;
      return page ? transcript(page.rows, page.hasMore && page.cursor ? `archive:${page.cursor}` : undefined) : unavailable;
    }
    const end = operation.before ? rows.findIndex(item => item.row.id === operation.before) : rows.length;
    if (end < 0) return unavailable;
    const start = Math.max(0, end - 20);
    return transcript(rows.slice(start, end), start > 0 ? rows[start].row.id : recipient.history ? 'archive:' : undefined);
  }
  // Thread starts, resume_session and automatic thread resumes skip the launch rate and are left out of the count other launches see.
  const exemptLaunches = new Map<string, number>();
  function launchCounts(now: number) {
    const start = now - 180_000;
    for (const [id, at] of exemptLaunches) if (at <= start) exemptLaunches.delete(id);
    const { total } = store.db.prepare('SELECT count(*) AS total FROM launches').get() as { total: number };
    const recent = store.db.prepare('SELECT id, created FROM launches WHERE created > ?').all(start) as { id: string; created: number }[];
    const counted = recent.filter(row => !exemptLaunches.has(row.id));
    return { total, limited: counted.length >= 25 || counted.some(row => row.created > now - 5_000) };
  }
  /** Start or resume a session. The dashboard endpoints, thread starts and agent resumes come through here; exempt ones skip the launch rate. */
  async function launchSession(data: z.infer<typeof launchRequest> | z.infer<typeof resumeRequest>, fingerprint = hash(JSON.stringify(data)), exempt = false): Promise<{ code: number; body: { id: string; tmuxSession: string; status: string } }> {
    const previous = store.db.prepare('SELECT requestHash,tmuxSession,status FROM launches WHERE id=?').get(data.id) as { requestHash: string; tmuxSession: string; status: string } | undefined;
    if (previous) {
      if (previous.requestHash !== fingerprint) throw new HttpError(409);
      return { code: 200, body: { id: data.id, tmuxSession: previous.tmuxSession, status: previous.status } };
    }
    if (!('session' in data) && !data.machine && options.localLaunchSessions === false) throw new HttpError(403);
    if ('seamless' in data && !data.handoffFrom || ('hold' in data || 'model' in data) && !data.seamless) throw new HttpError(400);
    const switchModel = 'model' in data ? data.model : undefined;
    if (switchModel && !modelControl(switchModel)) throw new HttpError(400);
    let handoffSource: Session | undefined;
    if ('handoffFrom' in data && data.handoffFrom) {
      handoffSource = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(data.handoffFrom) as unknown as Session | undefined;
      if (!handoffSource || serviceConversationPredicate()(handoffSource)) throw new HttpError(404);
      if (!supportsHarnessHandoff(nativeIdentity(handoffSource.localId)?.harness ?? 'pi', data.harness ?? 'pi')) throw new HttpError(409);
      if (data.seamless && !launchIdentity.safeParse(handoffSource.localId).success || switches.blocks(handoffSource.id)) throw new HttpError(409);
      if (data.workspaceId || data.labelId) throw new HttpError(400);
      if (handoffSource.machine !== data.machine || JSON.parse(handoffSource.summary).cwd !== data.cwd) throw new HttpError(409);
    }
    const name = 'cwd' in data ? data.name : undefined;
    const harness = 'cwd' in data ? data.harness : undefined;
    let resume: Session | undefined;
    let broker: Live | undefined;
    if ('session' in data) {
      resume = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(data.session) as unknown as Session | undefined;
      if (!resume) throw new HttpError(404);
      const config = currentLocalMachine();
      if (resumeUnavailable(resume, config)) throw new HttpError(409);
      if (!localResume(resume, config)) broker = resumeBroker(resume);
    }
    if ('machine' in data && data.machine) {
      const config = currentLocalMachine();
      if (!launchTargets().some(target => target.id === data.machine)) throw new HttpError(409);
      if (!localResume({ machine: data.machine } as Session, config)) { const eligible = [...live.values()].filter(entry => entry.machine === data.machine && entry.launchSessions && (!harness || entry.harnesses.includes(harness)) && (!name || entry.namedLaunchSessions) && entry.ws.readyState === WebSocket.OPEN && Date.now() - entry.seen < liveWindow); broker = eligible.find(entry => entry.descriptiveTmux) ?? eligible[0]; }
      if (!broker && !localResume({ machine: data.machine } as Session, config)) throw new HttpError(409);
    }
    if (harness && !broker) {
      const config = currentLocalMachine();
      if (!config || !localResume({ machine: config.machine } as Session, config) || !configuredHarnesses().includes(harness)) throw new HttpError(409);
    }
    const labelId = 'labelId' in data ? data.labelId : undefined;
    const launchWorkspace = 'workspaceId' in data ? data.workspaceId : undefined;
    const launchMachine = broker?.machine ?? currentLocalMachine()?.machine;
    if (launchWorkspace && (!workspaces.has(launchWorkspace) || launchWorkspace !== DEFAULT_WORKSPACE && !launchMachine)) throw new HttpError(409);
    if (labelId && (!launchMachine || !store.db.prepare('SELECT 1 FROM labels WHERE id=?').get(labelId))) throw new HttpError(409);
    const resumeSummary = resume ? (JSON.parse(resume.summary) as Summary) : undefined;
    // A handoff or resume keeps the conversation's title unless it is only the bridge's "<harness>: <folder>" default.
    const sourceTitle = !name && (!broker || broker.namedLaunchSessions) ? (handoffSource ? (JSON.parse(handoffSource.summary) as Summary).name : resumeSummary?.name) : undefined;
    const title = name ?? (sourceTitle && !/^(?:claude|codex|agy|gemini|vibe): [^/]*$/.test(sourceTitle) ? sourceTitle : undefined);
    const cwd = resumeSummary ? resumeSummary.cwd : (data as z.infer<typeof launchRequest>).cwd;
    const now = Date.now();
    const counts = launchCounts(now);
    if (counts.total >= 10_000 || !exempt && counts.limited) throw new HttpError(429);
    const descriptive = !broker || broker.descriptiveTmux;
    let tmuxSession: string;
    if (resume) {
      const legacy = resumeTmuxSession(resume.machine, resume.localId);
      const saved = store.db.prepare('SELECT name FROM resume_tmux_names WHERE machine=? AND localId=?').get(resume.machine, resume.localId) as { name: string } | undefined;
      if (saved && saved.name !== legacy && !descriptive) throw new HttpError(409);
      if (saved?.name === legacy && descriptive && store.db.prepare("SELECT 1 FROM launches WHERE tmuxSession=? AND status IN ('accepted','launching','uncertain') LIMIT 1").get(legacy)) throw new HttpError(409);
      const summary = JSON.parse(resume.summary) as Summary;
      tmuxSession = saved && (saved.name !== legacy || !descriptive) ? saved.name : descriptive ? namedResumeTmuxSession(resume.machine, resume.localId, cwd, summary.name) : legacy;
      store.db.prepare('INSERT INTO resume_tmux_names VALUES (?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET name=excluded.name').run(resume.machine, resume.localId, tmuxSession);
    } else tmuxSession = descriptive ? namedTmuxSession(cwd, data.id, title) : `starchoir-${data.id}`;
    store.transaction(() => {
      store.db.prepare('INSERT INTO launches VALUES (?,?,?,?,?)').run(data.id, fingerprint, tmuxSession, now, 'launching');
      if (exempt) exemptLaunches.set(data.id, now);
      if ('seamless' in data && data.seamless && handoffSource) switches.create(data.id, handoffSource.id, cwd, workspaces.get(handoffSource), 'hold' in data && data.hold === true, switchModel);
      if (handoffSource) store.db.prepare('INSERT INTO launch_handoffs(id,machine,source,harness,sourceSession,piSessionFile) VALUES (?,?,?,?,?,?)').run(data.id, handoffSource.machine, handoffSource.localId, harness ?? 'pi', handoffSource.id, !nativeIdentity(handoffSource.localId) ? JSON.parse(handoffSource.summary).sessionFile ?? null : null);
      if (labelId && launchMachine) store.db.prepare('INSERT INTO launch_labels VALUES (?,?,?,0)').run(data.id, launchMachine, labelId);
      if (launchWorkspace && launchMachine) workspaces.bindLaunch(data.id, launchMachine, launchWorkspace);
    });
    if (broker) {
      try {
        const result = submitControl({ id: data.id, session: broker.session, requestedAt: now, control: resume ? { kind: 'resume_session', cwd, targetId: resume.localId, ...(resumeSummary?.sessionFile && broker.sessionFile ? { sessionFile: resumeSummary.sessionFile } : {}), ...(descriptive ? { tmuxName: tmuxSession } : {}) } : { kind: 'launch_session', cwd, ...(harness ? { harness } : {}), ...(title ? { name: title } : {}), ...(descriptive ? { tmuxName: tmuxSession } : {}) } }, administrator.id);
        store.db.prepare('UPDATE launches SET status=? WHERE id=?').run(result.status, data.id);
        return { code: result.status === 'accepted' ? 202 : 409, body: { id: data.id, tmuxSession, status: result.status } };
      } catch {
        store.db.prepare("UPDATE launches SET status='uncertain' WHERE id=?").run(data.id);
        throw new HttpError(409);
      }
    }
    const job = (async () => {
      try {
        const directory = await launchPi(cwd, tmuxSession, { ...options, harness, launchId: data.id, localId: resume?.localId, ...(resumeSummary?.sessionFile ? { sessionFile: resumeSummary.sessionFile } : {}), ...(options.localAgentDir ? { lockStateDir: options.localAgentDir } : {}), sessionName: title, ...(resume && descriptive ? { legacyResumeName: resumeTmuxSession(resume.machine, resume.localId) } : {}) });
        store.transaction(() => {
          store.db.prepare("UPDATE launches SET status='launched' WHERE id=?").run(data.id);
          store.db.prepare('INSERT INTO launch_paths VALUES (?,?) ON CONFLICT(path) DO UPDATE SET updated=excluded.updated').run(directory, Date.now());
          store.db.exec('DELETE FROM launch_paths WHERE path NOT IN (SELECT path FROM launch_paths ORDER BY updated DESC,path LIMIT 10)');
        });
      } catch (error) {
        // Directory validation runs before tmux is invoked; all later failures remain uncertain.
        store.db.prepare('UPDATE launches SET status=? WHERE id=?').run(error instanceof LaunchDirectoryError ? 'rejected_directory' : error instanceof LaunchExecutableError ? 'rejected_launcher' : error instanceof LaunchSessionExistsError ? 'rejected_existing' : 'uncertain', data.id);
      }
    })();
    launching.add(job);
    try { await job; } finally { launching.delete(job); }
    const result = store.db.prepare('SELECT status FROM launches WHERE id=?').get(data.id) as { status: string };
    return { code: 202, body: { id: data.id, tmuxSession, status: result.status } };
  
  }
  const representative = (row: { machine: string; localId: string }) => store.db.prepare("SELECT * FROM sessions WHERE machine=? AND localId=? ORDER BY status='online' DESC,lastSeen DESC LIMIT 1").get(row.machine, row.localId) as unknown as Session | undefined;
  const peerAddressOf = (row: Session) => ({ session: row.id, machine: row.machine, runtime: row.runtime, localId: row.localId, name: ((JSON.parse(row.summary) as Summary).name ?? 'Unnamed session').slice(0, 120) });
  /** Start a thread under a parent: a fork through branch_session, or a new session in the parent's directory that gets the brief. */
  async function startThread(parent: Session, data: Omit<ThreadCreate, 'session'> & { role?: WorkerRole; profile?: string; repoSnapshot?: RepoSnapshot }, creator: { by?: Session; user?: string }) {
    if (!options.launchSessions) throw new HttpError(403);
    const fingerprint = hash(JSON.stringify({ thread: data, parent: parent.id }));
    const previous = store.db.prepare('SELECT requestHash,tmuxSession,status FROM launches WHERE id=?').get(data.id) as { requestHash: string; tmuxSession: string; status: string } | undefined;
    const planned = store.db.prepare('SELECT parentMachine,parentLocalId FROM thread_launches WHERE id=?').get(data.id) as { parentMachine: string; parentLocalId: string } | undefined;
    if (previous) {
      if (previous.requestHash !== fingerprint || planned && (planned.parentMachine !== parent.machine || planned.parentLocalId !== parent.localId)) throw new HttpError(409);
      return { code: 200, body: { id: data.id, tmuxSession: previous.tmuxSession, status: previous.status } };
    }
    const summary = JSON.parse(parent.summary) as Summary;
    if (creator.by) {
      const profile = profiles.resolve(parent, summary.model, reportedProfiles(live.get(parent.id)));
      if (profile?.limit === 0 || (data.role || data.profile) && !profile) throw new HttpError(403);
      if ((data.role || data.profile) && profile && profiles.occupied(parent) >= profile.limit) throw new HttpError(429);
    }
    const parentHarness = nativeIdentity(parent.localId)?.harness ?? 'pi'; const harness = data.harness ?? parentHarness;
    const title = data.title ?? (defaultThreadTitle(data.brief ?? '') || undefined);
    // A fork to another harness goes through the harness handoff: the new session reads the parent's history.
    const handoff = data.mode === 'fork' && harness !== parentHarness;
    if (data.mode === 'fork' && !handoff && (!canControl(parent, Date.now()) || !live.get(parent.id)?.branchSessions)) throw new HttpError(409);
    const label = store.db.prepare('SELECT label FROM conversation_labels WHERE machine=? AND localId=?').get(parent.machine, parent.localId) as { label: string } | undefined;
    threads.plan({ id: data.id, workerRole: data.role, repoProfile: data.repoSnapshot ? JSON.stringify(data.repoSnapshot) : null, machine: parent.machine, parentMachine: parent.machine, parentLocalId: parent.localId, title: title ?? null, forkPoint: data.marker ?? data.at ?? null,
      creator: creator.by ? 'agent' : 'operator', creatorMachine: creator.by?.machine ?? null, creatorLocalId: creator.by?.localId ?? null, brief: data.brief ?? null, model: data.model ?? null, thinking: data.thinking, ephemeral: data.ephemeral, user: creator.user ?? null });
    try {
      if (data.mode === 'brief' || handoff) {
        const workspace = workspaces.get(parent);
        const placement = handoff ? { handoffFrom: parent.id } : { ...(label ? { labelId: label.label } : {}), ...(workspace !== DEFAULT_WORKSPACE ? { workspaceId: workspace } : {}) };
        const result = await launchSession(launchRequest.parse({ id: data.id, machine: parent.machine, ...(harness === 'pi' ? {} : { harness }), ...(title ? { name: title } : {}), ...placement, cwd: summary.cwd }), fingerprint, true);
        if (!['accepted', 'launched', 'launching'].includes(result.body.status)) threads.cancel(data.id);
        return result;
      }
      const now = Date.now(); const counts = launchCounts(now);
      if (counts.total >= 10_000) throw new HttpError(429);
      const tmuxSession = namedTmuxSession(summary.cwd, data.id, title ?? (summary.name ? `${summary.name} thread` : 'thread'));
      store.db.prepare('INSERT INTO launches VALUES (?,?,?,?,?)').run(data.id, fingerprint, tmuxSession, now, 'launching'); exemptLaunches.set(data.id, now);
      if (label) store.db.prepare('INSERT INTO launch_labels VALUES (?,?,?,0)').run(data.id, parent.machine, label.label);
      workspaces.bindLaunch(data.id, parent.machine, workspaces.get(parent));
      let status = 'uncertain';
      try { status = submitControl({ id: data.id, session: parent.id, requestedAt: now, control: { kind: 'branch_session', ...(data.at ? { target: data.at } : {}), tmuxName: tmuxSession } }, administrator.id).status; }
      finally { store.db.prepare('UPDATE launches SET status=? WHERE id=?').run(status, data.id); }
      if (status !== 'accepted') threads.cancel(data.id);
      return { code: status === 'accepted' ? 202 : 409, body: { id: data.id, tmuxSession, status } };
    } catch (error) { threads.cancel(data.id); throw error; }
  }
  /** Wait for the host to confirm the model and thinking settings before sending the handoff or brief. */
  const threadArchives = new Set<string>(), threadModels = new Set<string>(), threadThinkingApplied = new Set<string>();
  type ThreadStartStep = 'model' | 'thinking' | 'archive' | 'brief';
  const threadSteps = new Map<string, { launchId: string; session: string; step: ThreadStartStep; attempt: number }>();
  function failThreadModel(launchId: string, session: string) {
    const launch = store.db.prepare('SELECT * FROM thread_launches WHERE id=? AND applied=1').get(launchId) as unknown as ThreadLaunch | undefined;
    const child = store.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(session) as Conversation | undefined;
    if (launch?.model && child) threads.failModel(launch, child);
  }
  function finishThreadStart(id: string) { threadArchives.delete(id); threadModels.delete(id); threadThinkingApplied.delete(id); threads.delivered(id); }
  /**
   * The sender of a peer message saw 'accepted'; when the recipient later refuses or drops it, tell the sender so it
   * does not wait for an answer that cannot come. Thread start steps retry on their own and are left out.
   */
  function peerUndelivered(command: string, outcome: string) {
    if (outcome === 'invoked' || outcome === 'uncertain' || threadSteps.has(command)) return;
    const route = store.db.prepare('SELECT r.sender,r.recipient,c.created FROM peer_routes r JOIN commands c ON c.id=r.id WHERE r.id=?').get(command) as { sender: string; recipient: string; created: number } | undefined;
    const from = route && conversationOfKey(route.sender); const sender = from && currentSession(from);
    if (!route || !sender || !live.has(sender.id)) return;
    const row = store.db.prepare('SELECT summary FROM sessions WHERE id=?').get(route.recipient) as { summary: string } | undefined;
    const name = ((row && (JSON.parse(row.summary) as Summary).name) || 'another session').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 120);
    const text = `[Starchoir delivery] Your message to "${name}", sent at ${new Date(route.created).toISOString().slice(11, 16)} UTC, was accepted but not delivered (${outcome}). The recipient never received it; send it again if it still matters.`;
    try { submitControl({ id: randomUUID(), session: sender.id, requestedAt: Date.now(), control: { kind: 'follow_up', text } }, administrator.id); } catch { /* offline or limited: remote_message_status still reports it */ }
  }
  function threadStepResult(command: string, outcome: string) {
    const pending = threadSteps.get(command); if (!pending) return;
    threadSteps.delete(command);
    const { launchId, session, step, attempt } = pending;
    if (outcome === 'invoked') {
      if (step === 'model') threadModels.add(launchId);
      else if (step === 'thinking') threadThinkingApplied.add(launchId);
      else if (step === 'archive') threadArchives.add(launchId);
      else { finishThreadStart(launchId); return; }
      return deliverThreadStart(launchId, session);
    }
    if (outcome === 'rejected_busy') return void setTimeout(() => deliverThreadStart(launchId, session, attempt), 2000);
    if (step === 'model' && (outcome === 'rejected_model' || attempt >= 5)) return failThreadModel(launchId, session);
    if (attempt < 5) setTimeout(() => deliverThreadStart(launchId, session, attempt + 1), 5000);
  }
  function deliverThreadStart(launchId: string, session: string, attempt = 0) {
    const launch = store.db.prepare('SELECT * FROM thread_launches WHERE id=? AND applied=1').get(launchId) as unknown as ThreadLaunch | undefined;
    const child = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(session) as unknown as Session | undefined;
    if (!launch || !child || !live.has(session)) return;
    for (const [id, step] of threadSteps) if (step.launchId === launchId) { if (step.session === session && live.has(step.session)) return; threadSteps.delete(id); }
    // A start the coordinator cannot hand over stays owed for the thread's next registration.
    const again = (delay = 5000) => { if (attempt < 5) setTimeout(() => deliverThreadStart(launchId, session, attempt + 1), delay); };
    const sent = (id: string, step: ThreadStartStep, status: string) => { if (status !== 'accepted') return again(); threadSteps.set(id, { launchId, session, step, attempt }); };
    try {
      const at = Date.now();
      if (launch.model && !threadModels.has(launchId)) {
        const summary = JSON.parse(child.summary) as Summary;
        const known = models.get(session)?.models ?? summary.models ?? [];
        const model = resolveStartupModel(launch.model, known);
        const cut = model.indexOf('/'), id = randomUUID();
        const status = submitControl({ id, session, requestedAt: at, control: { kind: 'model', provider: model.slice(0, cut), modelId: model.slice(cut + 1) } }, administrator.id).status;
        if (status === 'accepted') return sent(id, 'model', status);
        if (attempt >= 5) return failThreadModel(launchId, session);
        // A Claude model is checked against the session's catalog, which a new thread has not sent yet.
        const entry = live.get(session);
        if (status === 'rejected_unsupported' && entry?.modelCatalog && !models.get(session) && entry.ws.readyState === WebSocket.OPEN) { entry.modelRequestedAt = Date.now(); entry.modelRequestedRevision = undefined; entry.ws.send(JSON.stringify({ v: 1, type: 'models_request' })); return again(1000); }
        return again();
      }
      if (launch.thinking && !threadThinkingApplied.has(launchId)) {
        const id = randomUUID();
        return sent(id, 'thinking', submitControl({ id, session, requestedAt: at, control: { kind: 'thinking', level: launch.thinking } }, administrator.id).status);
      }
      const handoff = store.db.prepare('SELECT source,sourceSession FROM launch_handoffs WHERE id=?').get(launchId) as { source: string; sourceSession: string | null } | undefined;
      // An operator's brief that fits the handoff instruction rides along with it; any other brief follows as the usual first message.
      const instruction = handoff && launch.creator !== 'agent' && launch.brief && launch.brief.length <= 2000 ? launch.brief : '';
      if (handoff && !threadArchives.has(launchId)) {
        const id = randomUUID();
        const status = submitControl({ id, session, requestedAt: at, control: { kind: 'source_archive', source: handoff.source, instruction, ...(handoff.sourceSession && recentContext(handoff.sourceSession) ? { recent: recentContext(handoff.sourceSession) } : {}) } }, administrator.id).status;
        if (status === 'accepted' && instruction && launch.user) operatorTurns.accepted(id, session, launch.user, at, instruction);
        if (status === 'accepted' && !(launch.brief && !instruction)) { threadSteps.set(id, { launchId, session, step: 'brief', attempt }); return; }
        return sent(id, 'archive', status);
      }
      if (launch.brief && !instruction) {
        const id = randomUUID();
        if (launch.creator === 'agent') {
          // An agent's brief arrives as a message from the parent, never as operator input.
          const sender = launch.creatorMachine && launch.creatorLocalId ? representative({ machine: launch.creatorMachine, localId: launch.creatorLocalId }) : undefined;
          if (!sender) { finishThreadStart(launch.id); return; }
          const envelope = peerDelivery.parse({ id, threadId: id, sender: peerAddressOf(sender), recipient: peerAddressOf(child), ...(live.get(session)?.threads ? { thread: { relation: 'parent' } } : {}) });
          return sent(id, 'brief', submitControl({ id, session, requestedAt: at, control: { kind: 'follow_up', text: launch.brief } }, `peer/${sender.machine}/${sender.localId}`, undefined, envelope).status);
        }
        const status = submitControl({ id, session, requestedAt: at, control: { kind: 'prompt', text: launch.brief } }, administrator.id).status;
        if (status === 'accepted' && launch.user) operatorTurns.accepted(id, session, launch.user, at, launch.brief);
        return sent(id, 'brief', status);
      }
      finishThreadStart(launch.id);
    } catch { again(); }
  }
  /** At most 60 listed names, those sharing the most words with the requested one first. */
  function closestModels(models: string[], requested: string) {
    const words = requested.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const score = (name: string) => words.filter(word => name.toLowerCase().includes(word)).length;
    return models.map(name => ({ name, score: score(name) })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, 60).map(item => item.name);
  }
  /** The complete model list of a connected session of this machine and harness, as the dashboard picker lists it; undefined when none is known in full. */
  function liveModelList(machine: string, harness: string): string[] | undefined {
    for (const entry of live.values()) {
      if (entry.machine !== machine || entry.ws.readyState !== WebSocket.OPEN) continue;
      const row = store.db.prepare('SELECT localId,summary FROM sessions WHERE id=?').get(entry.session) as { localId: string; summary: string } | undefined;
      if (!row || (nativeIdentity(row.localId)?.harness ?? 'pi') !== harness) continue;
      const catalog = models.get(entry.session);
      if (catalog && !catalog.omitted) return catalog.models;
      // Summaries carry at most 80 names: a list that long may be cut off.
      const listed = (JSON.parse(row.summary) as { models?: string[] }).models;
      if (listed?.length && listed.length < 80) return listed;
    }
    return undefined;
  }
  const threadDeps: ThreadPeerDeps = {
    threads,
    isDispatcher: source => isDispatcherSession(source),
    tags: row => systemTags.of(row),
    lookup(localId, onMachine) {
      const rows = store.db.prepare(`SELECT DISTINCT machine FROM sessions WHERE localId=?${onMachine ? ' AND machine=?' : ''}`).all(...(onMachine ? [localId, onMachine] : [localId])) as { machine: string }[];
      return rows.length > 1 ? 'invalid' : rows[0] ? { machine: rows[0].machine, localId } : 'not_found';
    },
    member(row) {
      const found = representative(row); const host = found && machine(found.machine);
      if (!found || !host || host.revoked) return undefined;
      const summary = JSON.parse(found.summary) as Summary;
      return { machine: found.machine, localId: found.localId, session: found.id, runtime: found.runtime, machineName: host.label, name: summary.name ?? 'Unnamed session', online: !!canControl(found, Date.now()), state: summary.state === 'compacting' ? 'working' : summary.state, pending: summary.pending, lastActivity: live.get(found.id)?.seen ?? found.lastSeen };
    },
    operatorTurn: source => { const row = store.db.prepare('SELECT summary FROM sessions WHERE id=?').get(source.id) as { summary: string } | undefined; return row && operatorTurns.current(source.id, JSON.parse(row.summary) as Summary); },
    send(source, target, message) {
      if (!target.online && message.thread.relation !== 'child' && !message.thread.report) return offerThreadResume(source, target, message);
      const entry = live.get(source.id); if (!entry) return { kind: 'error', error: 'unavailable' };
      return peer(entry, { method: 'send', id: message.id, machine: target.machine, localId: target.localId, mode: message.mode, text: message.text, requestedAt: message.requestedAt, ...(message.onBehalfOfOperator ? { onBehalfOfOperator: true as const } : {}) }, message.thread);
    },
    async create(source, request, relay) {
      const parent = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(source.id) as unknown as Session | undefined; if (!parent) return { kind: 'error', error: 'unavailable' };
      let snapshot: RepoSnapshot | undefined;
      if (request.profile) {
        const available = reportedProfiles(live.get(parent.id));
        const found = available.find(p => p.key === request.profile);
        if (!found) return { kind: 'error', error: 'invalid', profiles: available.map(p => p.key) };
        if (request.role || request.mode !== 'brief' || request.harness || request.model || request.thinking) return { kind: 'error', error: 'invalid' };
        snapshot = { ...found, source: 'repository' };
        request = { ...request, harness: found.harness ?? 'pi', model: found.model, thinking: found.thinking, ephemeral: request.ephemeral ?? true };
      }
      if (request.role) {
        if (request.mode !== 'brief' || request.harness || request.model || request.thinking) return { kind: 'error', error: 'invalid' };
        const { harness, model, thinking } = profiles.library.routes[request.role];
        request = { ...request, harness, model, thinking, ephemeral: request.ephemeral ?? true };
      }
      if (request.model) {
        // The same resolution the thread start applies later: an unknown name would only fail after launch, with the brief held back.
        const models = liveModelList(parent.machine, request.harness ?? nativeIdentity(parent.localId)?.harness ?? 'pi');
        if (models && !models.includes(resolveStartupModel(request.model, models))) return { kind: 'error', error: 'invalid', models: closestModels(models, request.model) };
      }
      try {
        const result = await startThread(parent, { ...request, repoSnapshot: snapshot }, { by: parent, user: relay?.user });
        if (!['accepted', 'launched', 'launching'].includes(result.body.status)) return { kind: 'error', error: 'unavailable' };
        const title = request.title ?? (defaultThreadTitle(request.brief ?? '') || undefined);
        return { kind: 'thread', id: request.id, machine: parent.machine, status: 'starting', ...(title ? { title } : {}) };
      } catch (error) { return { kind: 'error', error: error instanceof HttpError && error.status === 429 ? 'limited' : error instanceof HttpError && error.status === 403 ? 'denied' : 'unavailable' }; }
    },
    changed() { /* The dashboard reads thread metadata with its next inventory poll. */ },
    question: target => parentAnswerable(questions.get(target.session)),
    answer(target, response) {
      const pending = parentAnswerable(questions.get(target.session)); const entry = live.get(target.session);
      if (!pending || pending.id !== response.id || !entry || entry.ws.readyState !== WebSocket.OPEN) return 'unavailable';
      if (!answersFit(pending, response.answers)) return 'invalid';
      const frame = JSON.stringify({ v: 1, type: 'question_answer', response: { id: pending.id, answers: response.answers, cancelled: false } });
      if (Buffer.byteLength(frame) > commandFrame(entry) || entry.ws.bufferedAmount > MAX_FRAME * 2) return 'unavailable';
      questions.delete(target.session);
      entry.ws.send(frame, error => { if (error) { entry.ws.terminate(); disconnect(entry, 'question answer send failed'); } });
      return 'invoked';
    },
    forward(target) {
      const pending = parentAnswerable(questions.get(target.session)); const entry = live.get(target.session);
      if (pending && entry) notifyQuestion(target.session, entry.machine, pending);
    },
  };
  /**
   * A message to an ended thread asks the operator in the dashboard: unless they decline within THREAD_RESUME_DELAY,
   * the coordinator resumes the thread and delivers the message once it runs. Offers are stored, so a restart keeps them.
   */
  interface ResumeOffer { id: string; scoped: string; source: ThreadCaller; target: { machine: string; localId: string }; message: ThreadSend; dueAt: number; state: 'waiting' | 'resuming' | 'delivering' | 'rejected' | 'failed' | 'delivered'; launch?: string; finished?: number }
  const resumeOffers = new Map<string, ResumeOffer>(); let resumeOfferTimer: ReturnType<typeof setInterval> | undefined;
  const saveOffer = (offer: ResumeOffer) => store.db.prepare('INSERT INTO thread_resume_offers VALUES (?,?) ON CONFLICT(scoped) DO UPDATE SET offer=excluded.offer').run(offer.scoped, JSON.stringify(offer));
  {
    // After a restart, sessions reconnect first: a delivery in flight waits for its thread, and a waiting offer's
    // decline window does not end before the reconnect sweep.
    const reconnected = Date.now() + sweepWindow;
    for (const { offer: stored } of store.db.prepare('SELECT offer FROM thread_resume_offers').all() as { offer: string }[]) {
      const offer = JSON.parse(stored) as ResumeOffer;
      if (offer.state === 'delivering') offer.state = 'resuming';
      if (offer.state === 'waiting') offer.dueAt = Math.max(offer.dueAt, reconnected);
      resumeOffers.set(offer.scoped, offer);
    }
    if (resumeOffers.size) resumeOfferTimer = setInterval(advanceResumeOffers, 1000);
  }
  function offerThreadResume(source: ThreadCaller, target: ThreadMember, message: ThreadSend): PeerResult {
    const scoped = scopedPeerId(`peer/${source.machine}/${source.localId}`, message.id);
    if (!resumeOffers.has(scoped)) {
      const offer: ResumeOffer = { id: randomUUID(), scoped, source, target: { machine: target.machine, localId: target.localId }, message, dueAt: Date.now() + THREAD_RESUME_DELAY, state: 'waiting' };
      resumeOffers.set(scoped, offer); saveOffer(offer);
    }
    resumeOfferTimer ??= setInterval(advanceResumeOffers, 1000);
    return { kind: 'message', id: message.id, status: 'approval_pending' };
  }
  function finishOffer(offer: ResumeOffer, state: 'rejected' | 'failed' | 'delivered') { offer.state = state; offer.finished = Date.now(); saveOffer(offer); }
  function advanceResumeOffers() {
    const now = Date.now();
    for (const offer of resumeOffers.values()) {
      if (offer.finished) { if (now - offer.finished > 3_600_000) { resumeOffers.delete(offer.scoped); store.db.prepare('DELETE FROM thread_resume_offers WHERE scoped=?').run(offer.scoped); } continue; }
      if (offer.state === 'delivering') continue;
      const member = threadDeps.member(offer.target);
      if (member?.online) {
        const sender = representative(offer.source);
        if (!sender || !live.has(sender.id)) continue;
        offer.state = 'delivering'; saveOffer(offer);
        void Promise.resolve(threadDeps.send({ ...sender, id: sender.id, runtime: sender.runtime }, member, offer.message))
          .then(result => finishOffer(offer, result.kind === 'error' ? 'failed' : 'delivered'), () => finishOffer(offer, 'failed'));
        continue;
      }
      if (offer.state === 'waiting' && now >= offer.dueAt) {
        const row = representative(offer.target); if (!row) { finishOffer(offer, 'failed'); continue; }
        offer.state = 'resuming'; const id = randomUUID(); saveOffer(offer);
        launchSession(resumeRequest.parse({ id, session: row.id }), hash(JSON.stringify({ threadResume: offer.id, session: row.id })), true).then(result => {
          if (['accepted', 'launched', 'launching'].includes(result.body.status)) { offer.launch = id; saveOffer(offer); } else finishOffer(offer, 'failed');
        }, () => finishOffer(offer, 'failed'));
      } else if (offer.state === 'resuming' && offer.launch) {
        const launch = store.db.prepare('SELECT status FROM launches WHERE id=?').get(offer.launch) as { status: string } | undefined;
        if (launch && !['accepted', 'launching', 'launched', 'uncertain'].includes(launch.status)) finishOffer(offer, 'failed');
      }
    }
    if (!resumeOffers.size && resumeOfferTimer) { clearInterval(resumeOfferTimer); resumeOfferTimer = undefined; }
  }
  /**
   * Ending a conversation ends its descendant threads, archived ones included. Idle threads end at once. While one is
   * busy the parent keeps running and the dashboard asks the operator; once the threads and the parent are idle the
   * coordinator ends the parent and the remaining threads. A forced end ends them all at once. Pending ends are stored.
   */
  type FamilyEnd = { id: string; machine: string; localId: string; owner: string; created: number };
  type FamilyThread = { localId: string; name: string };
  const familyEnds = new Map<string, FamilyEnd>(); let familyEndTimer: ReturnType<typeof setInterval> | undefined;
  for (const end of store.db.prepare('SELECT id,machine,localId,owner,created FROM family_ends').all() as FamilyEnd[]) familyEnds.set(threadKey(end), end);
  // After a restart, restored ends wait for the sessions to reconnect: a thread that is not back yet must not count as ended.
  const familyEndsFrom = familyEnds.size ? Date.now() + sweepWindow : 0;
  if (familyEnds.size) familyEndTimer = setInterval(advanceFamilyEnds, 1000);
  const endRequested = (session: string) => !!store.db.prepare("SELECT 1 FROM commands WHERE session=? AND kind='end' AND status IN ('accepted','invoked','uncertain') LIMIT 1").get(session);
  /** Running descendant threads that have not been asked to end yet. */
  const familyThreads = (parent: { machine: string; localId: string }) => threads.descendants(parent).flatMap(row => { const member = threadDeps.member(row); return member?.online && !endRequested(member.session) ? [member] : []; });
  const threadBusy = (member: ThreadMember) => member.state !== 'idle' || member.pending || questions.has(member.session);
  const familyThread = (member: ThreadMember): FamilyThread => ({ localId: member.localId, name: threads.get(member)?.title ?? member.name });
  const ending = (status: string) => status === 'accepted' || status === 'invoked';
  function endOne(session: string, owner: string, force: boolean, id: string = randomUUID()) {
    try { return submitControl({ id, session, requestedAt: Date.now(), control: force ? { kind: 'end', force: true } : { kind: 'end' } }, owner).status; } catch { return 'rejected_unsupported'; }
  }
  function endThreads(members: ThreadMember[], owner: string, force: boolean) {
    const ended: FamilyThread[] = [], failed: FamilyThread[] = [];
    for (const member of members) (ending(endOne(member.session, owner, force)) ? ended : failed).push(familyThread(member));
    return { ended, failed };
  }
  function dropFamilyEnd(row: { machine: string; localId: string }) {
    familyEnds.delete(threadKey(row));
    store.db.prepare('DELETE FROM family_ends WHERE machine=? AND localId=?').run(row.machine, row.localId);
  }
  /** End a conversation and its threads. `id` is the parent's end command. */
  /** Records an end that advanceFamilyEnds carries out once the conversation and its threads are idle. */
  function deferEnd(row: { machine: string; localId: string }, owner: string, id: string) {
    if (familyEnds.has(threadKey(row))) return;
    const end = { id, machine: row.machine, localId: row.localId, owner, created: Date.now() };
    familyEnds.set(threadKey(row), end);
    store.db.prepare('INSERT INTO family_ends VALUES (?,?,?,?,?)').run(end.id, end.machine, end.localId, end.owner, end.created);
    familyEndTimer ??= setInterval(advanceFamilyEnds, 1000);
  }
  function endFamily(row: Session, owner: string, force: boolean, id: string = randomUUID()): { status: string; threads?: { ended: FamilyThread[]; pending: FamilyThread[]; failed: FamilyThread[] } } {
    const online = familyThreads(row);
    if (!online.length) return { status: endOne(row.id, owner, force, id) };
    const busy = force ? [] : online.filter(threadBusy);
    if (!busy.length || !live.get(row.id)?.lifecycle?.end) {
      // The parent goes first: a parent that refuses to end keeps its threads, unless the end is forced.
      const status = endOne(row.id, owner, force, id);
      if (!force && !ending(status)) return { status };
      dropFamilyEnd(row);
      return { status, threads: { ...endThreads(online, owner, force), pending: [] } };
    }
    const idle = endThreads(online.filter(member => !busy.includes(member)), owner, false);
    deferEnd(row, owner, id);
    return { status: 'pending_threads', threads: { ...idle, pending: busy.map(familyThread) } };
  }
  function advanceFamilyEnds() {
    if (Date.now() < familyEndsFrom) return;
    for (const end of [...familyEnds.values()]) {
      const parent = representative(end);
      if (!parent || !canControl(parent, Date.now())) { dropFamilyEnd(end); continue; }
      const summary = JSON.parse(parent.summary) as Summary;
      const online = familyThreads(parent);
      if (online.some(threadBusy) || summary.state !== 'idle' || summary.pending || questions.has(parent.id) || outstandingCommand(parent.id)) continue;
      dropFamilyEnd(end);
      if (ending(endOne(parent.id, end.owner, false, end.id))) endThreads(online, end.owner, false);
    }
    if (!familyEnds.size && familyEndTimer) { clearInterval(familyEndTimer); familyEndTimer = undefined; }
  }
  // Act on a fresh idle heartbeat from this thread, never on a timer or on its parent's activity.
  function reapCompletedThread(row: Pick<Session, 'id' | 'machine' | 'localId'>, summary: Summary, entry: Live) {
    if (!entry.lifecycle?.end || summary.state !== 'idle' || summary.pending || summary.terminalUi || entry.background?.jobs) return;
    const record = threads.get(row);
    if (!record?.parentMachine || !record.ephemeral || !record.done || record.archived || record.endArchive || !record.reportId) return;
    if (questions.has(row.id) || outstandingCommand(row.id) || workspaceApprovals.list().some(p => p.from.session === row.id || p.to.session === row.id) || threads.descendants(row).some(child => threadDeps.member(child)?.online)) return;
    const id = scopedPeerId('ephemeral-end', record.reportId);
    // One ordinary (never forced) end per completion report. An uncertain receipt must not be replayed.
    const status = endOne(row.id, 'ephemeral-thread', false, id);
    threads.trackEnd(row, id);
    if (status === 'invoked') threads.settleEnds();
  }
  /** What the dashboard shows for each pending end: the parent and its busy threads. */
  function pendingFamilyEnds() {
    return [...familyEnds.values()].flatMap(end => {
      const parent = representative(end); if (!parent) return [];
      const busy = familyThreads(parent).filter(threadBusy).map(member => ({ session: member.session, ...familyThread(member), state: member.state, pending: member.pending, question: questions.has(member.session) }));
      return [{ id: end.id, session: parent.id, name: threads.get(end)?.title ?? (JSON.parse(parent.summary) as Summary).name ?? 'Unnamed session', busy }];
    });
  }
  function liveConversation(row: { machine: string; localId: string }) {
    return [...live.values()].some(entry => entry.machine === row.machine && (store.db.prepare('SELECT localId FROM sessions WHERE id=?').get(entry.session) as { localId: string } | undefined)?.localId === row.localId);
  }
  function resumeBroker(row: Session) {
    const native = nativeIdentity(row.localId);
    const eligible = [...live.values()].filter(entry => entry.machine === row.machine && entry.resumeSessions && (!native || entry.harnesses.includes(native.harness)) && entry.ws.readyState === WebSocket.OPEN && Date.now() - entry.seen < liveWindow);
    return eligible.find(entry => entry.descriptiveTmux) ?? eligible[0];
  }
  function localResume(row: Session, config: ReturnType<typeof localMachine>) {
    const enrolled = machine(row.machine);
    return options.localLaunchSessions !== false && !!config && config.machine === row.machine && enrolled?.revoked === 0 && enrolled.publicKey === config.publicKey && [origin, options.localAgentOrigin].includes(config.url);
  }
  function resumeUnavailable(row: Session, config: ReturnType<typeof localMachine>, snapshot?: { machines: Map<string, Machine>; conversations: Set<string>; connectedMachines: Set<string>; brokers: Set<string>; descriptiveBrokers: Set<string>; names: Map<string, string> }) {
    if (!options.launchSessions) return 'Session launching is disabled on the coordinator.';
    const enrolled = snapshot ? snapshot.machines.get(row.machine) : machine(row.machine);
    if (enrolled?.revoked !== 0) return 'This machine is revoked or unavailable.';
    if (!launchIdentity.safeParse(row.localId).success) return 'This conversation ID cannot be resumed automatically.';
    const native = nativeIdentity(row.localId);
    if (snapshot ? snapshot.conversations.has(JSON.stringify([row.machine, row.localId])) : liveConversation(row)) return `This conversation already has a connected ${harnessLabel(native?.harness)} process.`;
    const local = snapshot ? options.localLaunchSessions !== false && !!config && config.machine === row.machine && enrolled.publicKey === config.publicKey && [origin, options.localAgentOrigin].includes(config.url) : localResume(row, config);
    const nativeBroker = native && !local ? resumeBroker(row) : undefined;
    if (native && !(local ? configuredHarnesses().includes(native.harness) : nativeBroker)) return `No launcher on this host is available for ${harnessLabel(native.harness)}. ${native.harness === 'gemini' ? 'Install Gemini CLI on the launcher PATH' : `Check the launcher's STARCHOIR_${native.harness.toUpperCase()}_BIN setting`} and connection.`;
    const saved = snapshot ? snapshot.names.get(JSON.stringify([row.machine, row.localId])) : (store.db.prepare('SELECT name FROM resume_tmux_names WHERE machine=? AND localId=?').get(row.machine, row.localId) as { name: string } | undefined)?.name;
    const requiresDescriptive = !!saved && saved !== resumeTmuxSession(row.machine, row.localId);
    if (!local && requiresDescriptive && !(native ? nativeBroker?.descriptiveTmux : snapshot ? snapshot.descriptiveBrokers.has(row.machine) : resumeBroker(row)?.descriptiveTmux)) return 'Update or reload the Pi launcher extension on this host before resuming this conversation.';
    if (local || (snapshot ? snapshot.brokers.has(row.machine) : resumeBroker(row))) return undefined;
    return (snapshot ? snapshot.connectedMachines.has(row.machine) : [...live.values()].some(entry => entry.machine === row.machine))
      ? 'No connected client can launch tmux. Reload a client with the current extension and enable session launching.'
      : 'No client is connected on this machine. Connect another Pi session to enable tmux resume.';
  }
  function launchTargets() {
    const config = currentLocalMachine();
    const targets = (store.db.prepare('SELECT id,label FROM machines WHERE revoked=0').all() as { id: string; label: string }[]).filter(row => {
      if (config?.machine === row.id && localResume({ machine: row.id } as Session, config)) return true;
      return [...live.values()].some(entry => entry.machine === row.id && entry.launchSessions && entry.ws.readyState === WebSocket.OPEN && Date.now() - entry.seen < liveWindow);
    });
    return options.launchSessions ? targets.map(target => {
      const harnesses = localResume({machine: target.id} as Session, config) ? configuredHarnesses() : nativeHarness.options.filter(kind => [...live.values()].some(entry => entry.machine === target.id && entry.launchSessions && entry.harnesses.includes(kind) && entry.ws.readyState === WebSocket.OPEN && Date.now() - entry.seen < liveWindow));
      return { ...target, ...(harnesses.length ? { harnesses } : {}), named: localResume({ machine: target.id } as Session, config) || [...live.values()].some(entry => entry.machine === target.id && entry.launchSessions && entry.namedLaunchSessions && entry.ws.readyState === WebSocket.OPEN && Date.now() - entry.seen < liveWindow), migration: [...live.values()].some(entry => entry.machine === target.id && entry.migration && entry.launchSessions && !!migrationEndpoint(entry.session)) }; }) : [];
  }
  function serviceConversationPredicate() {
    const services = new Set((store.db.prepare('SELECT machine,localId FROM service_conversations').all() as { machine: string; localId: string }[]).map(row => JSON.stringify([row.machine, row.localId])));
    const bridges = new Set((store.db.prepare('SELECT machine FROM linked_bridges').all() as { machine: string }[]).map(row => row.machine));
    return (row: Pick<Session, 'machine' | 'localId'>) => services.has(JSON.stringify([row.machine, row.localId])) || row.localId === 'coordinator-link' && bridges.has(row.machine) || row.localId === LAUNCHER_LOCAL_ID;
  }
  const enableSkip = store.db.prepare('INSERT OR IGNORE INTO agy_skip_approvals VALUES (?,?)');
  const skipLookup = store.db.prepare('SELECT 1 FROM agy_skip_approvals WHERE machine=? AND localId=?');
  // Offline rows are most of the table and change rarely; their parsed copy is reused until a
  // write touches an offline row. Connected rows are re-read on every call.
  let offlineSessions: { revision: number; rows: (Session & { parsed: Summary })[] } | undefined;
  function storedSessions() {
    const parse = (row: Session) => ({ ...row, parsed: JSON.parse(row.summary) as Summary });
    if (offlineSessions?.revision !== store.offlineSessionsRevision) {
      const revision = store.offlineSessionsRevision;
      offlineSessions = { revision, rows: (store.db.prepare("SELECT * FROM sessions WHERE status<>'online' ORDER BY lastSeen DESC").all() as unknown as Session[]).map(parse) };
    }
    const online = (store.db.prepare("SELECT * FROM sessions WHERE status='online' ORDER BY lastSeen DESC").all() as unknown as Session[]).map(parse);
    const merged: (Session & { parsed: Summary })[] = []; let index = 0;
    for (const row of offlineSessions.rows) { while (index < online.length && online[index].lastSeen >= row.lastSeen) merged.push(online[index++]); merged.push(row); }
    return merged.concat(online.slice(index));
  }
  function inventory() {
    const labelState = labels.snapshot(); const threadState = threads.snapshot();
    const now = Date.now();
    const local = currentLocalMachine();
    const isService = serviceConversationPredicate();
    const rows = storedSessions().filter(row => !isService(row));
    const persistedLineages = new Set((store.db.prepare('SELECT lineage FROM content_lineage').all() as { lineage: string }[]).map(row => row.lineage));
    const requestedSkips = new Set(store.db.prepare('SELECT machine,localId FROM agy_skip_approvals').all().map(row => JSON.stringify([row.machine, row.localId])));
    const recencies = recency.snapshot();
    const links = store.db.prepare('SELECT machine,destination,source FROM launch_handoffs WHERE destination IS NOT NULL').all() as { machine: string; destination: string; source: string }[];
    const handoffs = new Map(links.filter(link => !isService({ machine: link.machine, localId: link.source })).map(link => [JSON.stringify([link.machine, link.destination]), link.source]));
    const membership = workspaces.snapshot();
    const focusDone = new Map((store.db.prepare('SELECT machine,localId,at FROM focus_dismissals').all() as { machine: string; localId: string; at: number }[]).map(row => [JSON.stringify([row.machine, row.localId]), row.at]));
    const persistedTodos = workPulse.todosSnapshot();
    const reviews = workPulse.reviewsSnapshot();
    const suggestions = workPulse.suggestionsSnapshot();
    const offlineContent = new Map<string, ReturnType<LiveContentStore['meta']>>();
    const liveRows = store.db.prepare('SELECT id,machine,localId FROM sessions WHERE id=?');
    const snapshot = { machines: new Map((store.db.prepare('SELECT m.*,COALESCE(p.enabled,0) AS peers FROM machines m LEFT JOIN peer_machines p ON p.machine=m.id').all() as unknown as Machine[]).map(row => [row.id, row])), conversations: new Set<string>(), connectedMachines: new Set<string>(), brokers: new Set<string>(), descriptiveBrokers: new Set<string>(), names: new Map((store.db.prepare('SELECT machine,localId,name FROM resume_tmux_names').all() as { machine: string; localId: string; name: string }[]).map(row => [JSON.stringify([row.machine, row.localId]), row.name])) };
    for (const entry of live.values()) {
      snapshot.connectedMachines.add(entry.machine);
      const row = liveRows.get(entry.session) as { machine: string; localId: string } | undefined;
      if (row && row.machine === entry.machine) snapshot.conversations.add(JSON.stringify([row.machine, row.localId]));
      if (entry.resumeSessions && entry.ws.readyState === WebSocket.OPEN && now - entry.seen < liveWindow) { snapshot.brokers.add(entry.machine); if (entry.descriptiveTmux) snapshot.descriptiveBrokers.add(entry.machine); }
    }
    const modelLists: Record<string, string[]> = {};
    dispatcherConversation(); const conversationTags = systemTags.all();
    const sessions = rows.map(({ parsed, ...row }) => {
      let summary = parsed;
      const unavailable = resumeUnavailable(row, local, snapshot); const entry = live.get(row.id);
      const controllable = !!entry && entry.ws.readyState === WebSocket.OPEN && now - entry.seen < liveWindow && !snapshot.machines.get(row.machine)?.revoked;
      if (controllable && entry?.background) summary = { ...summary, background: entry.background };
      // Model lists repeat per session; the inventory carries one per machine and harness (from a live session) instead.
      if (summary.models) { const { models, ...rest } = summary; if (controllable) modelLists[`${row.machine}/${nativeIdentity(row.localId)?.harness ?? 'pi'}`] ??= models; summary = rest; }
      const lineage = JSON.stringify([row.machine, row.localId]);
      if (summary.focus && summary.focus.at <= (focusDone.get(lineage) ?? -1)) { const { focus: _done, ...rest } = summary; summary = rest; }
      if (!entry && !offlineContent.has(lineage)) offlineContent.set(lineage, persistedLineages.has(`${row.machine}/${row.localId}`) ? content.meta(row.id) : undefined);
      const tags = conversationTags.get(lineage);
      return {
      ...row, ...(tags ? { tags } : {}), ...(nativeIdentity(row.localId)?.harness === 'agy' ? { agySkip: { requested: requestedSkips.has(lineage), running: controllable ? entry?.agySkipRunning : undefined } } : {}), lastSeen: entry?.seen ?? row.lastSeen, summary, handoffFrom: handoffs.get(lineage), workspaceId: membership(row), orderAt: recencies.get(JSON.stringify([row.machine, summary.localId])) ?? summary.createdAt ?? 0, labelId: labelState.assignments.get(JSON.stringify([row.machine, row.localId])), thread: threadState.get(lineage),
      status: live.has(row.id) ? (now - live.get(row.id)!.seen >= liveWindow ? 'stale' : 'online') : 'offline',
      migration: !!options.launchSessions && !!entry?.migration && controllable, resumable: !unavailable, resumeUnavailable: unavailable, controllable, messageChannels: entry?.messageChannels ?? false, advancedControls: live.get(row.id)?.advancedControls ?? false, descriptiveTmux: live.get(row.id)?.descriptiveTmux ?? false, cancelTools: live.get(row.id)?.cancelTools ?? false, backgroundTools: live.get(row.id)?.backgroundTools ?? false, modelWhileBusy: live.get(row.id)?.modelWhileBusy ?? false, thinkingControls: live.get(row.id)?.thinkingControls ?? false, thinkingWhileBusy: live.get(row.id)?.thinkingWhileBusy ?? false, files: entry?.files ?? false, scratchpad: entry?.scratchpad ?? false, filePreviews: !!(entry?.files || entry?.localAgy), largeFileReads: !!(entry?.largeFileReads || entry?.localAgy), largeFiles: live.get(row.id)?.largeFiles ?? false, localFileFast: live.get(row.id)?.localVerified ?? false, uploadResume: live.get(row.id)?.uploadResume ?? false, folderApproval: !!(entry?.folderApproval || entry?.localAgy), tree: live.get(row.id)?.tree ?? false, wakeups: live.get(row.id)?.wakeups ?? false, branchSessions: !!options.launchSessions && (live.get(row.id)?.branchSessions ?? false), providerUsage: live.get(row.id)?.providerUsage ?? false, subagentSupport: live.get(row.id)?.subagents ?? false, subagents: subagents.meta(row.id, now), claudeBusyModes: entry?.claudeBusyModes || undefined, commandBytes: commandFrame(entry), humanBatch: entry?.humanBatch, turnRedirect: entry?.turnRedirect, bridgeReload: entry?.bridgeReload, lifecycle: live.get(row.id)?.lifecycle, slashCommands: live.get(row.id)?.slashCommands, navigation: live.get(row.id)?.navigation, activity: activity.get(row.id)?.rows ?? [], content: entry ? content.meta(row.id) : offlineContent.get(lineage), question: questions.get(row.id), todos: todos.get(row.id) ?? persistedTodos.get(lineage), review: reviews.get(lineage),
      };
    });
    const localLaunchTarget = { label: hostname(), ...(local && localResume({ machine: local.machine } as Session, local) ? { id: local.machine, ...(configuredHarnesses().length ? { harnesses: configuredHarnesses() } : {}), label: (store.db.prepare('SELECT label FROM machines WHERE id=?').get(local.machine) as { label: string }).label } : {}) };
    const pinnedState = pinned.read();
    const pins = store.db.prepare('SELECT machine,localId FROM pinned_sessions ORDER BY position').all() as { machine: string; localId: string }[];
    const threadResumeOffers = [...resumeOffers.values()].filter(offer => offer.state === 'waiting').map(offer => {
      const target = representative(offer.target); const sender = representative(offer.source);
      const name = (row?: Session) => row ? ((JSON.parse(row.summary) as Summary).name ?? 'Unnamed session').slice(0, 120) : 'Unnamed session';
      return { id: offer.id, session: target?.id ?? '', name: threads.get(offer.target)?.title ?? name(target), from: name(sender), excerpt: offer.message.text.slice(0, 200), dueAt: offer.dueAt };
    });
    const visible = new Set(sessions.map(row => `${row.machine}/${row.localId}`));
    return { fileChanges: fileChanges.filter(change => visible.has(`${change.machine}/${change.localId}`)).map(({ seq, machine, localId, path }) => ({ seq, machine, localId, path })), sessions, pins, mailVersion: agentMail?.version, dashboardRequests, threadResumeOffers, familyEnds: pendingFamilyEnds(), modelLists, workspaces: workspaces.list(), workspaceRules: workspaces.rules(), workspaceApprovalCount: workspaceApprovals.count + workflowApprovals.count, projectState: projects.state(), harnessSwitches: switches.inventory(), harnessHandoff: true, multipartUploads: true, sessionTemplates: true, commandReceipts: true, pinnedModels: pinnedState.models, pinnedModelsRevision: pinnedState.revision, labels: labelState.labels, labelsVersion: labelState.version, reloads: reloads.list(), wakeups: wakeups.active(), suggestions, localLaunchTarget, launchTargets: launchTargets(), launchSessions: options.launchSessions === true, localLaunchSessions: options.launchSessions === true && options.localLaunchSessions !== false, machines: store.db.prepare('SELECT m.id,m.label,m.revoked,COALESCE(p.enabled,0) AS peers FROM machines m LEFT JOIN peer_machines p ON p.machine=m.id').all(), commands: store.db.prepare('SELECT id,session,kind,created,status FROM commands ORDER BY created DESC LIMIT 100').all(), serverTime: now };
  }
  // Delta bases stay available for a minute so a slow client still receives a delta.
  const inventorySnapshots = new Map<string, { top: Record<string, unknown>; rows: Map<string, string>; bytes: number; at: number }>(); let inventorySnapshotBytes = 0;
  let latestInventoryRows = new Map<string, string>();
  let closing: Promise<void> | undefined;
  const sockets = new Set<Socket>();
  const server = createServer(async (req, res) => {
    if (closing) { res.writeHead(503, { Connection: 'close' }); res.end(); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-src ${origin}/api/html-preview https://bretto.org; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`);
    try {
      rate(req);
      const path = req.url;
      const agentRequest = (path === '/api/enroll' || path === '/api/agent/agy-launch-policy') && req.method === 'POST' && req.headers.origin === undefined;
      const voiceHost = req.headers.host === voice.host;
      if (voiceHost && path === '/api/voice/claim' && req.method === 'POST' && req.headers.origin === undefined) {
        const { request, signature } = z.object({ request: voiceRequest, signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/) }).strict().parse(await body(req, 4096));
        const payload = voicePayload(request);
        const expiry = voiceApprovals.get(payload);
        if (!expiry || expiry <= Date.now()) return json(res, 202, { state: 'waiting' });
        const key = createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: request.key } });
        if (!verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64url'))) throw new HttpError(403);
        const publicKey = key.export({ type: 'spki', format: 'pem' }).toString();
        if (store.count('machines') >= 100 || store.db.prepare('SELECT 1 FROM machines WHERE publicKey=?').get(publicKey)) throw new HttpError(409);
        const id = randomUUID();
        store.transaction(() => {
          store.db.prepare('INSERT INTO machines(id,label,publicKey,created) VALUES (?,?,?,?)').run(id, request.label, publicKey, Date.now());
          store.db.prepare('INSERT INTO voice_machines(machine) VALUES (?)').run(id);
        });
        voiceApprovals.delete(payload);
        return json(res, 201, { machine: id });
      }
      if (req.headers.host !== expectedHost && !(agentRequest && (req.headers.host === localAgentHost && localAgentHost !== undefined || voiceHost && path === '/api/agent/agy-launch-policy'))) throw new HttpError(403);
      if (path === '/api/agent/agy-launch-policy' && req.method === 'POST') {
        if (req.headers.origin !== undefined) throw new HttpError(403);
        const { signature, ...lookup } = agyPolicyRequest.parse(await body(req));
        const enrolled = machine(lookup.machine);
        if (!enrolled || enrolled.revoked || Math.abs(Date.now() - lookup.at) > 60_000 || !verify(null, agyPolicyPayload(lookup), enrolled.publicKey, Buffer.from(signature, 'base64'))) throw new HttpError(403);
        return json(res, 200, { ...lookup, enabled: !!skipLookup.get(lookup.machine, lookup.localId) });
      }
      if (path === '/api/enroll' && req.method === 'POST') {
        // Agents have no Origin, including no empty Origin header. Browser enrollment is forbidden.
        if (req.headers.origin !== undefined) throw new HttpError(403);
        const data = enrollment.parse(await body(req));
        const key = createPublicKey(data.publicKey);
        if (key.asymmetricKeyType !== 'ed25519') throw new HttpError(400);
        return json(res, 201, { machine: store.enroll(data.token, data.label, data.publicKey) });
      }
      const ingest = req.method === 'POST' ? CHANNEL_INGEST.exec(path ?? '') : null;
      if (ingest) {
        // Webhook sources authenticate with their channel token and never send an Origin.
        const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '')?.[1];
        if (req.headers.origin !== undefined || !token) throw new HttpError(401, 'A channel source token is required.');
        try { const accept = channels.admit(ingest[1], token); return json(res, 202, accept(await body(req, MAX_COMMAND_FRAME))); }
        catch (error) { if (error instanceof ChannelError) throw new HttpError(error.status, error.message); throw error; }
      }
      if (path?.startsWith('/api/')) {
        const asset = path.startsWith(ASSET) && req.method === 'GET';
        const doc = path.startsWith(DOC) && req.method === 'GET';
        const dest = req.headers['sec-fetch-dest']; const site = req.headers['sec-fetch-site'];
        // A sibling navigation starts at an opaque origin. A constant landing page
        // can navigate from this site with its Strict cookie; it never reads a file.
        if (doc && site === 'cross-site' && dest === 'document' && req.headers['sec-fetch-mode'] === 'navigate') {
          res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
          res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<!doctype html><meta http-equiv="refresh" content="0"><a href="">Continue to preview</a>'); return;
        }
        if (asset) {
          if (req.headers.origin && req.headers.origin !== 'null') throw new HttpError(403);
        } else {
          if (req.headers.origin !== origin && !(req.method === 'GET' && !req.headers.origin)) throw new HttpError(403);
          if (site && site !== 'same-origin' && !(site === 'none' && req.method === 'GET' && (doc || path.startsWith('/api/download?') || path.startsWith('/api/html-preview?') || path.startsWith('/api/html-file?')))) throw new HttpError(403);
        }
        if (path === '/api/login' && req.method === 'POST') {
          const { token, remember = false } = z.object({ token: z.string().length(64), remember: z.boolean().optional() }).strict().parse(await body(req));
          if (!timingSafeEqual(Buffer.from(hash(token)), Buffer.from(adminHash))) throw new HttpError(401);
          store.db.prepare('DELETE FROM browser_sessions WHERE expires<?').run(Date.now());
          // Bounded table: the login closest to expiry makes room, so remembered logins cannot lock the administrator out.
          if ((store.db.prepare('SELECT count(*) AS n FROM browser_sessions').get() as { n: number }).n >= 128) store.db.exec('DELETE FROM browser_sessions WHERE hash=(SELECT hash FROM browser_sessions ORDER BY expires LIMIT 1)');
          const value = secret(); const ttl = remember ? 30 * 86400_000 : sessionTtl;
          store.db.prepare('INSERT INTO browser_sessions VALUES (?,?)').run(hash(value), Date.now() + ttl);
          res.setHeader('Set-Cookie', `__Host-starchoir=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${ttl / 1000}`);
          return json(res, 200, { ok: true });
        }
        if (path === '/api/logout' && req.method === 'POST') {
          requirePermission(req, 'view');
          push.unsubscribe(browserId(req)); htmlPreviews.revoke(browserId(req));
          for (const [id, scope] of assetScopes) if (scope.owner === browserId(req)) assetScopes.delete(id);
          const token = sessionCookie(req);
          if (token) store.db.prepare('DELETE FROM browser_sessions WHERE hash=?').run(hash(token));
          res.setHeader('Set-Cookie', ['__Host-starchoir=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0', '__Host-conning=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0', '__Host-pi_remote=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0']);
          return json(res, 200, { ok: true });
        }
        if (path === '/api/html-preview' && req.method === 'POST') {
          requirePermission(req, 'view'); if (htmlPreviewPending >= 4) throw new HttpError(429); htmlPreviewPending++;
          try { const data = z.object({ html: z.string().max(HTML_PREVIEW_BYTES), mode: z.enum(['static', 'interactive']).default('static') }).strict().parse(await body(req, HTML_PREVIEW_BYTES * 2 + 4096)); let id: string; try { id = htmlPreviews.create(browserId(req), data.html, data.mode); } catch { throw new HttpError(400); } return json(res, 200, { id }); } finally { htmlPreviewPending--; }
        }
        if (path === '/api/html-preview/delete' && req.method === 'POST') {
          requirePermission(req, 'view'); const data = z.object({ id: z.string().uuid() }).strict().parse(await body(req)); htmlPreviews.delete(browserId(req), data.id); return json(res, 200, { ok: true });
        }
        if (path?.startsWith('/api/html-preview?') && req.method === 'GET') {
          requirePermission(req, 'view'); const params = new URL(path, origin).searchParams; const ids = params.getAll('id'); if (ids.length !== 1 || [...params.keys()].some(key => key !== 'id')) throw new HttpError(400); const id = z.string().uuid().parse(ids[0]); const preview = htmlPreviews.document(browserId(req), id); if (!preview) throw new HttpError(404);
          const interactive = preview.mode === 'interactive';
          if (interactive && req.headers['sec-fetch-dest'] && req.headers['sec-fetch-dest'] !== 'document') throw new HttpError(403);
          res.setHeader('Content-Security-Policy', interactive ? HTML_INTERACTIVE_CSP : HTML_PREVIEW_CSP); res.setHeader('X-Frame-Options', interactive ? 'DENY' : 'SAMEORIGIN'); res.setHeader('Cross-Origin-Opener-Policy', 'same-origin'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('Cross-Origin-Resource-Policy', 'same-origin'); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(preview.html); return;
        }
        if (path === '/api/linked-sessions' && req.method === 'GET') {
          requirePermission(req, 'view');
          const bridges = [...live.values()].filter(entry => entry.linkedSessions && entry.peers && !!machine(entry.machine)?.peers && !machine(entry.machine)?.revoked && !!(store.db.prepare('SELECT enabled FROM linked_bridges WHERE machine=?').get(entry.machine) as { enabled: number } | undefined)?.enabled).slice(0, 8);
          const results = await Promise.all(bridges.map(async entry => { const row = store.db.prepare('SELECT localId FROM sessions WHERE id=?').get(entry.session) as { localId: string }; let cached = linkedCache.get(entry.session); if (!cached || cached.until <= Date.now()) { cached = { until: Date.now() + 10_000, result: linked.request({ session: entry.session, runtime: entry.runtime, localId: row.localId, ws: entry.ws }, 0) }; linkedCache.set(entry.session, cached); } const result = await cached.result; const approved = store.db.prepare('SELECT origin FROM linked_bridges WHERE machine=? AND enabled=1').get(entry.machine) as { origin: string } | undefined; return live.get(entry.session) === entry && !!machine(entry.machine)?.peers && !machine(entry.machine)?.revoked && result?.origin === approved?.origin ? result : null; }));
          return json(res, 200, { links: results.filter(Boolean), unavailable: results.filter(value => !value).length });
        }
        if (path === '/api/conversation-records' && req.method === 'POST') {
          requirePermission(req, 'view');
          const { session } = z.object({ session: z.string().min(1).max(400) }).strict().parse(await body(req));
          const result = records.apply(session, { action: 'list' });
          return json(res, result.kind === 'error' ? 404 : 200, result);
        }
        if (path === '/api/service-conversation' && req.method === 'POST') {
          requirePermission(req, 'admin'); const data = z.object({ machine: z.string().uuid(), localId: z.string().min(1).max(128), hidden: z.boolean() }).strict().parse(await body(req));
          if (!machine(data.machine) || machine(data.machine)!.revoked) throw new HttpError(404);
          if (data.hidden) store.db.prepare('INSERT OR IGNORE INTO service_conversations VALUES (?,?)').run(data.machine, data.localId); else store.db.prepare('DELETE FROM service_conversations WHERE machine=? AND localId=?').run(data.machine, data.localId);
          return json(res, 200, { hidden: data.hidden });
        }
        if (path === '/api/linked-bridge' && req.method === 'POST') {
          requirePermission(req, 'admin'); const data = z.object({ machine: z.string().uuid(), enabled: z.boolean(), origin: z.string().url().max(512).refine(value => { try { const url = new URL(value); return url.protocol === 'https:' && url.origin === value && !url.username && !url.password; } catch { return false; } }) }).strict().parse(await body(req));
          if (!machine(data.machine) || machine(data.machine)!.revoked) throw new HttpError(404);
          store.db.prepare('INSERT INTO linked_bridges VALUES (?,?,?) ON CONFLICT(machine) DO UPDATE SET enabled=excluded.enabled,origin=excluded.origin').run(data.machine, Number(data.enabled), data.origin); return json(res, 200, { enabled: data.enabled });
        }
        if (path === '/api/focus/done' && req.method === 'POST') {
          requirePermission(req, 'control');
          const data = z.object({ session: z.string().min(1).max(1024) }).strict().parse(await body(req));
          const row = store.db.prepare('SELECT machine,localId,summary FROM sessions WHERE id=?').get(data.session) as { machine: string; localId: string; summary: string } | undefined; if (!row) throw new HttpError(404);
          const summary = JSON.parse(row.summary) as Summary;
          const at = summary.focus?.at; if (at === undefined) throw new HttpError(409);
          store.db.prepare('INSERT INTO focus_dismissals VALUES (?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET at=excluded.at').run(row.machine, row.localId, at);
          workPulse.reconcileFocus(row.machine, row.localId, summary.focus, summary.state);
          return json(res, 200, inventory());
        }
        if (path === '/api/session/review' && req.method === 'POST') {
          requirePermission(req, 'control');
          const data = reviewSessionRequest.parse(await body(req));
          const review = workPulse.markReviewed(data.machine, data.localId, data.reviewedAt);
          return json(res, 200, { ok: true, review });
        }
        if (path === '/api/work/suggestion' && req.method === 'POST') {
          requirePermission(req, 'control');
          const data = suggestionMutation.parse(await body(req));
          if (data.action === 'dismiss') workPulse.dismissSuggestion(data.id);
          return json(res, 200, inventory());
        }
        if (path === '/api/session/delete' && req.method === 'POST') {
          requirePermission(req, 'admin');
          const data = z.object({ session: z.string().min(1).max(1024) }).strict().parse(await body(req));
          let removed: string[];
          const doomed = store.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(data.session) as { machine: string; localId: string } | undefined;
          try { archiveIndex.flush(); removed = deleteConversation(store, data.session, id => live.has(id)); }
          catch (error) { if (error instanceof DeleteConversationError) throw new HttpError(error.status); throw error; }
          if (doomed) threads.forget(doomed);
          for (const id of removed) { activity.delete(id); questions.delete(id); todos.delete(id); models.delete(id); subagents.delete(id); }
          return json(res, 200, inventory());
        }
        if (path === '/api/claude-login' && req.method === 'POST') {
          requirePermission(req,'admin');
          if (!options.launchSessions) throw new HttpError(403);
          const {machine:target, launcher, operation} = z.object({machine:z.string().uuid(), launcher:z.string().uuid().optional(), operation:claudeLoginOperation}).strict().parse(await body(req,4096));
          requirePermission(req,'admin'); // A slow request body can outlive the login.
          if (machine(target)?.revoked !== 0 || ('job' in operation && !launcher)) throw new HttpError(409);
          const owner = hash(`claude-login/${target}/${browserId(req)}`);
          const respond = (bound:string|undefined, result:ClaudeLoginResult) => {
            requirePermission(req,'admin');
            if (machine(target)?.revoked !== 0) throw new HttpError(409);
            return json(res,200,{launcher:bound,result});
          };
          if (localResume({machine:target} as Session,currentLocalMachine())) {
            if (launcher && launcher !== localLauncherId) throw new HttpError(409);
            return respond(localLauncherId,await localClaudeLogin.request(owner,operation));
          }
          const agent = [...live.values()].find(e => e.machine === target && e.launchSessions && e.claudeLogin && (!launcher || e.claudeLogin === launcher) && e.ws.readyState === WebSocket.OPEN && Date.now()-e.seen < liveWindow);
          if (!agent) return json(res,200,{result:{state:launcher ? 'unavailable' : 'disabled'}});
          const row = store.db.prepare('SELECT localId FROM sessions WHERE id=?').get(agent.session) as {localId:string};
          return respond(agent.claudeLogin,await claudeRelay.request(agent.ws,agent.runtime,row.localId,owner,operation));
        }
        if (path === '/api/provider-login' && req.method === 'POST') {
          requirePermission(req,'admin');
          const {machine:target, launcher, operation} = z.object({machine:z.string().uuid().optional(),launcher:z.string().uuid().optional(),operation:loginOperation}).strict().parse(await body(req,8192));
          const checkTarget = () => {
            requirePermission(req,'admin');
            if (target && (!options.launchSessions || machine(target)?.revoked !== 0)) throw new HttpError(409);
          };
          checkTarget();
          if ('job' in operation && !launcher) throw new HttpError(409);
          const owner = hash(`provider-login/${target ?? 'coordinator'}/${browserId(req)}`);
          let bound:string = localLauncherId, result:LoginResult;
          if (!target || localResume({machine:target} as Session,currentLocalMachine())) {
            if (launcher && launcher !== bound) throw new HttpError(409);
            result = await providerLogin.request(owner,operation,!target);
          } else {
            const entry = [...live.values()].find(e => e.machine === target && e.launchSessions && e.providerLogin && (!launcher || e.providerLogin === launcher) && e.ws.readyState === WebSocket.OPEN && Date.now()-e.seen < liveWindow);
            if (!entry?.providerLogin) return json(res,200,{result:{state:'unavailable'}});
            bound = entry.providerLogin;
            const row = store.db.prepare('SELECT localId FROM sessions WHERE id=?').get(entry.session) as {localId:string};
            // Agents from before API-key support would reject these operations; they get Pi's OAuth logins only.
            if (!entry.providerKeys && KEY_ACTIONS.includes(operation.action)) return json(res,200,{launcher:bound,result:{state:'unavailable'}});
            const relayed = !entry.providerKeys && operation.action === 'inventory' ? {action:'inventory' as const} : operation;
            result = await providerRelay.request(entry.ws,entry.runtime,row.localId,owner,relayed);
          }
          checkTarget();
          return json(res,200,{launcher:bound,result});
        }
        if (agentMail && path === '/api/agent-mail/session' && req.method === 'POST') {
          requirePermission(req, 'admin');
          const data = z.object({ session: z.string(), operation: sessionMailChange }).strict().parse(await body(req));
          requirePermission(req, 'admin');
          const source = mailSession(data.session);
          if (!source) throw new HttpError(404);
          const active = live.get(data.session);
          if (data.operation.action === 'grant' && data.operation.duration === 'run' && !active?.mailTools) throw new HttpError(409);
          res.setHeader('Cache-Control', 'no-store');
          const config = await agentMail.configure(source, data.operation).catch(() => { throw new HttpError(503); });
          return json(res, 200, { ...config, connected: !!active?.mailTools });
        }
        if (agentMail && (((path === '/api/agent-mail' || path === '/api/agent-mail/queue') && req.method === 'GET') || (req.method === 'POST' && (path === '/api/agent-mail/preview' || path === '/api/agent-mail/decide')))) {
          requirePermission(req, 'admin');
          const input = req.method === 'POST' ? await body(req) : undefined;
          requirePermission(req, 'admin');
          const action = path === '/api/agent-mail' ? 'inbox' : path === '/api/agent-mail/queue' ? 'queue' : path === '/api/agent-mail/preview' ? 'preview' : 'decide';
          const [status, response] = await agentMail.handle(action, browserId(req), input);
          res.setHeader('Cache-Control', 'no-store');
          return json(res, status, response);
        }
        if (path === '/api/push' && req.method === 'GET') { requirePermission(req, 'view'); return json(res, 200, push.config(browserId(req))); }
        if (path === '/api/push/restore' && req.method === 'POST') { requirePermission(req, 'admin'); const data = z.object({ subscription: z.unknown() }).strict().parse(await body(req)); return json(res, 200, push.restore(browserId(req), data.subscription)); }
        if (path === '/api/push/subscribe' && req.method === 'POST') {
          requirePermission(req, 'admin');
          const data = z.object({ subscription: z.unknown(), privacy: z.enum(['generic', 'name', 'preview']), finished: z.boolean().optional(), channels: z.boolean().optional(), mail: z.boolean().optional() }).strict().parse(await body(req));
          push.subscribe(browserId(req), data.subscription, data.privacy, data.finished, data.channels, data.mail); return json(res, 200, { ok: true });
        }
        if (path === '/api/push/unsubscribe' && req.method === 'POST') { requirePermission(req, 'admin'); const data = z.object({ endpoint: z.string().max(2048).optional() }).strict().parse(await body(req)); push.unsubscribe(browserId(req), data.endpoint); return json(res, 200, { ok: true }); }
        if (path === '/api/dashboard-requests/done' && req.method === 'POST') { requirePermission(req, 'admin'); const { id } = z.object({ id: z.string().uuid() }).strict().parse(await body(req)); const index = dashboardRequests.findIndex(item => item.id === id); if (index >= 0) dashboardRequests.splice(index, 1); return json(res, 200, { ok: index >= 0 }); }
        if (path === '/api/client-report' && req.method === 'POST') {
          requirePermission(req, 'view');
          const data = z.object({ kind: z.literal('unclean-exit'), ago: z.number().int().min(0).max(600), typing: z.boolean(), heapUsedMb: z.number().int().min(0).max(65_536).optional(), heapLimitMb: z.number().int().min(0).max(65_536).optional(), nodes: z.number().int().min(0).max(10_000_000), path: z.string().max(200), error: z.string().max(200).optional() }).strict().parse(await body(req, 4096));
          // The browser's own words about how it died: kept in the log, never in the database.
          console.warn(`client-report ${JSON.stringify({ ...data, browser: browserId(req).slice(0, 8), agent: String(req.headers['user-agent'] ?? '').slice(0, 120) })}`);
          return json(res, 200, { ok: true });
        }
        if (path === '/api/presence' && req.method === 'POST') { requirePermission(req, 'view'); const data = z.object({ focused: z.boolean() }).strict().parse(await body(req)); push.presence(browserId(req), data.focused); return json(res, 200, { ok: true }); }
        if (path === '/api/push/test' && req.method === 'POST') { requirePermission(req, 'admin'); await body(req); push.notify({ key: `test/${browserId(req)}/${randomUUID()}`, session: '', name: 'Starchoir', browser: browserId(req), question: 'Push notifications are enabled on this browser.', current: () => true }); return json(res, 202, { ok: true }); }
        if (path === '/api/open-launch' && req.method === 'POST') {
          requirePermission(req, 'control');
          const {session} = z.object({session:z.string().max(400)}).strict().parse(await body(req));
          const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(session) as Session | undefined;
          if (!row) throw new HttpError(404);
          const summary = JSON.parse(row.summary) as Summary;
          if (!summary.launchId) throw new HttpError(409);
          recency.sent(row.machine,summary);
          return json(res,200,{ok:true});
        }
        // The browser already holds the file bytes from the session; this only renders them as PDF.
        if (path.startsWith('/api/convert-document?') && req.method === 'POST') {
          requirePermission(req, 'control');
          const name = z.string().min(1).max(400).parse(new URL(path, origin).searchParams.get('name'));
          if (req.headers['content-type'] !== 'application/octet-stream') throw new HttpError(415);
          let size = 0; const chunks: Buffer[] = [];
          for await (const chunk of req) { size += chunk.length; if (size > 16 * 1024 * 1024) throw new HttpError(413); chunks.push(chunk); }
          let pdf: Buffer;
          try { pdf = await converter.convert(Buffer.concat(chunks), name); }
          catch (error) { if (error instanceof ConvertError) throw new HttpError(error.status, error.message); throw error; }
          res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': pdf.length, 'Cache-Control': 'no-store' }); res.end(pdf); return;
        }
        // The dashboard reports a sent message once the user leaves that session, so the sidebar doesn't reorder mid-work.
        if (path === '/api/session-touch' && req.method === 'POST') {
          requirePermission(req, 'control');
          const {session} = z.object({session:z.string().max(400)}).strict().parse(await body(req));
          const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(session) as Session | undefined;
          if (!row) throw new HttpError(404);
          recency.sent(row.machine, JSON.parse(row.summary) as Summary);
          return json(res,200,{ok:true});
        }
        if (path === '/api/inventory' && req.method === 'GET') {
          requirePermission(req, 'view'); lastDashboardPoll = Date.now(); const data = inventory();
          const compact = req.headers['x-pi-inventory-delta'] === '2'; const deltas = compact || req.headers['x-pi-inventory-delta'] === '1';
          if (compact) res.setHeader('X-Pi-Inventory-Freshness', '1');
          // Each row is serialized once; the ETag, body and delta all reuse those strings.
          const { sessions, ...rest } = data;
          const rowJson = sessions.map(row => { const json = JSON.stringify(row); const previous = latestInventoryRows.get(row.id); return previous === json ? previous : json; });
          const stableRows = sessions.map((row, index) => [row.id, row.status === 'online' || compact && row.subagents && typeof row.subagents === 'object'
            ? JSON.stringify({ ...row, lastSeen: inventoryCompared('lastSeen', row as unknown as InventoryDocument['sessions'][number]), ...(compact ? { subagents: inventoryCompared('subagents', row as unknown as InventoryDocument['sessions'][number], true) } : {}) })
            : rowJson[index]] as const).sort((a, b) => a[0].localeCompare(b[0]));
          const etag = `"inventory${compact ? '2' : ''}-${hash(`${JSON.stringify({ ...rest, serverTime: 0 })}\n${stableRows.map(row => row[1]).join('\n')}`)}"`; res.setHeader('ETag', etag); res.setHeader('X-Starchoir-Build', webBuild()); res.setHeader('X-Server-Time', String(data.serverTime));
          if (req.headers['if-none-match'] === etag) { res.writeHead(304); res.end(); return; }
          const restJson = JSON.stringify(rest);
          // Size the fallback without joining thousands of rows for a small delta.
          const fullLength = '{"sessions":[]}'.length + rowJson.reduce((n, row) => n + row.length, 0) + Math.max(0, rowJson.length - 1) + (restJson.length > 2 ? restJson.length - 1 : 0);
          const rows = new Map(sessions.map((row, index) => [row.id, rowJson[index]])); const top = deltas ? JSON.parse(restJson) as Record<string, unknown> : {};
          const base = req.headers['if-none-match']; const previous = typeof base === 'string' && deltas ? inventorySnapshots.get(base) : undefined;
          if (deltas && !inventorySnapshots.has(etag) && fullLength <= 12 * 1024 * 1024) {
            // Rows unchanged since the previous poll share their string, so only new rows count.
            const bytes = restJson.length + rowJson.reduce((sum, json, index) => sum + (latestInventoryRows.get(sessions[index].id) === json ? 0 : json.length), 0);
            inventorySnapshots.set(etag, { top, rows, bytes, at: Date.now() }); inventorySnapshotBytes += bytes;
            for (const [key, snapshot] of inventorySnapshots) {
              if (inventorySnapshots.size <= 1 || Date.now() - snapshot.at <= 60_000 && inventorySnapshotBytes <= 24 * 1024 * 1024) break;
              inventorySnapshotBytes -= snapshot.bytes; inventorySnapshots.delete(key);
            }
          }
          latestInventoryRows = rows;
          if (previous && typeof base === 'string') {
            // Identical rows cannot contribute to a delta, so only differing rows are parsed and compared.
            const oldRows = [...previous.rows].filter(([id, json]) => rows.get(id) !== json).map(([, json]) => JSON.parse(json));
            const nextRows = rowJson.filter((json, index) => previous.rows.get(sessions[index].id) !== json).map(json => JSON.parse(json));
            const delta = inventoryDelta(base, { ...previous.top, sessions: oldRows }, { ...top, sessions: nextRows }, compact); const encoded = JSON.stringify(delta);
            if (encoded.length < fullLength * 0.8) { res.setHeader('X-Pi-Inventory-Delta', compact ? '2' : '1'); return json(res, 200, delta, encoded); }
          }
          return json(res, 200, data, `{"sessions":[${rowJson.join(',')}]${restJson.length > 2 ? ',' + restJson.slice(1) : '}'}`);
        }
        if (path === '/api/pinned-models' && req.method === 'POST') {
          requirePermission(req, 'admin');
          try { return json(res, 200, pinned.mutate(await body(req))); }
          catch (error) { if (error instanceof PinnedModelError) return json(res, error.status, { status: error.message }); throw error; }
        }
        if (path === '/api/bretto' && req.method === 'POST') {
          requirePermission(req, 'admin');
          const data = brettoConfigMutation.parse(await body(req));
          if (data.action === 'disconnect') { projects.clearBretto(); return json(res, 200, { ok: true, state: projects.state() }); }
          if (data.action === 'connect') {
            const token = data.token ?? projects.brettoConfig().token; if (!token) throw new HttpError(400);
            try { const board = await bretto.verify(data.boardUrl, token); projects.setBrettoConfig(token, board.boardId, board.boardUrl); return json(res, 200, { ok: true, state: projects.state() }); }
            catch (error) { return json(res, 200, { ok: false, error: (error as Error).message, state: projects.state() }); }
          }
          try { const result = await bretto.sync(); return json(res, 200, { ok: true, ...result, state: projects.state() }); }
          catch (error) { const message = (error as Error).message; projects.setSyncResult(0, 0, message); return json(res, 200, { ok: false, error: message, state: projects.state() }); }
        }
        if (path === '/api/workspaces' && req.method === 'POST') {
          requirePermission(req, 'admin'); const data = workspaceMutation.parse(await body(req));
          if (data.action === 'create') {
            const created = workspaces.create(data.name);
            if (!created) throw new HttpError(409);
            return json(res, 200, { created, workspaces: workspaces.list(), workspaceRules: workspaces.rules() });
          }
          if (data.action === 'set_access') {
            if (!workspaces.has(data.source) || data.target !== '*' && !workspaces.has(data.target)) throw new HttpError(404);
            workspaces.setAccess(data.source, data.target, data.access);
            workspaceApprovals.invalidate(pending => pending.from.workspaceId === data.source && (data.target === '*' || pending.to.workspaceId === data.target));
          } else if (data.action === 'set_crosstalk') {
            if (!workspaces.has(data.workspaceId)) throw new HttpError(404);
            if (workspaces.setCrosstalk(data.workspaceId, data.enabled)) workspaceApprovals.invalidate(pending => pending.from.workspaceId === data.workspaceId || pending.to.workspaceId === data.workspaceId);
          } else {
            const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(data.session) as unknown as Session | undefined;
            if (!row || !workspaces.has(data.workspaceId) || serviceConversationPredicate()(row)) throw new HttpError(404);
            if (workspaces.get(row) !== data.previous) throw new HttpError(409);
            if (data.previous !== data.workspaceId) {
              workspaces.assign(row, data.workspaceId);
              refreshProfiles();
              const ids = new Set(store.db.prepare('SELECT id FROM sessions WHERE machine=? AND localId=?').all(row.machine, row.localId).map(value => value.id));
              workspaceApprovals.invalidate(pending => ids.has(pending.from.session) || ids.has(pending.to.session));
            }
          }
          return json(res, 200, { workspaces: workspaces.list(), workspaceRules: workspaces.rules() });
        }
        if (path === '/api/workspace-approvals' && req.method === 'GET') {
          requirePermission(req, 'admin'); return json(res, 200, { approvals: [...workspaceApprovals.list(), ...workflowApprovals.list()] });
        }
        if (path === '/api/family-ends' && req.method === 'POST') {
          const user = requirePermission(req, 'control'); const data = z.object({ id: z.string().uuid(), action: z.enum(['force', 'keep']) }).strict().parse(await body(req));
          const end = [...familyEnds.values()].find(item => item.id === data.id); if (!end) throw new HttpError(409);
          dropFamilyEnd(end);
          const parent = data.action === 'force' ? representative(end) : undefined;
          if (data.action === 'keep' && threads.get(end)?.endArchive === end.id) threads.cancelTrackedEnd(end);
          return json(res, 200, { ok: true, ...(parent ? endFamily(parent, user.id, true, end.id) : {}) });
        }
        if (path === '/api/thread-resume-offers' && req.method === 'POST') {
          requirePermission(req, 'admin'); const data = z.object({ id: z.string().uuid(), resume: z.boolean() }).strict().parse(await body(req));
          const offer = [...resumeOffers.values()].find(item => item.id === data.id && item.state === 'waiting'); if (!offer) throw new HttpError(409);
          if (data.resume) { offer.dueAt = Date.now(); saveOffer(offer); advanceResumeOffers(); } else finishOffer(offer, 'rejected');
          return json(res, 200, { ok: true });
        }
        if (path === '/api/workspace-approvals' && req.method === 'POST') {
          requirePermission(req, 'admin'); const data = workspaceDecision.parse(await body(req));
          if (workflowApprovals.lookup(data.id)?.pending) return json(res, 200, { result: workflowApprovals.decide(data.id, data.approve) });
          if (!workspaceApprovals.lookup(data.id)?.pending) throw new HttpError(409);
          const result = workspaceApprovals.decide(data.id, data.approve, data.scope);
          return json(res, 200, { result });
        }
        // Pinned conversations keep the order the user gives them; the dashboard sends the whole list.
        if (path === '/api/pins' && req.method === 'POST') {
          requirePermission(req, 'control');
          const { pins } = z.object({ pins: z.array(z.object({ machine: z.string().min(1).max(100), localId: z.string().min(1).max(300) }).strict()).max(200) }).strict().parse(await body(req));
          store.transaction(() => { store.db.prepare('DELETE FROM pinned_sessions').run(); const insert = store.db.prepare('INSERT OR IGNORE INTO pinned_sessions VALUES (?,?,?)'); pins.forEach((pin, index) => insert.run(pin.machine, pin.localId, index)); });
          return json(res, 200, { pins: store.db.prepare('SELECT machine,localId FROM pinned_sessions ORDER BY position').all() });
        }
        if (path === '/api/projects' && req.method === 'GET') {
          requirePermission(req, 'view'); return json(res, 200, projects.state());
        }
        if (path === '/api/projects' && req.method === 'POST') {
          requirePermission(req, 'admin');
          const data = projectMutation.parse(await body(req));
          if (data.action === 'sync') throw new HttpError(409);
          const result = projects.mutate(data);
          refreshProfiles();
          return json(res, 200, { ...result, ...projects.state() });
        }
        if (path?.startsWith('/api/channels') && await channelApi(channels, req, res, { permit: permission => requirePermission(req, permission), read: limit => body(req, limit), json })) return;
        if (path === '/api/links' && await linkApi(links, req, res, { permit: permission => requirePermission(req, permission), read: limit => body(req, limit), json })) return;
        if (path?.startsWith('/api/workflows') && await workflowApi(workflows, req, res, { permit: permission => requirePermission(req, permission), read: limit => body(req, limit), json })) return;
        if (path === '/api/session-templates' && req.method === 'GET') { requirePermission(req, 'view'); return json(res, 200, { templates: templates.list() }); }
        if (path === '/api/session-templates' && req.method === 'POST') {
          requirePermission(req, 'admin');
          try { return json(res, 200, { templates: templates.mutate(await body(req)) }); }
          catch (error) { if (error instanceof SessionTemplateError) return json(res, error.status, { status: error.message }); throw error; }
        }
        if (path === '/api/labels' && req.method === 'POST') {
          requirePermission(req, 'admin');
          try { labels.mutate(await body(req)); }
          catch (error) { if (error instanceof SessionLabelError) return json(res, error.status, { status: error.message }); throw error; }
          const state = labels.snapshot();
          return json(res, 200, { labels: state.labels, labelsVersion: state.version, assignments: [...state.assignments].map(([key, label]) => { const [machine, localId] = JSON.parse(key) as [string, string]; return { machine, localId, label }; }) });
        }
        if (path === '/api/usage-overview' && req.method === 'GET') {
          requirePermission(req, 'view'); return json(res, 200, usageHistory.overview());
        }
        if (path === '/api/provider-usage' && req.method === 'POST') {
          requirePermission(req, 'view'); const data = z.object({ session: z.string().min(1).max(400), refresh: z.boolean().optional() }).strict().parse(await body(req));
          const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(data.session) as unknown as Session | undefined; if (!row) throw new HttpError(404);
          const entry = live.get(row.id); if (!entry?.providerUsage || !canControl(row, Date.now())) return json(res, 200, { usage: null });
          const { selected, usage, provider } = await readUsage(row, entry, !!data.refresh); if (!provider) return json(res, 200, { usage: null });
          const current = store.db.prepare('SELECT summary FROM sessions WHERE id=?').get(row.id) as { summary: string } | undefined;
          if (live.get(row.id) !== entry || !current || (JSON.parse(current.summary) as Summary).model !== selected) throw new HttpError(409);
          return json(res, 200, { usage, history: usageHistory.view(provider, row.machine, row.localId) ?? null });
        }
        if (path === '/api/session-files' && req.method === 'POST') {
          requirePermission(req, 'view'); const data = z.object({ session: z.string().min(1).max(400), offset: z.number().int().nonnegative().safe().optional() }).strict().parse(await body(req));
          const row = store.db.prepare('SELECT machine,localId,summary FROM sessions WHERE id=?').get(data.session) as { machine: string; localId: string; summary: string } | undefined; if (!row) throw new HttpError(404);
          // Older history the archive has not seen yet is fetched in the background; the next refresh includes it.
          const entry = live.get(data.session); if (entry && content.meta(data.session)?.mode === 'live') backfillArchive(data.session, entry);
          archiveIndex.flush();
          return json(res, 200, writtenFiles.page(row.machine, row.localId, (JSON.parse(row.summary) as Summary).cwd, data.offset ?? 0));
        }
        if (path === '/api/subagents' && req.method === 'POST') {
          requirePermission(req, 'view'); const data = z.object({ session: z.string().min(1).max(400) }).strict().parse(await body(req));
          const entry = live.get(data.session); if (!entry?.subagents || content.meta(data.session)?.mode !== 'live') return json(res, 200, { available: false });
          return json(res, 200, subagents.view(data.session));
        }
        if (path === '/api/history' && req.method === 'POST') {
          requirePermission(req, 'view');
          const data = z.object({ session: z.string().min(1).max(400), before: entryId.nullable(), compact: z.boolean().optional() }).strict().parse(await body(req));
          const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(data.session) as unknown as Session | undefined;
          if (!row) throw new HttpError(404);
          const entry = live.get(row.id);
          if (!entry || !canControl(row, Date.now())) throw new HttpError(503, NOT_READY);
          if (!entry.history || content.meta(row.id)?.mode !== 'live') throw new HttpError(403, 'This session does not share older messages.');
          const oldest = !data.before ? content.view(row.id)?.rows[0] : undefined;
          const page = await history.request(row.id, entry.ws, data.before, oldest ? { at: oldest.at, row: oldest.row } : undefined, !!data.compact && entry.toolDetails);
          if (!page) throw new HttpError(409, 'Older messages are not available for this point in the conversation. Scroll again to retry.');
          // Long messages in older pages are read as bodies; the live capture does not hold these rows.
          for (const { row: item } of page.rows) if (item.kind === 'message' && item.body) {
            const known = historyBodies.get(row.id) ?? new Map<string, { version: string; length: number }>();
            historyBodies.set(row.id, known.set(item.id, item.body));
          }
          return json(res, 200, { page: data.compact ? content.compactHistory(row.id, page, entry.toolDetails) : page });
        }
        if (path === '/api/tree' && req.method === 'POST') {
          requirePermission(req, 'view');
          const data = z.object({ session: z.string().min(1).max(400), offset: z.number().int().min(0).safe() }).strict().parse(await body(req));
          const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(data.session) as unknown as Session | undefined;
          if (!row) throw new HttpError(404);
          const entry = live.get(row.id);
          if (!entry || !canControl(row, Date.now())) throw new HttpError(503, NOT_READY);
          if (!entry.tree || content.meta(row.id)?.mode !== 'live') throw new HttpError(403, 'This session does not share its conversation tree.');
          const page = await tree.request(row.id, entry.ws, data.offset);
          if (!page) throw new HttpError(409, 'The conversation tree is temporarily unavailable. Try again.');
          return json(res, 200, { page });
        }
        if ((doc || asset || path.startsWith('/api/download?') || path.startsWith('/api/playback?') || path.startsWith('/api/pdf?') || path.startsWith('/api/html-file?') || path.startsWith('/api/folder-image?')) && req.method === 'GET') {
          if (!asset) requirePermission(req, 'control');
          const query = new URL(path, origin).searchParams;
          const legacyHtml = path.startsWith('/api/html-file?');
          const pdf = path.startsWith('/api/pdf?');
          const version = pdf || doc || legacyHtml ? z.string().min(1).max(256).optional().parse(query.get('version') ?? undefined) : undefined;
          if (pdf && !version) throw new HttpError(400);
          if ((doc || legacyHtml) && dest && dest !== 'document') throw new HttpError(403);
          const routed = doc || asset ? splitFileUrl(path, doc ? DOC : ASSET) : undefined;
          const tail = routed?.tail ?? '';
          const key = routed?.key ?? '';
          let scope = asset ? assetScopes.get(key) : undefined;
          if (asset && !scope) throw new HttpError(404);
          const session = z.string().min(1).max(400).parse(scope?.session ?? (doc ? key : query.get('session')));
          const operation = fileOperation.parse({ kind: 'read', path: doc || asset ? resourcePath(tail) : query.get('path'), offset: 0 });
          if (operation.kind !== 'read') throw new HttpError(400);
          const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(session) as unknown as Session | undefined;
          if (!row) throw new HttpError(404);
          const entry = live.get(row.id);
          if (!entry || !canControl(row, Date.now())) throw new HttpError(503, NOT_READY);
          if (!entry.files && !entry.localAgy || content.meta(row.id)?.mode !== 'live') throw new HttpError(403, 'This session does not share files.');
          if (doc || legacyHtml) {
            if (!/\.html?$/i.test(operation.path)) throw new HttpError(415);
            if (legacyHtml) {
              const url = documentPath(session, (JSON.parse(row.summary) as Summary).cwd, operation.path);
              res.writeHead(302, { Location: url + (version ? '?' + new URLSearchParams({ version }) : '') }); res.end(); return;
            }
            for (const [id, old] of assetScopes) if (old.expires <= Date.now()) assetScopes.delete(id);
            if (assetScopes.size >= 64) throw new HttpError(429);
            scope = new AssetScope(browserId(req), session, row.runtime, origin);
            assetScopes.set(scope.id, scope);
            res.setHeader('Content-Security-Policy', scope.csp);
            res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
            res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
            res.setHeader('X-Frame-Options', 'DENY');
          }
          const checkPreview = () => {
            if (!scope) return;
            if (asset && scope.expires <= Date.now() || scope.runtime !== row.runtime) throw new HttpError(403, 'This preview expired. Open the file again.');
            if (live.get(session) !== entry || !canControl(row, Date.now())) throw new HttpError(503, NOT_READY);
            if (content.meta(session)?.mode !== 'live') throw new HttpError(403, 'This session does not share files.');
            if (!activeLogin(scope.owner)) throw new HttpError(401);
          };
          if (asset) {
            const type = scope?.type(operation.path);
            if (!type || dest !== type[0] || (sessionCookie(req) !== undefined && browserId(req) !== scope!.owner)) throw new HttpError(403);
            checkPreview();
            res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'none'");
            res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
            // Fonts load only with CORS. Images and stylesheets render without it, and withholding it keeps document scripts from reading their bytes.
            if (req.headers.origin === 'null' && dest === 'font') res.setHeader('Access-Control-Allow-Origin', 'null');
          }
          const imageRequest = path.startsWith('/api/folder-image?');
          // Over the relay budget, a download waits for a slot instead of failing.
          while ([...downloads.values()].reduce((sum, count) => sum + count, 0) >= (imageRequest || asset ? 16 : 8) || (downloads.get(session) ?? 0) >= (imageRequest || asset ? 8 : 2)) {
            await new Promise<void>(resolve => { const wake = () => { downloadWaiters.delete(wake); res.off('close', wake); resolve(); }; downloadWaiters.add(wake); res.once('close', wake); });
            if (res.destroyed) return;
          }
          const legacy = checkedLegacyRoot(row, entry);
          const localDir = legacy?.stateDir ?? localFileState(row, entry);
          let localReader: SessionFiles | undefined;
          if (localDir) { try { localReader = new SessionFiles(localDir, legacy?.cwd ?? (JSON.parse(row.summary) as Summary).cwd, row.localId, undefined, true); localReader.thumbnailCache = join(options.dir, 'thumbnails'); } catch { if (legacy) throw new HttpError(403); /* Otherwise the agent can serve the read. */ } }
          downloads.set(session, (downloads.get(session) ?? 0) + 1);
          let releaseImage: (() => void) | undefined;
          const releaseRelay = () => { releaseImage?.(); releaseImage = undefined; };
          const small = imageRequest && query.get('thumb') === '1';
          // A version-bound image URL is cached as immutable only while the token still
          // names the file; authorization runs on every request either way.
          const token = imageRequest ? fileToken.optional().parse(query.get('v') ?? undefined) : undefined;
          const imageScope = JSON.stringify([row.id, row.runtime, operation.path]);
          try {
            if (small && (localReader || entry.imageThumbnails)) {
              if (!localReader) releaseImage = await hostThumbnailQueue.acquire(session, true);
              if (res.destroyed) return;
              const digest = /^"webp240-v2-([0-9a-f]{64})"$/.exec(req.headers['if-none-match'] ?? '')?.[1];
              const result = localReader ? await localReader.imageThumbnail(operation.path, digest, token) : await files.request(row.id,row.runtime,row.localId,entry.ws,{kind:'thumbnail',path:operation.path,digest,...(token && entry.fileVersions ? {version:token} : {})});
              releaseRelay();
              if (res.destroyed) return;
              if (live.get(row.id)!==entry || content.meta(row.id)?.mode !== 'live' || !canControl(row, Date.now())) throw new HttpError(409);
              if (result.error === 'denied') throw new HttpError(403);
              if (!result.error) {
                if (!result.version || !/^[a-f0-9]{64}$/.test(result.version) || result.mime !== 'image/webp') throw new HttpError(409);
                const headers = { ETag:`"webp240-v2-${result.version}"`, 'Cache-Control':token && result.source === token ? IMMUTABLE : REVALIDATE, Vary:'Cookie', 'X-Content-Type-Options':'nosniff' };
                if (digest === result.version) { res.writeHead(304,headers); res.end(); return; }
                const bytes = Buffer.from(result.data ?? '', 'base64'); if (bytes.subarray(8,12).toString() !== 'WEBP' || createHash('sha256').update(bytes).digest('hex') !== result.version) throw new HttpError(409);
                res.writeHead(200,{...headers,'Content-Type':'image/webp','Content-Length':bytes.length}); res.end(bytes); return;
              }
              if (localReader) throw new HttpError(415);
              // Hosts without a working decoder can still relay ordinary version-checked reads.
            }
            if ((imageRequest || asset) && !localReader) {
              releaseImage = await imageQueue.acquire(session, small);
              if (res.destroyed) return;
              if (live.get(row.id) !== entry || content.meta(row.id)?.mode !== 'live' || !canControl(row, Date.now())) throw new HttpError(409);
            }
            const image = imageRequest;
            if (image && localReader) {
              let file: ReturnType<SessionFiles['openLocalImage']>;
              try { file = localReader.openLocalImage(operation.path); } catch { throw new HttpError(403); }
              let streamOwnsFd = false;
              try {
                const { digest, original } = await localImageDigest(file.fd, file.size, imageScope);
                const tag = `"original-${digest}"`;
                const headers = { ETag: tag, 'Cache-Control': token && versionToken(file.version) === token ? IMMUTABLE : REVALIDATE, Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff' };
                if (req.headers['if-none-match'] === tag) { res.writeHead(304, headers); res.end(); return; }
                if (original) { res.writeHead(200, { ...headers, 'Content-Type': file.mime!, 'Content-Length': original.length, 'Content-Disposition': 'inline' }); res.end(original); }
                else { res.writeHead(200, { ...headers, 'Content-Type': file.mime!, 'Content-Length': file.size, 'Content-Disposition': 'inline' }); const stream = createReadStream('', {fd:file.fd,autoClose:true}); streamOwnsFd = true; await pipeline(stream,res); }
              } finally { if (!streamOwnsFd) closeSync(file.fd); }
            } else if (localReader && !image && (!scope || asset && scope.type(operation.path)?.[0] !== 'style')) {
              let file: ReturnType<SessionFiles['openLocalFile']>;
              try { file = localReader.openLocalFile(operation.path); } catch { throw new HttpError(403); }
              const assetMime = asset ? passiveMime(operation.path, file.head, { mime: file.mime } as FileResult) : undefined;
              if (asset && !assetMime) { closeSync(file.fd); throw new HttpError(415); }
              await sendLocalFile(res, file, { playback: path.startsWith('/api/playback?'), pdf, asset: assetMime, version, range: req.headers.range, ifNoneMatch: req.headers['if-none-match'], check: () => { checkPreview(); if (live.get(row.id) !== entry || content.meta(row.id)?.mode !== 'live' || !canControl(row, Date.now())) throw new HttpError(409); } });
            } else {
              const whole = doc && localReader ? await localReader.readWholeLocal(operation.path, version) : undefined;
              await streamDownload(res, operation.path, entry.largeFileReads, async next => {
                checkPreview();
                const result = whole ?? (localReader ? await localReader.readLocal(next, 1024 * 1024) : await files.request(row.id, row.runtime, row.localId, entry.ws, next));
                checkPreview(); return result;
              }, { playback: path.startsWith('/api/playback?'), pdf, preview: scope ? { scope, tail, asset } : undefined, image, thumbnail: small, imageReadComplete: releaseRelay, imageScope: image ? imageScope : undefined, token, ifNoneMatch: req.headers['if-none-match'], version, range: req.headers.range, local: !!localReader, localWhole: !!whole });
            }
          }
          catch (error) { if (error instanceof DownloadError) throw new HttpError(error.status); throw error; }
          finally { releaseRelay(); localReader?.dispose(); const remaining = (downloads.get(session) ?? 1) - 1; if (remaining) downloads.set(session, remaining); else downloads.delete(session); for (const wake of [...downloadWaiters]) wake(); }
          return;
        }
        if (path === '/api/upload' && req.method === 'POST') {
          requirePermission(req, 'control');
          try {
            const result = await multipartUpload(req, async (meta, file) => {
              const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(meta.session) as unknown as Session | undefined;
              if (!row) throw new MultipartError(404);
              const entry = live.get(row.id);
              if (!entry?.files || !entry.uploadResume || content.meta(row.id)?.mode !== 'live' || !entry.largeFiles && meta.total > LEGACY_MAX_FILE_BYTES) throw new MultipartError(403);
              if (!canControl(row, Date.now())) throw new MultipartError(409);
              if (uploads.size >= 8 || uploads.has(row.id)) throw new MultipartError(429);
              uploads.add(row.id);
              const stateDir = localFileState(row, entry);
              const send = (operation: import('../../../packages/protocol/src/files.ts').FileOperation) => files.request(row.id, row.runtime, row.localId, entry.ws, operation);
              try { return stateDir ? await localMultipart(meta, file, stateDir, send) : await relayMultipart(meta, file, send, entry.largeFiles); }
              finally { uploads.delete(row.id); }
            });
            return json(res, 200, result);
          } catch (error) { if (error instanceof MultipartError) throw new HttpError(error.status); throw error; }
        }
        if (path === '/api/files' && req.method === 'POST') {
          requirePermission(req, 'control');
          const data = z.object({ session: z.string().min(1).max(400), operation: fileOperation }).strict().parse(await body(req, MAX_MEDIA_FRAME));
          const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(data.session) as unknown as Session | undefined;
          if (!row) throw new HttpError(404);
          const entry = live.get(row.id);
          if ((data.operation.kind === 'scratchpad_read' || data.operation.kind === 'scratchpad_write') && !entry?.scratchpad) throw new HttpError(403);
          if (data.operation.kind === 'thumbnail') throw new HttpError(403); // Internal, negotiated derivative of an image GET.
          if (entry?.localAgy) {
            if (!canControl(row, Date.now())) throw new HttpError(503, NOT_READY);
            if (content.meta(row.id)?.mode !== 'live') throw new HttpError(403, 'This session does not share files.');
            const root = checkedLegacyRoot(row, entry)!;
            const result = new SessionFiles(root.stateDir, root.cwd, row.localId, undefined, 'preview').execute(data.operation);
            return json(res, result.error === 'denied' ? 403 : result.error ? 409 : 200, result);
          }
          if (!entry?.files || content.meta(row.id)?.mode !== 'live' || data.operation.kind === 'grant' && !entry.folderApproval || data.operation.kind === 'read' && data.operation.length !== undefined && !entry.largeFileReads) throw new HttpError(entry ? 403 : 503, entry ? 'This session does not support that file action.' : NOT_READY);
          if (!canControl(row, Date.now())) throw new HttpError(503, NOT_READY);
          if (data.operation.kind === 'local_upload') throw new HttpError(403);
          if ((data.operation.kind === 'upload' || data.operation.kind === 'upload_cancel') && nativeIdentity(row.localId) && !entry.uploadResume) throw new HttpError(403);
          if (!entry.largeFiles && (data.operation.kind === 'upload' && (data.operation.total > LEGACY_MAX_FILE_BYTES || data.operation.data.length > FILE_CHUNK_BYTES * 4 / 3) || data.operation.kind === 'read' && data.operation.offset > LEGACY_MAX_FILE_BYTES)) throw new HttpError(403);
          if (data.operation.kind === 'secret' && (!questions.get(row.id)?.secret || questions.get(row.id)?.id !== data.operation.requestId)) throw new HttpError(409);
          if (data.operation.kind === 'secrets') { const pending = questions.get(row.id); if (pending?.id !== data.operation.requestId || typeof pending.secret !== 'object' || !pending.secret.fields) throw new HttpError(409); }
          const operation = data.operation;
          const localDir = operation.kind === 'read' || operation.kind === 'list_folder' || operation.kind === 'versions' ? localFileState(row, entry) : undefined;
          if (operation.kind === 'list_folder' && !localDir && !entry.folderBrowsing) throw new HttpError(409);
          if (operation.kind === 'versions' && !localDir && !entry.fileVersions) throw new HttpError(409, 'This session does not report file versions.');
          // Version tokens are requested only from hosts that advertise them.
          const relayed = operation.kind === 'list_folder' ? { kind: operation.kind, path: operation.path, offset: operation.offset, ...(entry.fileVersions ? { versions: true as const } : {}) } : operation;
          const reader = () => new SessionFiles(localDir!, (JSON.parse(row.summary) as Summary).cwd, row.localId, () => [], true);
          if (localDir && operation.kind === 'read') {
            let local: SessionFiles;
            try { local = reader(); } catch { return json(res, 403, { error: 'denied' }); }
            const { bytes, ...info } = await local.readLocal(operation, operation.length ?? FILE_CHUNK_BYTES);
            if (live.get(row.id) !== entry || content.meta(row.id)?.mode !== 'live' || !canControl(row, Date.now())) throw new HttpError(409);
            if (!bytes) return json(res, 403, info);
            return json(res, 200, { ...info, data: bytes.toString('base64') });
          }
          const result = localDir && operation.kind === 'list_folder' ? reader().listFolder(operation.path, operation.offset, true)
            : localDir && operation.kind === 'versions' ? reader().fileVersions(operation.paths)
            : await files.request(row.id, row.runtime, row.localId, entry.ws, relayed);
          return json(res, result.error === 'denied' ? 403 : result.error ? 409 : 200, result);
        }
        if (path === '/api/previous-conversation' && req.method === 'POST') {
          requirePermission(req, 'view');
          const data = z.object({ session: z.string().min(1).max(512), before: z.number().int().positive().optional() }).strict().parse(await body(req));
          const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(data.session) as unknown as Session | undefined;
          if (!row || serviceConversationPredicate()(row)) throw new HttpError(404);
          // The harness's own log, through ccrider, has the whole conversation; the coordinator only keeps a bounded tail.
          const page = ccrider && row.machine === currentLocalMachine()?.machine ? await ccrider.transcript(row.localId, data.before).catch(() => undefined) : undefined;
          if (page?.rows.length || page && data.before) return json(res, 200, { rows: page.rows.map(entry => ({ at: entry.at, row: { kind: 'message', id: `ccrider-${entry.id}`, role: entry.role, state: 'complete', text: entry.text, truncated: false } })), ...(page.hasMore && page.cursor ? { cursor: page.cursor } : {}), source: 'log' });
          return json(res, 200, { rows: content.view(row.id)?.rows ?? [], source: 'saved' });
        }
        if (path === '/api/search' && req.method === 'POST') {
          requirePermission(req, 'view');
          const data = z.object({ query: z.string().trim().min(1).max(160), machine: z.string().uuid().optional(), workspaceId: workspaceId.optional() }).strict().parse(await body(req));
          const controller = new AbortController(); const cancelled = () => { if (!res.writableEnded) controller.abort(); }; res.once('close', cancelled); if (res.destroyed) controller.abort();
          try { const result = await searchConversations(data, controller.signal); if (result) return json(res, 200, result); return; } finally { res.removeListener('close', cancelled); }
        }
        if (path === '/api/migration-preview' && req.method === 'POST') {
          requirePermission(req, 'admin'); if (!options.launchSessions) throw new HttpError(403);
          const request = migrationPreviewRequest.parse(await body(req, MAX_MEDIA_FRAME - 4096));
          launchRequest.shape.cwd.parse(request.cwd);
          try { return json(res, 200, await migrations.preview(request)); } catch { throw new HttpError(409); }
        }
        if (path === '/api/migration-start' && req.method === 'POST') {
          requirePermission(req, 'admin'); if (!options.launchSessions) throw new HttpError(403);
          const request = z.object({ id: z.string().uuid(), approved: z.literal(true) }).strict().parse(await body(req));
          try { return json(res, 202, migrations.start(request.id, (source, target) => workspaces.bindLaunch(request.id, target.machine, workspaces.get(source)))); } catch { throw new HttpError(409); }
        }
        if (path === '/api/migration-cancel' && req.method === 'POST') {
          requirePermission(req, 'admin'); const request = z.object({ id: z.string().uuid() }).strict().parse(await body(req));
          try { return json(res, 200, await migrations.cancel(request.id)); } catch { throw new HttpError(409); }
        }
        if (path === '/api/migration-status' && req.method === 'POST') {
          requirePermission(req, 'admin'); const request = z.object({ id: z.string().uuid() }).strict().parse(await body(req));
          const result = migrations.status(request.id); if (!result) throw new HttpError(404); return json(res, 200, result);
        }
        if (path === '/api/launch-directory' && req.method === 'POST') {
          requirePermission(req, 'admin'); if (!options.launchSessions) throw new HttpError(403);
          const request = directoryOperation.extend({ machine: z.string().uuid().optional() }).strict().parse(await body(req));
          if (!launchRequest.shape.cwd.safeParse(request.cwd).success) throw new HttpError(400);
          const operation = { cwd: request.cwd, create: request.create }; const local = currentLocalMachine();
          if (!request.machine) { if (options.localLaunchSessions === false) throw new HttpError(403); return json(res, 200, await inspectLaunchDirectory(operation)); }
          if (!launchTargets().some(target => target.id === request.machine)) throw new HttpError(409);
          if (localResume({ machine: request.machine } as Session, local)) return json(res, 200, await inspectLaunchDirectory(operation));
          const agent = [...live.values()].find(entry => entry.machine === request.machine && entry.launchSessions && entry.launchDirectories && entry.ws.readyState === WebSocket.OPEN && Date.now() - entry.seen < liveWindow);
          if (!agent) return json(res, 200, { status: 'unavailable' });
          const row = store.db.prepare('SELECT localId FROM sessions WHERE id=?').get(agent.session) as { localId: string };
          return json(res, 200, await directories.request({ session: agent.session, runtime: agent.runtime, localId: row.localId, ws: agent.ws }, operation));
        }
        if (path === '/api/launch-paths' && req.method === 'GET') {
          requirePermission(req, 'admin'); if (!options.launchSessions) throw new HttpError(403);
          return json(res, 200, { paths: store.db.prepare('SELECT path FROM launch_paths ORDER BY updated DESC,path LIMIT 10').all().map(row => row.path) });
        }
        if (path === '/api/threads/create' && req.method === 'POST') {
          const user = requirePermission(req, 'admin');
          const { session, ...data } = threadCreate.parse(await body(req, MAX_COMMAND_FRAME));
          const parent = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(session) as unknown as Session | undefined;
          if (!parent || serviceConversationPredicate()(parent)) throw new HttpError(404);
          const result = await startThread(parent, data, { user: user.id });
          return json(res, result.code, result.body);
        }
        if (path === '/api/threads' && req.method === 'POST') {
          const user = requirePermission(req, 'admin');
          const data = threadMutation.parse(await body(req));
          const find = (id: string) => { const row = store.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(id) as { machine: string; localId: string } | undefined; if (!row || serviceConversationPredicate()(row)) throw new HttpError(404); return row; };
          const row = find(data.session);
          try {
            if (data.action === 'move') threads.setParent(row, data.parent === null ? null : find(data.parent));
            else if (data.action === 'rename') threads.rename(row, data.title);
            else if (data.action === 'archive') threads.archive(row, data.archived);
            else if (data.action === 'dismiss_startup') threads.dismissStartup(row);
            else if (data.action === 'end_archive') {
              const target = representative(row); if (!target || target.id !== data.session) throw new HttpError(409, 'Session runtime changed.');
              const result = endFamily(target, user.id, false, data.id);
              if (!ending(result.status) && result.status !== 'pending_threads') throw new HttpError(409, `End not accepted: ${result.status}`);
              threads.trackEnd(row, familyEnds.get(threadKey(row))?.id ?? data.id);
            }
            else threads.seen(row);
          } catch (error) { if (error instanceof ThreadError) return json(res, error.status, { status: error.message }); throw error; }
          return json(res, 200, inventory());
        }
        if (path === '/api/branch' && req.method === 'POST') {
          requirePermission(req, 'admin');
          if (!options.launchSessions) throw new HttpError(403);
          const data = branchRequest.parse(await body(req)); const fingerprint = hash(JSON.stringify(data));
          const previous = store.db.prepare('SELECT requestHash,tmuxSession,status FROM launches WHERE id=?').get(data.id) as { requestHash: string; tmuxSession: string; status: string } | undefined;
          if (previous) { if (previous.requestHash !== fingerprint) throw new HttpError(409); return json(res, 200, { id: data.id, tmuxSession: previous.tmuxSession, status: previous.status }); }
          const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(data.session) as unknown as Session | undefined;
          if (!row) throw new HttpError(404);
          const entry = live.get(row.id); if (!canControl(row, Date.now()) || !entry?.branchSessions) throw new HttpError(409);
          const now = Date.now(); const counts = launchCounts(now);
          if (counts.total >= 10_000 || counts.limited) throw new HttpError(429);
          const summary = JSON.parse(row.summary) as Summary; const tmuxSession = namedTmuxSession(summary.cwd, data.id, summary.name ? `${summary.name} branch` : 'branch');
          store.db.prepare('INSERT INTO launches VALUES (?,?,?,?,?)').run(data.id, fingerprint, tmuxSession, now, 'launching');
          const label = store.db.prepare('SELECT label FROM conversation_labels WHERE machine=? AND localId=?').get(row.machine, row.localId) as { label: string } | undefined;
          if (label) store.db.prepare('INSERT INTO launch_labels VALUES (?,?,?,0)').run(data.id, row.machine, label.label);
          workspaces.bindLaunch(data.id, row.machine, workspaces.get(row));
          try {
            const result = submitControl({ id: data.id, session: row.id, requestedAt: now, control: { kind: 'branch_session', ...(data.target ? { target: data.target } : {}), tmuxName: tmuxSession } }, administrator.id);
            store.db.prepare('UPDATE launches SET status=? WHERE id=?').run(result.status, data.id);
            return json(res, result.status === 'accepted' ? 202 : 409, { id: data.id, tmuxSession, status: result.status });
          } catch { store.db.prepare("UPDATE launches SET status='uncertain' WHERE id=?").run(data.id); throw new HttpError(409); }
        }
        if (path === '/api/command-receipts' && req.method === 'POST') {
          requirePermission(req, 'control');
          const data = z.object({ commands: z.array(z.object({ id: z.string().uuid(), session: z.string().min(1).max(400), created: z.number().int().nonnegative().safe() }).strict()).min(1).max(20) }).strict().parse(await body(req));
          if (new Set(data.commands.map(item => item.id)).size !== data.commands.length) throw new HttpError(400);
          const lookup = store.db.prepare('SELECT id,session,runtime,seq,kind,status,created,owner FROM commands WHERE id=?');
          const grouped = new Map<Live, { id: string; seq: number }[]>();
          const commands = data.commands.map(item => {
            const row = lookup.get(item.id) as (CommandRow & { owner: string }) | undefined;
            if (!row) {
              // Older dashboards treat not_recorded as permission to send again under a fresh ID.
              const now = Date.now();
              const retry = item.created <= now - COMMAND_TTL - 5_000 && item.created >= now - 89 * 86400_000 && !switches.blocks(item.session);
              return { id: item.id, session: item.session, status: retry ? 'not_recorded' : 'unknown' };
            }
            if (row.owner !== administrator.id || row.session !== item.session || !['prompt', 'steer', 'follow_up', 'redirect', 'source_archive'].includes(row.kind)) return { id: item.id, session: item.session, status: 'unknown' };
            const source = live.get(row.session);
            if (row.status === 'uncertain' && source?.receiptLookup && source.runtime === row.runtime && !machine(source.machine)?.revoked && Date.now() - source.seen < liveWindow && source.ws.readyState === WebSocket.OPEN) { const batch = grouped.get(source) ?? []; batch.push({ id: row.id, seq: row.seq }); grouped.set(source, batch); }
            return { id: row.id, session: row.session, status: row.status, created: row.created };
          });
          for (const [source, batch] of grouped) sendReceiptRequest(source, batch);
          return json(res, 200, { commands });
        }
        if ((path === '/api/launch' || path === '/api/resume') && req.method === 'POST') {
          requirePermission(req, 'admin');
          if (!options.launchSessions) throw new HttpError(403);
          const data = path === '/api/resume' ? resumeRequest.parse(await body(req)) : launchRequest.parse(await body(req));
          const fingerprint = hash(JSON.stringify(data));
          const result = await launchSession(data, fingerprint);
          return json(res, result.code, result.body);
        }
        if (path?.startsWith('/api/models?') && req.method === 'GET') {
          requirePermission(req, 'view');
          const requested = new URL(path, origin).searchParams.get('session');
          if (!requested) throw new HttpError(400);
          const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(requested) as unknown as Session | undefined;
          if (!row) throw new HttpError(404);
          const entry = live.get(requested); const catalog = models.get(requested);
          if (entry?.modelCatalog && canControl(row, Date.now()) && Date.now() - entry.modelRequestedAt >= 30_000 && entry.ws.bufferedAmount <= MAX_FRAME) {
            entry.modelRequestedAt = Date.now(); entry.modelRequestedRevision = catalog?.revision; entry.ws.send(JSON.stringify({ v: 1, type: 'models_request' }));
          }
          return json(res, 200, { models: catalog?.models ?? (JSON.parse(row.summary) as Summary).models ?? [], complete: !!catalog && catalog.revision !== entry?.modelRequestedRevision, omitted: catalog?.omitted ?? 0, available: entry?.modelCatalog ?? false });
        }
        // Content rows are fetched only for the session being viewed, so a poll never ships megabytes.
        if (path?.startsWith('/api/content') && req.method === 'GET') {
          requirePermission(req, 'view');
          const query = new URL(req.url ?? '/', 'http://placeholder').searchParams;
          const requested = query.get('session') ?? '';
          if (!store.db.prepare('SELECT id FROM sessions WHERE id=?').get(requested)) throw new HttpError(404);
          if (live.get(requested)?.restore) throw new HttpError(503);
          const view = query.get('compact') === '1' ? content.compactView(requested) : content.view(requested);
          const data = { content: view ? { ...view, historyAvailable: live.get(requested)?.history === true && view.mode === 'live' && view.connected } : null };
          const serialized = JSON.stringify(data);
          const etag = `W/"${hash(serialized)}"`;
          res.setHeader('ETag', etag); res.setHeader('Vary', 'Accept-Encoding');
          if (req.headers['if-none-match'] === etag) { res.writeHead(304); return res.end(); }
          return json(res, 200, data, serialized);
        }
        if (path?.startsWith('/api/message-body?') && req.method === 'GET') {
          requirePermission(req, 'view');
          const query = new URL(req.url!, 'http://placeholder').searchParams;
          const session = query.get('session') ?? '';
          const parsed = bodyCursor.safeParse({ rowId: query.get('rowId'), version: query.get('version'), offset: /^\d+$/.test(query.get('offset') ?? '') ? Number(query.get('offset')) : NaN });
          if (!parsed.success) throw new HttpError(400);
          const entry = live.get(session); const cursor = parsed.data;
          const question = questions.get(session);
          const input = question?.id === cursor.rowId && question.native?.inputBody;
          const relayed = historyBodies.get(session)?.get(cursor.rowId);
          if (!entry || !(input && input.version === cursor.version && cursor.offset < input.length) && !content.hasBody(session, cursor) && !(relayed?.version === cursor.version && cursor.offset < relayed.length)) throw new HttpError(404);
          const page = await messageBodies.request(session, entry.ws, cursor);
          if (page === null) throw new HttpError(410);
          if (!page) throw new HttpError(503);
          if (input && questions.get(session)?.id !== cursor.rowId) throw new HttpError(409);
          return json(res, 200, page);
        }
        if (path?.startsWith('/api/tool-group?') && req.method === 'GET') {
          requirePermission(req, 'view');
          const query = new URL(req.url ?? '/', 'http://placeholder').searchParams;
          const session = query.get('session') ?? ''; const group = query.get('group') ?? '';
          if (!store.db.prepare('SELECT id FROM sessions WHERE id=?').get(session) || !z.string().uuid().safeParse(group).success) throw new HttpError(404);
          const rows = content.toolGroup(session, group); if (!rows) throw new HttpError(404);
          return json(res, 200, { rows });
        }
        if (path?.startsWith('/api/tool-detail?') && req.method === 'GET') {
          requirePermission(req, 'view');
          const query = new URL(req.url ?? '/', 'http://placeholder').searchParams;
          const session = query.get('session') ?? ''; const id = query.get('row') ?? '';
          if (!store.db.prepare('SELECT id FROM sessions WHERE id=?').get(session) || !/^[a-f0-9]{64}$/.test(id)) throw new HttpError(404);
          if (!content.hasTool(session, id)) throw new HttpError(404);
          const entry = live.get(session); let row = content.toolDetail(session, id);
          if (entry?.toolDetails) {
            const sessionRow = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(session) as unknown as Session | undefined;
            if (!sessionRow || !canControl(sessionRow, Date.now())) throw new HttpError(409);
            const result = await toolDetails.request(session, entry.ws, id);
            if (result === undefined) throw new HttpError(503);
            row = result ? content.acceptToolDetail(session, result) : undefined;
          }
          if (!row) throw new HttpError(404);
          return json(res, 200, { row });
        }
        // Previews are served as bytes so the browser can use them directly in an <img>.
        if (path?.startsWith('/api/media') && req.method === 'GET') {
          requirePermission(req, 'view');
          const query = new URL(req.url ?? '/', 'http://placeholder').searchParams;
          const media = content.media(query.get('session') ?? '', query.get('row') ?? '');
          if (!media) throw new HttpError(404);
          const bytes = Buffer.from(media.data, 'base64');
          res.writeHead(200, { 'Content-Type': media.mime, 'Content-Length': bytes.length });
          return res.end(bytes);
        }
        if (path === '/api/question-answer' && req.method === 'POST') {
          requirePermission(req, 'control');
          const data = browserQuestionAnswer.parse(await body(req, MAX_COMMAND_FRAME));
          const pending = questions.get(data.session);
          const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(data.session) as unknown as Session | undefined;
          if (!row || !pending || pending.id !== data.response.id || !canControl(row, Date.now())) throw new HttpError(409);
          if (pending.secret && (!data.response.cancelled || data.response.answers.length || data.response.globalNote)) throw new HttpError(400);
          if (pending.form) {
            if (data.response.answers.length || data.response.globalNote || (data.response.cancelled ? data.response.form : !data.response.form)) throw new HttpError(400);
            const checked = data.response.form && checkFormAnswer(pending.form, data.response.form);
            if (typeof checked === 'string') throw new HttpError(400, checked);
          } else {
            if (data.response.form) throw new HttpError(400);
            if (pending.native?.kind === 'form' && (!pending.native.notes && (data.response.globalNote || data.response.answers.some(a => a.notes)) || data.response.answers.length !== (data.response.cancelled ? 0 : pending.questions.length))) throw new HttpError(400);
            if (pending.native && pending.native.kind !== 'form' && (!data.response.cancelled && (data.response.answers.length !== 1 || data.response.answers[0].questionIndex !== 0 || data.response.answers[0].selected.length !== 1 || pending.native.blocked?.includes(data.response.answers[0].selected[0]) || data.response.answers[0].custom || data.response.answers[0].notes || data.response.globalNote))) throw new HttpError(400);
            if (!data.response.cancelled && (!data.response.answers.length && !data.response.globalNote)) throw new HttpError(400);
            if (!answersFit(pending, data.response.answers)) throw new HttpError(400);
          }
          const entry = live.get(data.session)!, answer = JSON.stringify({ v: 1, type: 'question_answer', response: data.response });
          if (Buffer.byteLength(answer) > commandFrame(entry)) throw new HttpError(413);
          if (entry.ws.bufferedAmount > MAX_FRAME * 2) throw new HttpError(503);
          if (pending.native) {
            if ((store.db.prepare('SELECT COUNT(*) n FROM native_approval_attempts').get() as { n: number }).n >= 4096) throw new HttpError(503);
            if (!store.db.prepare('INSERT OR IGNORE INTO native_approval_attempts VALUES (?,?,?)').run(data.session, pending.id, Date.now()).changes) throw new HttpError(409);
            questions.set(data.session, { ...pending, native: { ...pending.native, delivery: 'submitted' } });
          } else questions.delete(data.session);
          entry.ws.send(answer, error => { if (error) { entry.ws.terminate(); disconnect(entry, 'question answer send failed'); } });
          workPulse.markReviewed(row.machine, row.localId);
          return json(res, 202, { status: 'sent' });
        }
        if ((path === '/api/agent-profiles' || path?.startsWith('/api/agent-profiles?')) && (req.method === 'GET' || req.method === 'POST')) {
          requirePermission(req, 'admin');
          const update = req.method === 'POST' ? profileUpdate.parse(await body(req, MAX_COMMAND_FRAME)) : undefined;
          const id = update ? update.session : new URL(req.url!, 'http://localhost').searchParams.get('session');
          const row = id ? store.db.prepare('SELECT * FROM sessions WHERE id=?').get(id) as unknown as Session | undefined : undefined;
          if (id && !row) throw new HttpError(404);
          if (update) {
            if (!profiles.save(update, row, reportedProfiles(row && live.get(row.id)))) throw new HttpError(409);
            refreshProfiles();
          }
          return json(res, 200, { ...profiles.read(row), repoProfiles: row && live.get(row.id)?.repoProfiles, connected: !!row && !!live.get(row.id)?.profiles, model: row && (JSON.parse(row.summary) as Summary).model });
        }
        if (path === '/api/voice' && req.method === 'GET') {
          requirePermission(req, 'admin');
          const machines = store.db.prepare('SELECT id,label FROM machines JOIN voice_machines ON machine=id WHERE revoked=0').all();
          return json(res, 200, { agent: voice.origin, machines });
        }
        if (path === '/api/voice/approve' && req.method === 'POST') {
          requirePermission(req, 'admin');
          const request = voiceRequest.parse(await body(req, 4096));
          const now = Date.now();
          if (request.dashboard !== origin || request.agent !== voice.origin) throw new HttpError(403);
          if (request.expires <= now || request.expires > now + voiceLifetime) throw new HttpError(410);
          for (const [payload, expiry] of voiceApprovals) if (expiry <= now) voiceApprovals.delete(payload);
          if (voiceApprovals.size >= 100) throw new HttpError(429);
          voiceApprovals.set(voicePayload(request), request.expires);
          return json(res, 200, { approved: true });
        }
        if (path === '/api/voice/revoke' && req.method === 'POST') {
          requirePermission(req, 'admin');
          const { id } = z.object({ id: z.string().uuid() }).strict().parse(await body(req));
          if (!store.db.prepare('UPDATE machines SET revoked=1 WHERE id=? AND revoked=0 AND id IN (SELECT machine FROM voice_machines)').run(id).changes) throw new HttpError(404);
          return json(res, 200, { revoked: true });
        }
        if (path === '/api/peer-machines' && req.method === 'POST') {
          requirePermission(req, 'admin');
          const data = z.object({ machine: z.string().uuid(), enabled: z.boolean(), followUpOnly: z.boolean().optional() }).strict().parse(await body(req));
          if (!machine(data.machine) || machine(data.machine)!.revoked) throw new HttpError(404);
          store.db.exec('BEGIN IMMEDIATE');
          try { store.db.prepare('INSERT INTO peer_machines VALUES (?,?) ON CONFLICT(machine) DO UPDATE SET enabled=excluded.enabled').run(data.machine, Number(data.enabled)); if (data.followUpOnly !== undefined) store.db.prepare('INSERT INTO peer_restrictions VALUES (?,?) ON CONFLICT(machine) DO UPDATE SET followUpOnly=excluded.followUpOnly').run(data.machine, Number(data.followUpOnly)); store.db.exec('COMMIT'); } catch (error) { store.db.exec('ROLLBACK'); throw error; }
          return json(res, 200, { enabled: data.enabled });
        }
        if (path?.startsWith('/api/reloads/older') && req.method === 'GET') {
          requirePermission(req, 'view');
          const query = new URL(req.url!, 'http://placeholder').searchParams;
          const after = z.object({ updated: z.coerce.number().int().nonnegative(), id: z.string().uuid() }).strict().optional().parse(query.has('id') ? { updated: query.get('updated'), id: query.get('id') } : undefined);
          return json(res, 200, reloads.older(after));
        }
        if (path === '/api/reloads' && req.method === 'POST') {
          const user = requirePermission(req, 'control');
          const data = reloadRequest.parse(await body(req, MAX_MEDIA_FRAME));
          return json(res, 202, { jobs: reloads.enqueue(data.id, data.sessions, user.id, data.kind ?? 'reload') });
        }
        if (path === '/api/wakeup-cancel' && req.method === 'POST') {
          requirePermission(req, 'control');
          const data = z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }).strict().parse(await body(req));
          return json(res, 200, { cancelled: wakeups.cancelAny(data.ids, administrator.id) });
        }
        if (path === '/api/reloads/cancel' && req.method === 'POST') {
          const user = requirePermission(req, 'control');
          const data = reloadCancellation.parse(await body(req, MAX_MEDIA_FRAME));
          return json(res, 200, { jobs: reloads.cancel(data.ids, user.id) });
        }
        if (path === '/api/queue-preview' && req.method==='POST') {
          requirePermission(req,'control'); const {session}=z.object({session:z.string().max(400)}).strict().parse(await body(req));
          const items=[]; if(live.has(session) && content.meta(session)?.mode==='live') for(const [id,p] of queuePreviews){ if(p.session!==session)continue;
            const delivery=(store.db.prepare('SELECT status FROM commands WHERE id=?').get(id) as {status:string})?.status;
            if(delivery==='accepted'||delivery==='invoked')items.push({id,...p,delivery}); else queuePreviews.delete(id);
          } return json(res,200,{items});
        }
        if (path === '/api/switch-input' && req.method === 'POST') {
          requirePermission(req,'control');
          const input = switchInput.parse(await body(req, MAX_COMMAND_FRAME));
          const receipt = switches.enqueue(input);
          const target = switches.get(input.handoff)?.destination;
          if (target) switches.tick(target);
          return json(res,200,receipt);
        }
        if (['/api/switch-inputs', '/api/switch-stop', '/api/switch-finish', '/api/switch-retry-model'].includes(path) && req.method === 'POST') {
          requirePermission(req,'admin'); const { id } = z.object({id:z.string().uuid()}).strict().parse(await body(req));
          if (path === '/api/switch-stop') switches.stop(id);
          if (path === '/api/switch-finish') switches.finish(id);
          if (path === '/api/switch-retry-model') switches.retryExpiredModel(id);
          return json(res,200,{ inputs:switches.inputs(id) });
        }
        if (path === '/api/agy-launch-policy' && req.method === 'POST') {
          requirePermission(req, 'admin');
          const data = stageAgySkip.parse(await body(req));
          const row = store.db.prepare('SELECT * FROM sessions WHERE id=? AND machine=? AND localId=?').get(data.session, data.machine, data.localId) as unknown as Session | undefined;
          if (!row || data.enabled && !canControl(row, Date.now()) || serviceConversationPredicate()(row)) throw new HttpError(409);
          if (data.enabled) enableSkip.run(row.machine, row.localId);
          else store.db.prepare('DELETE FROM agy_skip_approvals WHERE machine=? AND localId=?').run(row.machine, row.localId);
          let jobs;
          if (data.reloadWhenIdle && live.get(row.id)?.bridgeReload) {
            try { jobs = reloads.enqueue(randomUUID(), [row.id], administrator.id); }
            catch (error) { if (!(error instanceof ReloadQueueError)) throw error; }
          }
          return json(res, 200, { requested: data.enabled, jobs });
        }
        if (path === '/api/human-input-batch' && req.method === 'POST') {
          const user = requirePermission(req, 'control');
          const data = z.object({ session: z.string().min(1).max(400), requestedAt: z.number().int().nonnegative(), inputs: z.array(z.object({
            id: z.string().uuid(), kind: z.enum(['prompt', 'follow_up']), text: z.string().min(1),
          }).strict()).min(2).max(20) }).strict().parse(await body(req, MAX_COMMAND_FRAME));
          const entry = live.get(data.session);
          if (!entry?.humanBatch || !fitsHumanBatch(data.inputs.map(i => i.text), commandFrame(entry)) || entry.ws.bufferedAmount > commandFrame(entry) * 2) throw new HttpError(409);
          const payload = store.transaction(() => {
            const commands: Command[] = [];
            for (const { id, kind, text } of data.inputs) { submitControl({ id, session: data.session, requestedAt: data.requestedAt, control: { kind, text } }, user.id, undefined, undefined, undefined, false, commands); operatorInput(id, data.session, user.id, { kind, text }); }
            const payload = JSON.stringify({ v: 1, type: 'human_input_batch', commands });
            if (Buffer.byteLength(payload) > commandFrame(entry)) throw new HttpError(413);
            return payload;
          });
          entry.ws.send(payload, error => { if (error) { entry.ws.terminate(); disconnect(entry, 'batch send failed'); } });
          return json(res, 202, { status: 'accepted', ids: data.inputs.map(i => i.id) });
        }
        if (path === '/api/control' && req.method === 'POST') {
          const user = requirePermission(req, 'control');
          const data = browserControl.parse(await body(req, MAX_COMMAND_FRAME));
          if (data.control.kind === 'resume_session' || data.control.kind === 'launch_session' || data.control.kind === 'branch_session') throw new HttpError(403);
          const existing = !!store.db.prepare('SELECT id FROM commands WHERE id=?').get(data.id);
          const endRow = data.control.kind === 'end' && !existing ? store.db.prepare('SELECT * FROM sessions WHERE id=?').get(data.session) as unknown as Session | undefined : undefined;
          const result = endRow && data.control.kind === 'end' ? endFamily(endRow, user.id, !!data.control.force, data.id) : submitControl(data, user.id);
          if (!existing && result.status === 'accepted') operatorInput(data.id, data.session, user.id, data.control);
          return json(res, existing ? 200 : result.status === 'accepted' || result.status === 'pending_threads' ? 202 : 409, result);
        }
        throw new HttpError(404);
      }
      if (req.method !== 'GET') throw new HttpError(404);
      const webDir = resolve(options.webDir ?? 'apps/web/dist');
      // Static assets come from an allowlist; every other GET is the app shell, so browser
      // paths like /m/<machine>/<session> survive refresh and deep links.
      const isAsset = /^\/(assets\/[A-Za-z0-9_.-]+|favicon.ico|sw.js|manifest.webmanifest|icon.svg|icon-(?:192|512|maskable-512).png|apple-touch-icon.png)$/.test(path ?? '');
      const file = isAsset ? resolve(webDir, '.' + (path ?? '')) : join(webDir, 'index.html');
      if (isAsset && (!file.startsWith(webDir + '/') || !existsSync(file))) throw new HttpError(404);
      const versionedAsset = /^\/assets\/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8,}\.(?:js|mjs|css|svg|wasm|woff2?)$/.test(path ?? '');
      const encoding = preferredEncoding(req); const preferred = encoding === 'br' ? '.br' : encoding === 'gzip' ? '.gz' : '';
      const fallback = encoding === 'br' && encodingQuality(req, 'gzip') > 0 ? '.gz' : '';
      const suffix = versionedAsset && preferred && existsSync(file + preferred) ? preferred : versionedAsset && fallback && existsSync(file + fallback) ? fallback : '';
      const asset = readFileSync(suffix ? file + suffix : file);
      if (isAsset) res.setHeader('Vary', 'Accept-Encoding');
      if (suffix) res.setHeader('Content-Encoding', suffix === '.br' ? 'br' : 'gzip');
      if (versionedAsset) res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      // The bundled OpenCascade worker generates bindings at runtime; the dashboard itself retains a strict CSP.
      if (/^\/assets\/step-worker-[A-Za-z0-9_-]+\.js$/.test(path ?? '')) res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'self'");
      res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' } as Record<string, string>)[extname(file)] ?? 'application/octet-stream');
      if(!isAsset){const escaped=coordinatorName.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!)); res.end(asset.toString().replace('<html lang="en">',()=>`<html lang="en" data-coordinator-name="${escaped}">`).replace('<title>Starchoir</title>',()=>`<title>${escaped}</title>`));}
      else if(path==='/manifest.webmanifest')res.end(JSON.stringify({...JSON.parse(asset.toString()),name:coordinatorName,short_name:coordinatorName})); else res.end(asset);
    } catch (error) {
      // A failed stream cannot be replaced by a JSON response once headers are sent.
      if (res.headersSent || res.destroyed) { if (!res.writableEnded && !res.destroyed) res.destroy(); return; }
      // Never log error objects: schema, transport and Pi errors can contain secrets.
      const status = error instanceof HttpError || error instanceof ReloadQueueError || error instanceof SwitchError ? error.status : 400;
      json(res, status, { error: error instanceof HttpError ? error.message : error instanceof ReloadQueueError || error instanceof SwitchError ? `${error.message}. ${HTTP_REASONS[status] ?? ''}`.trim() : HTTP_REASONS[400] });
    }
  });
  server.maxConnections = 256;
  server.requestTimeout = 180_000;
  server.headersTimeout = 20_000;
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  server.on('upgrade', (req, socket, head) => {
    if (closing) { socket.destroy(); return; }
    try {
      rate(req);
      if (req.url !== '/agent' || req.headers.origin !== undefined || (req.headers.host !== expectedHost && req.headers.host !== voice.host && !(localAgentHost !== undefined && req.headers.host === localAgentHost)) || wss.clients.size >= 200) throw new Error('Denied');
      // Agents from before the renames announce their capabilities as x-conning-* or x-pirc-* headers.
      for (const [key, value] of Object.entries(req.headers)) { const legacy = /^x-(?:conning|pirc)-(.+)$/.exec(key)?.[1]; if (legacy) req.headers[`x-starchoir-${legacy}`] ??= value; }
      wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
    } catch { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); }
  });
  wss.on('connection', (ws, req) => {
    const nonce = secret(); let entry: Live | undefined; let frames = 0; const framesByType = new Map<string, number>(); let window = Date.now();
    const authTimeout = setTimeout(() => ws.terminate(), 15_000);
    ws.on('error', () => {});
    ws.send(JSON.stringify({ v: 1, type: 'challenge', nonce }));
    ws.on('message', (raw, binary) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      try {
        if (Date.now() - window > 60_000) { frames = 0; framesByType.clear(); window = Date.now(); }
        if (binary) throw new Error('Invalid frame');
        const text = raw.toString();
        let parsed;
        try { parsed = JSON.parse(text); } catch { throw new Error('Invalid JSON frame'); }
        // Validation errors can contain untrusted values. Never log OAuth frame contents.
        const authReply = parsed?.type === 'claude_login_response';
        const checked = agentFrame.safeParse(parsed);
        if (!checked.success) throw authReply ? new Error('Invalid Claude login response') : checked.error;
        const frame = checked.data;
        const frameBytes = Buffer.byteLength(text, 'utf8');
        const contentFrame = frame.type === 'content_restore' || frame.type === 'content' || frame.type === 'content_batch' || frame.type === 'body_response';
        const largeFrame = frame.type === 'migration_response' || frame.type === 'media' || frame.type === 'file_response' || frame.type === 'peer_request' || frame.type === 'repo_profiles' || frame.type === 'heartbeat' || frame.type === 'hello';
        const limit = contentFrame ? MAX_CONTENT_FRAME : largeFrame ? MAX_MEDIA_FRAME : frame.type === 'question' && frame.request?.form ? MAX_FORM_FRAME : MAX_FRAME;
        if (frameBytes > limit) throw new Error(`Frame size limit (${frame.type}, ${frameBytes}/${limit} bytes)`);
        // A burst of tool/activity frames must not make a healthy socket look offline.
        // Heartbeats carry liveness and are never dropped; they are bounded by size and schema.
        const budget = FRAME_BUDGETS[frame.type];
        // A file reply to a request this coordinator has outstanding is already bounded by the relay's
        // pending limit; counting it would cap relayed downloads at the budget and drop their chunks.
        if (frame.type === 'heartbeat' || frame.type === 'file_response' && entry && files.expects(entry.session, frame.id)) { /* exempt */ }
        else if (budget === undefined) { if (++frames > GENERAL_FRAME_BUDGET) throw new Error(`Frame rate limit (${frame.type})`); }
        else { const used = (framesByType.get(frame.type) ?? 0) + 1; framesByType.set(frame.type, used); if (used > budget) throw new Error(`Frame rate limit (${frame.type})`); }
        if (!entry) {
          if (frame.type !== 'hello') throw new Error('Hello required');
          const record = machine(frame.machine);
          if (!record || record.revoked || !verify(null, Buffer.from(signaturePayload(nonce, frame.machine, frame.runtime)), record.publicKey, Buffer.from(frame.signature, 'base64'))) throw new Error('Auth failed');
          const id = sessionKey(frame.machine, frame.runtime, frame.summary.localId);
          // A pruned runtime with durable records is still an existing conversation,
          // never a fresh handoff destination or /new replacement.
          const existingConversation = store.db.prepare(`SELECT 1 FROM sessions WHERE machine=$machine AND localId=$localId
            UNION ALL SELECT 1 FROM conversation_records WHERE machine=$machine AND localId=$localId LIMIT 1`).get({ machine: frame.machine, localId: frame.summary.localId });
          // A runtime is bound to one local session; duplicate sockets cannot take over.
          if (live.has(id) || store.db.prepare('SELECT id FROM sessions WHERE runtime=? AND id<>?').get(frame.runtime, id)) throw new Error('Runtime conflict');
          const skip = req.headers[AGY_SKIP_HEADER];
          const loginLauncher = randomUUID();
          entry = { repoProfilesCapable: req.headers['x-starchoir-repo-profiles'] === '1', scratchpad: req.headers['x-starchoir-scratchpad'] === '1' && frame.files === true && frame.content === true, profiles: req.headers['x-starchoir-profiles'] === '1', largeCommands: req.headers['x-starchoir-large-commands'] === '1', threads: req.headers['x-starchoir-threads'] === '1' && frame.peers === true, peerPages: req.headers['x-starchoir-peer-pages'] === '1', operatorRelay: req.headers['x-starchoir-operator-relay'] === '1', claudeBusyModes: nativeIdentity(frame.summary.localId)?.harness === 'claude' && req.headers['x-starchoir-claude-busy-modes'] === '1', providerLogin:req.headers['x-starchoir-provider-login'] === '1' ? loginLauncher : undefined, providerKeys: req.headers['x-starchoir-provider-keys'] === '1', claudeLogin:req.headers['x-starchoir-claude-login'] === '1' ? loginLauncher : undefined, humanBatch: frame.receiptLookup === true && req.headers['x-starchoir-human-batch'] === '1', turnRedirect: req.headers['x-starchoir-turn-redirect'] === '1', agySkipRunning: nativeIdentity(frame.summary.localId)?.harness === 'agy' && (skip === '1' || skip === '0') ? skip === '1' : undefined, piSourceFile: req.headers['x-starchoir-pi-source-file'] === '1', exactSourceArchive: req.headers['x-starchoir-exact-source-archive'] === '1', bridgeReload: !!nativeIdentity(frame.summary.localId) && req.headers['x-starchoir-bridge-reload'] === '1', sourceArchive: req.headers['x-starchoir-source-archive'] === '1', harnesses: nativeHarness.options.filter(kind => String(req.headers['x-starchoir-harnesses'] ?? '').split(',').includes(kind)), attention: frame.attention === true, sessionFile: req.headers['x-starchoir-session-file'] === '1', ws, machine: frame.machine, runtime: frame.runtime, session: id, seen: Date.now(), connectedAt: Date.now(), peerApprovals: req.headers[PEER_APPROVAL_HEADER] === '1', compactionHold: req.headers['x-starchoir-compaction-hold'] === '1', peers: frame.peers === true, messageChannels: frame.messageChannels === true, advancedControls: frame.advancedControls === true, modelWhileBusy: frame.advancedControls === true && frame.modelWhileBusy === true, resumeSessions: frame.resumeSessions === true, branchSessions: frame.branchSessions === true && frame.content === true && (frame.resumeSessions === true || !!nativeIdentity(frame.summary.localId)), receiptLookup: frame.receiptLookup === true, launchSessions: frame.launchSessions === true && frame.advancedControls === true, launchDirectories: frame.launchSessions === true && frame.launchDirectories === true, linkedSessions: frame.linkedSessions === true, namedLaunchSessions: frame.launchSessions === true && frame.namedLaunchSessions === true, descriptiveTmux: frame.descriptiveTmux === true, migration: frame.migration === true && frame.content === true, cancelTools: frame.cancelTools === true && frame.advancedControls === true, backgroundTools: frame.backgroundTools === true, providerUsage: frame.providerUsage === true, usageProvenance: req.headers[USAGE_PROVENANCE_HEADER] === '1', toolDetails: frame.toolDetails === true && frame.content === true, thinkingControls: frame.thinkingControls === true, thinkingWhileBusy: frame.thinkingControls === true && frame.thinkingWhileBusy === true, modelCatalog: frame.modelCatalog === true, wakeups: frame.wakeups === true, wakeupRepeat: frame.wakeups === true && req.headers['x-starchoir-wakeup-repeat'] === '1', modelRequestedAt: 0, files: frame.files === true && frame.content === true, largeFileReads: frame.files === true && frame.content === true && frame.largeFileReads === true, largeFiles: frame.files === true && frame.content === true && frame.largeFiles === true, localFileImport: frame.files === true && frame.content === true && frame.localFileImport === true, localFileState: frame.localFileState, localSocket: !!localAgentHost && req.headers.host === localAgentHost && (req.socket.remoteAddress === '127.0.0.1' || req.socket.remoteAddress === '::ffff:127.0.0.1'), uploadResume: frame.uploadResume === true && frame.files === true && frame.content === true, folderApproval: frame.folderApproval === true && frame.files === true && frame.content === true, imageThumbnails:req.headers['x-starchoir-image-thumbnails'] === '1' && frame.files === true && frame.content === true, fileVersions:req.headers['x-starchoir-file-versions'] === '1' && frame.files === true && frame.content === true, folderBrowsing: frame.folderBrowsing === true && frame.files === true && frame.content === true, tree: frame.tree === true && frame.content === true, history: frame.history === true && frame.content === true, subagents: frame.subagents === true && frame.content === true, ...(frame.lifecycle ? { lifecycle: { ...frame.lifecycle, ...(req.headers['x-starchoir-clear-context'] === '1' ? { clearContext: true } : {}) } } : {}), ...(frame.slashCommands ? { slashCommands: frame.slashCommands } : {}), ...(frame.navigation ? { navigation: frame.navigation } : {}) };
          if (frame.content && !entry.files && nativeIdentity(frame.summary.localId)?.harness === 'agy') {
            entry.localAgy = legacyAgyRoot(frame.machine, frame.summary.localId, frame.summary.cwd);
          }
          const { background, ...persistentSummary } = frame.summary;
          entry.background = background;
          // Only seed on first registration of a new ACP session. On reconnect or
          // resume the reported argv can predate a staged disable.
          if (!existingConversation && entry.agySkipRunning && req.headers[AGY_NEW_SESSION_HEADER] === '1') enableSkip.run(frame.machine, frame.summary.localId);
          store.db.prepare("INSERT INTO sessions VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET summary=excluded.summary,lastSeen=excluded.lastSeen,status='online'").run(id, frame.machine, frame.runtime, frame.summary.localId, JSON.stringify(persistentSummary), entry.seen, 'online');
          usageHistory.activity(frame.machine, frame.summary.localId, frame.summary.model, frame.summary.usage, frame.summary.billing);
          const conversation = { machine: frame.machine, localId: frame.summary.localId };
          if (!existingConversation && frame.navigation) {
            const { source, command } = frame.navigation;
            const replacement = isNewSessionReplacement(store, frame.machine, source, command);
            if (replacement) { preserveSessionMetadata(store, frame.machine, source, frame.summary.localId); threads.replace({ machine: frame.machine, localId: source }, conversation); }
            if (replacement || isNewSessionReplacement(store, frame.machine, source, command, 'fork')) workspaces.inherit({ machine: frame.machine, localId: source }, conversation);
          }
          if (frame.summary.launchId) {
            let handoffOrigin: string | undefined;
            const switching = switches.get(frame.summary.launchId);
            if (!existingConversation && (!switching || switching.phase === 'waiting' && switching.cwd === frame.summary.cwd && launchIdentity.safeParse(conversation.localId).success && !serviceConversationPredicate()(conversation))) store.transaction(() => {
              const link = store.db.prepare('UPDATE launch_handoffs SET destination=?,destinationSession=? WHERE id=? AND machine=? AND harness=? AND destination IS NULL RETURNING source').get(conversation.localId, id, frame.summary.launchId!, frame.machine, nativeIdentity(conversation.localId)?.harness ?? 'pi');
              if (link && switching) store.db.prepare('UPDATE harness_switches SET destination=? WHERE id=?').run(id,switching.id);
              if (link) workspaces.inherit({ machine: frame.machine, localId: String(link.source) }, conversation);
              handoffOrigin = link ? String(link.source) : undefined;
            });
            labels.applyLaunch(frame.summary.launchId, frame.machine, frame.summary.localId);
            // A launch's own label wins; the handoff source fills in label, project and recency otherwise.
            if (handoffOrigin) preserveSessionMetadata(store, frame.machine, handoffOrigin, frame.summary.localId);
            workspaces.applyLaunch(frame.summary.launchId, conversation);
            const owed = threads.applyLaunch(frame.summary.launchId, conversation);
            if (owed) setTimeout(() => deliverThreadStart(owed.id, id), 1000);
          }
    recency.register(frame.machine, frame.summary);
          workPulse.observeSummary(frame.machine, frame.summary.localId, frame.summary, false);
          live.set(id, entry);
          clearTimeout(authTimeout);
          const lineage = `${frame.machine}/${frame.summary.localId}`;
          const generation = content.begin(id, frame.content === undefined ? 'legacy' : frame.content ? 'live' : 'disabled', lineage);
          if (frame.content && acpHarness(nativeIdentity(frame.summary.localId)?.harness) && req.headers['x-starchoir-content-restore'] === '1') entry.restore = { generation, bytes: 0, rows: [] };
          const stateDir = candidateLocalFileState({ machine: frame.machine } as Session, entry);
          if (stateDir) try { const directory = join(stateDir, 'incoming'); privateDir(directory); const probeId = randomUUID(); const probePath = join(directory, `probe-${probeId}`); const value = secret(); writePrivate(probePath, value, true); const target = entry; const timer = setTimeout(() => clearLocalProbe(target), 15_000); entry.localProbe = { id: probeId, path: probePath, expected: hash(value), timer }; } catch { /* The relay remains available. */ }
          ws.send(JSON.stringify({ v: 1, type: 'registered', heartbeatMs, ...(entry.repoProfilesCapable ? { repoProfiles: true } : {}), ...(req.headers['x-starchoir-records'] === '1' ? { records: true } : {}), ...(req.headers['x-starchoir-claude-modes'] === '1' ? { claudeModes: true } : {}), ...(acpHarness(nativeIdentity(frame.summary.localId)?.harness) && (skip === '1' || skip === '0') ? { agyPolicy: true } : {}), ...(req.headers['x-starchoir-agy-forms'] === '1' ? { agyForms: true } : {}), ...(req.headers['x-starchoir-background-activity'] === '1' ? { backgroundActivity: true } : {}), ...(req.headers['x-starchoir-approval-modes'] === '1' ? { approvalModes: true } : {}), ...(req.headers['x-starchoir-context-settings'] === '1' ? { contextSettings: true } : {}), ...(req.headers['x-starchoir-pi-budgets'] === '1' ? { piBudgets: true } : {}), ...(req.headers['x-starchoir-goals']==='1' && frame.content ? {goals:true} : {}), ...(req.headers['x-starchoir-session-file']==='1' ? {sessionFile:true} : {}), ...(req.headers['x-starchoir-focus']==='1' ? {focus:true} : {}), ...(entry.attention ? { attention: true } : {}), ...(entry.localProbe ? { localFileProbe: entry.localProbe.id } : {}), ...(frame.peers ? { peers: true } : {}), ...(entry.toolDetails ? { toolDetails: true } : {}), ...(entry.wakeups ? { wakeups: true } : {}), ...(entry.wakeupRepeat ? { wakeupRepeat: true } : {}), ...(entry.operatorRelay ? { operatorRelay: true } : {}), ...(entry.threads ? { threads: true } : {}), ...(req.headers[SESSION_ARCHIVE_HEADER] === '1' ? { sessionArchive: true } : {}), ...(req.headers[THREAD_ANSWER_HEADER] === '1' ? { threadAnswers: true } : {}), ...(req.headers[FILE_CHANGES_HEADER] === '1' ? { fileChanges: true } : {}), ...(req.headers[SESSION_SWITCH_HEADER] === '1' ? { sessionSwitch: true } : {}), ...(req.headers['x-starchoir-secret-forms'] === '1' ? { secretForms: true } : {}), ...(req.headers['x-starchoir-forms'] === '1' ? { forms: true } : {}), ...(frame.content ? { capture: { generation, ...(entry.claudeBusyModes ? { permissionReceipts: true } : {}), ...(req.headers['x-starchoir-approval-tool-ids'] === '1' ? { approvalToolIds: true } : {}), ...(entry.restore ? { restore: true } : {}), ...(req.headers['x-starchoir-message-bodies'] === '1' ? { messageBodies: true } : {}) } } : {}) }));
          sendProfile(entry, conversation);
          if (req.headers['x-starchoir-workflows'] === '1') ws.send(JSON.stringify({ v: 1, type: 'workflows_ready' }));
          if (req.headers['x-starchoir-channels'] === '1') ws.send(JSON.stringify({ v: 1, type: 'channels_ready' }));
          if (agentMail && req.headers['x-starchoir-mail'] === '1') {
            entry.mailTools = true;
            ws.send(JSON.stringify({ v: 1, type: 'mail_ready' }));
          }
          requestUncertainReceipts(entry);
          if (record.peers && entry.peers && entry.messageChannels && req.headers['x-starchoir-peer-recovery'] === '1') {
            entry.peerRecovery = new PeerRecovery(store.db, frame.machine, frame.summary.localId, data => ws.send(data));
            entry.peerRecovery.next();
          }
          if (frame.summary.launchId) switches.tick(entry.session);
          return;
        }
        if (machine(entry.machine)?.revoked) throw new Error('Revoked');
        // Any authenticated, schema-valid frame proves the socket is alive, not just heartbeats.
        entry.seen = Date.now();
        if (frame.type === 'repo_profiles') {
          if (!entry.repoProfilesCapable) throw new Error('Repository profiles unsupported');
          if (frame.report.status === 'ok' && !repoProfilesFile.safeParse({ profiles: frame.report.profiles }).success) throw new Error('Invalid repository profiles');
          entry.repoProfiles = frame.report;
          const row = store.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(entry.session) as unknown as Conversation;
          sendProfile(entry, row);
        } else if (frame.type === 'local_file_proof') {
          if (!entry.localProbe) return;
          if (frame.id !== entry.localProbe.id || frame.proof !== entry.localProbe.expected) throw new Error('Invalid local file proof');
          entry.localVerified = true; clearLocalProbe(entry);
        } else if (frame.type === 'peer_request') {
          if (live.get(entry.session) !== entry) throw new Error('Stale socket');
          const active = entry;
          const respond = (result: PeerResult) => {
            if (live.get(active.session) !== active || ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > MAX_FRAME * 2) return;
            const payload = JSON.stringify({ v: 1, type: 'peer_response', id: frame.id, result });
            if (Buffer.byteLength(payload) <= MAX_FRAME) ws.send(payload);
            else ws.send(JSON.stringify({ v: 1, type: 'peer_response', id: frame.id, result: { kind: 'error', error: 'limited' } }));
          };
          const result = peer(entry, frame.operation);
          if (result instanceof Promise) void result.then(respond, () => respond({ kind: 'error', error: 'unavailable' }));
          else respond(result);
        } else if (frame.type === 'heartbeat') {
          const row = store.db.prepare('SELECT localId FROM sessions WHERE id=?').get(entry.session) as { localId: string };
          if (row.localId !== frame.summary.localId) throw new Error('Wrong local session');
          entry.seen = Date.now();
          for(const [id,p] of queuePreviews) if(p.session===entry.session){ if(content.meta(p.session)?.mode!=='live' || Date.now()-p.createdAt>3600000 || (!frame.summary.pending && (p.seenPending || frame.summary.state==='idle' || Date.now()-p.createdAt>30000)))queuePreviews.delete(id); else if(frame.summary.pending)p.seenPending=true; }
          observeCompaction(entry, frame.summary);
          operatorTurns.observe(entry.session, frame.summary);
          // A thread waiting on its own background jobs has not finished the parent's work yet.
          const ended = threadTurns.observe(entry.session, frame.summary.background?.jobs ? { ...frame.summary, state: 'working' } : frame.summary);
          deliverDispatcherResults(entry, frame.summary);
          if (frame.summary.state === 'idle') activity.get(entry.session)?.interrupt();
          const { background, ...persistentSummary } = frame.summary;
          entry.background = background;
          const serialized = JSON.stringify(persistentSummary);
          if (heartbeatSummaries.get(entry) !== serialized) {
            store.db.prepare('UPDATE sessions SET summary=? WHERE id=? AND summary<>?').run(serialized, entry.session, serialized);
            // A rename reaches the older runtimes of the same conversation too, so no view that holds one shows the old name.
            const name = persistentSummary.name, earlier = heartbeatSummaries.get(entry);
            if (name && (!earlier || (JSON.parse(earlier) as Summary).name !== name)) shareConversationName(entry.machine, row.localId, name);
            heartbeatSummaries.set(entry, serialized);
            usageHistory.activity(entry.machine, frame.summary.localId, frame.summary.model, frame.summary.usage, frame.summary.billing);
          }
          if (ended) { const session = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(entry.session) as unknown as Session | undefined; if (session) reportTurn(session, ended.started, ended.command); }
          reapCompletedThread({ id: entry.session, machine: entry.machine, localId: row.localId }, frame.summary, entry);
          recency.observe(entry.machine, frame.summary);
          workPulse.observeSummary(entry.machine, frame.summary.localId, frame.summary, false);
        } else if (frame.type === 'archive_ready') {
          if (!entry.history || content.meta(entry.session)?.mode !== 'live') throw new Error('Archive indexing unavailable');
          backfillArchive(entry.session, entry);
        } else if (frame.type === 'usage_response') {
          if (!entry.providerUsage) throw new Error('Usage capability required');
          usages.response(entry.session, ws, frame.id, frame.result);
        } else if (frame.type === 'history_response') {
        if (!entry.history) throw new Error('History sharing disabled');
        history.response(entry.session, frame.id, frame.page);
        archiveHistory.response(entry.session, frame.id, frame.page);
      } else if (frame.type === 'tool_find_response') {
          if (!entry.toolDetails) throw new Error('Tool search disabled');
          toolSearch.response(entry.session, ws, frame.id, frame.match, frame.partial);
        } else if (frame.type === 'archive_search_response') {
          if (!entry.history) throw new Error('Archive search disabled');
          archiveSearch.response(entry.session, ws, frame.id, frame.match);
        } else if (frame.type === 'body_response') {
          messageBodies.response(entry.session, frame.id, frame.page);
        } else if (frame.type === 'tool_response') {
          if (!entry.toolDetails || frame.row && frame.row.kind !== 'tool') throw new Error('Tool details disabled');
          toolDetails.response(entry.session, frame.id, frame.row as Extract<import('../../../packages/protocol/src/index.ts').ContentRow, { kind: 'tool' }> | null);
        } else if (frame.type === 'tree_response') {
          if (!entry.tree) throw new Error('Tree sharing disabled');
          tree.response(entry.session, frame.id, frame.page);
        } else if (frame.type === 'migration_response') {
          if (!entry.migration) throw new Error('Migration capability required');
          migrationRelay.response(entry.session, frame.id, frame.result);
        } else if (frame.type === 'linked_sessions_response') {
          if (!entry.linkedSessions) throw new Error('Linked sessions capability required');
          linked.response(entry.session, ws, frame.id, frame.result);
        } else if (frame.type === 'provider_login_response') {
          if (entry.providerLogin && entry.launchSessions) providerRelay.response(ws,frame.id,frame.result);
        } else if (frame.type === 'claude_login_response') {
          if (entry.claudeLogin && entry.launchSessions) claudeRelay.response(ws,frame.id,frame.result);
        } else if (frame.type === 'directory_response') {
          if (!entry.launchDirectories) throw new Error('Directory capability required');
          directories.response(entry.session, ws, frame.id, frame.result);
        } else if (frame.type === 'file_response') {
          if (!entry.files) throw new Error('File sharing disabled');
          files.response(entry.session, frame.id, frame.result);
        } else if (frame.type === 'models') {
          if (!entry.modelCatalog) throw new Error('Model catalog capability required');
          models.apply(entry.session, frame);
          if (frame.complete) switches.tick(entry.session);
        } else if (frame.type === 'subagents') {
          if (!entry.subagents || content.meta(entry.session)?.mode !== 'live') throw new Error('Subagent sharing not negotiated');
          subagents.set(entry.session, frame.snapshot, frame.continued);
        } else if (frame.type === 'question') {
          if (frame.request) {
            const request = frame.request;
          const attempt = store.db.prepare('SELECT id FROM native_approval_attempts WHERE session=?').get(entry.session) as { id: string } | undefined;
          if (!request.native || attempt?.id !== request.id) store.db.prepare('DELETE FROM native_approval_attempts WHERE session=?').run(entry.session);
          questions.set(entry.session, request.native ? { ...request, native: { kind: request.native.kind, since: request.native.since, ...(request.native.notes ? { notes: true } : {}), ...(request.native.inputBody ? { inputBody: request.native.inputBody } : {}), ...(request.native.blocked ? { blocked: request.native.blocked } : {}), ...(attempt?.id === request.id ? { delivery: 'submitted' as const } : {}) } } : request);
            routeQuestion(entry, request);
          }
          else { questions.delete(entry.session); store.db.prepare('DELETE FROM native_approval_attempts WHERE session=?').run(entry.session); }
        } else if (frame.type === 'todos') {
          if (content.meta(entry.session)?.mode !== 'live') throw new Error('Content sharing disabled');
          const merged = frame.continued ? [...(todos.get(entry.session) ?? []), ...frame.tasks] : frame.tasks;
          todos.set(entry.session, merged);
          const row = store.db.prepare('SELECT localId FROM sessions WHERE id=?').get(entry.session) as { localId: string } | undefined;
          if (row) workPulse.saveTodos(entry.machine, row.localId, merged);
        } else if (frame.type === 'event') {
          if (frame.event === 'waiting_for_user' && !waitingPush.has(entry.session)) {
            const session = entry.session; const runtime = entry.runtime;
            waitingPush.set(session, setTimeout(() => {
              if (!live.has(session) || !waitingPush.has(session) || questions.has(session)) return;
              const summary = JSON.parse((store.db.prepare('SELECT summary FROM sessions WHERE id=?').get(session) as { summary: string }).summary) as Summary;
              waitingPush.set(session, null);
              push.notify({ key: `${runtime}/waiting/${Date.now()}`, session, name: summary.name ?? harnessLabel(nativeIdentity(summary.localId)?.harness), current: () => waitingPush.has(session) && !questions.has(session) });
            }, 750));
          } else if (['user_ready', 'run_settled'].includes(frame.event)) { clearTimeout(waitingPush.get(entry.session) ?? undefined); waitingPush.delete(entry.session); }
          if (frame.event === 'waiting_for_user' || frame.event === 'compacted') {
            const row = store.db.prepare('SELECT summary FROM sessions WHERE id=?').get(entry.session) as { summary: string };
            recency.milestone(entry.machine, JSON.parse(row.summary) as Summary, frame.event);
          }
          if (frame.event === 'run_started' || frame.event === 'run_settled') {
            const row = store.db.prepare('SELECT summary FROM sessions WHERE id=?').get(entry.session) as { summary: string };
            const summary = JSON.parse(row.summary) as Summary;
            if (frame.event === 'run_settled') {
              recency.observe(entry.machine, summary, true);
              workPulse.observeSummary(entry.machine, summary.localId, summary, true);
              const started = runStarts.get(entry.session); runStarts.delete(entry.session);
              // Only runs long enough that the user has likely looked away are worth a notification. A thread another session
              // started reports to that parent, which tells the user what matters.
              const thread = threads.get({ machine: entry.machine, localId: summary.localId });
              const reportsToParent = thread?.creator === 'agent' && !!thread.parentLocalId;
              if (started && Date.now() - started >= LONG_RUN_MS && !questions.has(entry.session) && !reportsToParent) {
                const session = entry.session; const minutes = Math.max(1, Math.round((Date.now() - started) / 60_000));
                push.notify({ key: `${entry.runtime}/finished/${started}`, session, name: summary.name ?? harnessLabel(nativeIdentity(summary.localId)?.harness), finished: { body: `Done after ${minutes} min. Open the session to see the result.` }, current: () => live.has(session) && !runStarts.has(session) });
              }
            } else { recency.start(entry.machine, summary); workPulse.noteRunStarted(entry.machine, summary.localId); if (!runStarts.has(entry.session)) runStarts.set(entry.session, Date.now()); }
          }
          const events = activity.get(entry.session) ?? new ActivityLog();
          events.add(frame.event, frame.tool);
          activity.set(entry.session, events);
        } else if (frame.type === 'content_batch' || frame.type === 'content_restore') {
          let rows = frame.rows, seq = 1, dropped = 0;
          if (frame.type === 'content_restore') {
            const restore = entry.restore;
            if (!restore || restore.generation !== frame.generation || restore.rows.length + rows.length > MAX_NATIVE_CAPTURE_ROWS) throw Error('Invalid capture restore');
            // In-flight restores are bounded separately from published content. No
            // partial snapshot (or partially replaced durable tail) escapes this socket.
            const staged = [...live.values()].reduce((sum, agent) => sum + (agent.restore?.bytes ?? 0), 0);
            if (staged + frameBytes > MAX_GLOBAL_CONTENT) { ws.terminate(); return; }
            restore.bytes += frameBytes; restore.rows.push(...rows);
            if (!frame.final) return;
            rows = restore.rows; entry.restore = undefined;
          } else {
            if (!entry.toolDetails || entry.restore) throw new Error('Content batching disabled');
            seq = frame.seq; dropped = frame.dropped;
          }
          const summary = JSON.parse((store.db.prepare('SELECT summary FROM sessions WHERE id=?').get(entry.session) as { summary: string }).summary) as Summary;
          const indexed: { row: ContentRow; at: number }[] = [];
          for (let index = 0; index < rows.length; index++) {
            const item = rows[index];
            if (content.apply(entry.session, frame.generation, seq + index, index ? 0 : dropped, item.row, { history: item.history, at: item.at, lazyTools: entry.toolDetails, deferPersistence: true })) {
              if (frame.type !== 'content_restore' || !item.history) {
                recency.message(entry.machine, summary, item.row, item.history, item.at);
                workPulse.noteAssistantMessage(entry.machine, summary.localId, item.row, !!item.history);
              }
              indexed.push({ row: item.row, at: item.at ?? Date.now(), ...(item.history ? { history: true } : {}) });
            }
          }
          if (indexed.length) archiveIndex.queue(entry.machine, summary.localId, indexed);
          content.flushPersistence(entry.session);
        } else if (frame.type === 'content') {
          if (entry.restore) throw Error('Incomplete capture restore');
          if (content.apply(entry.session, frame.generation, frame.seq, frame.dropped, frame.row, { history: frame.history, at: frame.at, lazyTools: entry.toolDetails })) {
            const row = store.db.prepare('SELECT summary FROM sessions WHERE id=?').get(entry.session) as { summary: string };
            const summary = JSON.parse(row.summary) as Summary;
            recency.message(entry.machine, summary, frame.row, frame.history, frame.at);
            workPulse.noteAssistantMessage(entry.machine, summary.localId, frame.row, !!frame.history);
            archiveIndex.queue(entry.machine, summary.localId, [{ at: frame.at ?? Date.now(), row: frame.row, ...(frame.history ? { history: true } : {}) }]);
          }
        } else if (frame.type === 'receipt_response') {
          if (live.get(entry.session) !== entry) throw new Error('Stale receipt response');
          const runtimeSession = entry.session;
          if (entry.peerRecovery?.receive(frame.id, frame.receipts, (id, outcome) => {
            // Recovered input runs in the thread's new runtime, so its turn is tracked there.
            peerUndelivered(id, outcome); threadStepResult(id, outcome); parentInput(id, runtimeSession);
          })) return;
          const pending = entry.receiptPending; if (!pending || pending.id !== frame.id) return;
          const seen = new Set<string>(); const resolved = new Set<string>();
          const update = store.db.prepare("UPDATE commands SET status=? WHERE id=? AND session=? AND runtime=? AND seq=? AND status='uncertain'");
          // Reserved without an outcome: the connected runtime still holds the input, so it stays accepted.
          const holding = store.db.prepare("UPDATE commands SET expires=? WHERE id=? AND session=? AND runtime=? AND seq=? AND status='accepted'");
          for (const receipt of frame.receipts) {
            if (seen.has(receipt.id) || pending.commands.get(receipt.id) !== receipt.seq) throw new Error('Wrong receipt scope'); seen.add(receipt.id);
            if (!receipt.outcome && entry.compactionHold) holding.run(Date.now() + COMMAND_TTL, receipt.id, entry.session, entry.runtime, receipt.seq);
            if (!receipt.outcome || receipt.outcome === 'uncertain') continue;
            if (update.run(receipt.outcome, receipt.id, entry.session, entry.runtime, receipt.seq).changes) resolved.add(receipt.id);
          }
          // No ledger entry for an expired command: the agent never reserved it and will reject it
          // as expired or replayed, so it can no longer run.
          const expired = store.db.prepare("UPDATE commands SET status='rejected_expired' WHERE id=? AND session=? AND runtime=? AND seq=? AND status='uncertain' AND expires<?");
          for (const [id, seq] of pending.commands) if (!seen.has(id) && expired.run(id, entry.session, entry.runtime, seq, Date.now()).changes) resolved.add(id);
          entry.receiptPending = undefined;
          // Receipts resolve in bulk after a reconnect: only the newest invoked input can own the current turn.
          const newest = store.db.prepare("SELECT id FROM commands WHERE session=? AND kind IN ('prompt','steer','follow_up','redirect') AND status='invoked' ORDER BY seq DESC LIMIT 1").get(entry.session) as { id: string } | undefined;
          if (newest && resolved.has(newest.id)) operatorTurns.settled(newest.id, entry.session, true);
          switches.resume(resolved);
          for (const id of resolved) {
            const { status } = store.db.prepare('SELECT status FROM commands WHERE id=?').get(id) as { status: string };
            peerUndelivered(id, status); threadStepResult(id, status); parentInput(id);
          }
        } else if (frame.type === 'result') {
          const row = store.db.prepare('SELECT * FROM commands WHERE id=?').get(frame.id) as unknown as CommandRow | undefined;
          if (!row || row.session !== entry.session || row.runtime !== entry.runtime || row.seq !== frame.seq) throw new Error('Unsolicited result');
          // A late result (one that settled across a reconnect) may find the command already unconfirmed.
          if (row.status === 'accepted' || row.status === 'uncertain' || row.status === 'unconfirmed') {
            store.db.prepare('UPDATE commands SET status=? WHERE id=?').run(frame.outcome, row.id);
            peerUndelivered(row.id, frame.outcome); parentInput(row.id);
            if (OPERATOR_INPUT_KINDS.has(row.kind)) operatorTurns.settled(row.id, row.session, frame.outcome === 'invoked');
            if (row.kind === 'resume_session' || row.kind === 'launch_session' || row.kind === 'branch_session') store.db.prepare("UPDATE launches SET status=? WHERE id=? AND status IN ('accepted','uncertain')").run(frame.outcome === 'invoked' ? 'launched' : frame.outcome, row.id);
            if ((row.kind === 'launch_session' || row.kind === 'branch_session') && frame.outcome !== 'invoked') threads.cancel(row.id);
            threadStepResult(row.id, frame.outcome);
            if (['source_archive', 'model', 'prompt', 'end'].includes(row.kind)) {
              if (row.status === 'uncertain') switches.resume(new Set([row.id]));
              switches.tick(entry.session);
            }
          }
          else if (row.status !== frame.outcome) throw new Error('Conflicting result');
          if (entry.compaction?.command === frame.id) {
            if (frame.outcome !== 'invoked') entry.compaction = undefined;
            else if (entry.compaction.started) observeCompaction(entry, JSON.parse((store.db.prepare('SELECT summary FROM sessions WHERE id=?').get(entry.session) as { summary: string }).summary) as Summary);
          }
        } else if (frame.type === 'media') {
          content.applyMedia(entry.session, frame.generation, frame.rowId, frame.mime, frame.data, frame.seq);
        } else if (frame.type === 'record_request') {
          if (live.get(entry.session) !== entry || req.headers['x-starchoir-records'] !== '1') throw new Error('Record scope unavailable');
          if (ws.bufferedAmount > MAX_FRAME * 2) return;
          const response = JSON.stringify({ v: 1, type: 'record_response', id: frame.id, result: records.apply(entry.session, frame.operation) });
          ws.send(Buffer.byteLength(response) <= commandFrame(entry) ? response : JSON.stringify({ v: 1, type: 'record_response', id: frame.id, result: { kind: 'error', error: 'limited' } }));
          return;
        } else if (frame.type === 'workflow_request') {
          if (live.get(entry.session) !== entry || req.headers['x-starchoir-workflows'] !== '1') throw new Error('Workflow scope unavailable');
          if (ws.bufferedAmount > MAX_FRAME * 2) return;
          const response = JSON.stringify({ v: 1, type: 'workflow_response', id: frame.id, result: workflows.apply(entry.session, frame.operation) });
          ws.send(Buffer.byteLength(response) <= commandFrame(entry) ? response : JSON.stringify({ v: 1, type: 'workflow_response', id: frame.id, result: { kind: 'error', error: 'limited', message: 'The reply is too large for this connection.' } }));
          return;
        } else if (frame.type === 'mail_request') {
          const active = entry;
          if (!agentMail || !active.mailTools || live.get(active.session) !== active) throw new Error('Mail scope unavailable');
          const source = mailSession(active.session);
          if (!source || source.machine !== active.machine || source.runtime !== active.runtime) throw new Error('Stale mail session');
          void agentMail.session(source, frame.operation).then(result => {
            if (live.get(active.session) !== active || ws.readyState !== WebSocket.OPEN) return;
            const response = JSON.stringify({ v: 1, type: 'mail_response', id: frame.id, result });
            ws.send(Buffer.byteLength(response) <= MAX_FRAME ? response : JSON.stringify({ v: 1, type: 'mail_response', id: frame.id, result: { error: 'limited' } }));
          });
        } else if (frame.type === 'channel_request') {
          if (live.get(entry.session) !== entry || req.headers['x-starchoir-channels'] !== '1') throw new Error('Channel scope unavailable');
          if (ws.bufferedAmount > MAX_FRAME * 2) return;
          // Publishing reaches other sessions, so it follows the machine's peer messaging switch.
          const result = frame.operation.action === 'publish' && !machine(entry.machine)?.peers ? { kind: 'error', error: 'denied', message: 'Peer messaging is off for this machine.' } : channels.apply(entry.session, frame.operation);
          const response = JSON.stringify({ v: 1, type: 'channel_response', id: frame.id, result });
          ws.send(Buffer.byteLength(response) <= commandFrame(entry) ? response : JSON.stringify({ v: 1, type: 'channel_response', id: frame.id, result: { kind: 'error', error: 'limited', message: 'The reply is too large for this connection.' } }));
          return;
        } else if (frame.type === 'project_state_request') {
          const state = projects.state(); const membership = workspaces.snapshot();
          const source = store.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(entry.session) as Pick<Session, 'machine' | 'localId'>;
          const scope = membership(source); const assignments = state.assignments.filter(row => membership(row) === scope);
          const assigned = new Map(assignments.map(row => [JSON.stringify([row.machine, row.localId]), row.projectId])); const service = serviceConversationPredicate();
          const sessions = (store.db.prepare('SELECT * FROM sessions ORDER BY lastSeen DESC LIMIT 1000').all() as unknown as Session[]).filter(row => live.has(row.id) && membership(row) === scope && !service(row)).map(row => {
            const summary = JSON.parse(row.summary) as Summary; const online = live.get(row.id);
            return { machine: row.machine, localId: row.localId, name: summary.name || summary.cwd.split(/[\\/]/).filter(Boolean).at(-1) || summary.cwd, cwd: summary.cwd, status: online && Date.now() - online.seen < liveWindow ? 'online' as const : 'stale' as const, state: summary.state, projectId: assigned.get(JSON.stringify([row.machine, row.localId])) ?? null, lastSeen: row.lastSeen };
          });
          ws.send(JSON.stringify({ v: 1, type: 'project_state_response', id: frame.id, state: { ...state, assignments, projects: state.projects.map(({ order: _order, ...project }) => project), sessions } }));
        } else if (frame.type === 'project_apply_request') {
          let result: { created: number; updated: number; assignments: number } | { error: 'invalid' | 'denied' };
          const source = store.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(entry.session) as Pick<Session, 'machine' | 'localId'>;
          const membership = workspaces.snapshot(); const scope = membership(source);
          try { result = frame.plan.assignments.some(row => membership(row) !== scope) ? { error: 'denied' } : projects.applyPlan(frame.plan); } catch { result = { error: 'invalid' }; }
          refreshProfiles();
          ws.send(JSON.stringify({ v: 1, type: 'project_apply_response', id: frame.id, result }));
        } else if (frame.type === 'wakeup_request') {
          if (!entry.wakeups) throw new Error('Wake-up capability required');
          const agentWakeup = agentWakeups(entry.wakeupRepeat);
          let result: { wakeup: Wakeup | null; active: Wakeup[]; error?: 'invalid' | 'limited' | 'unavailable' } = { wakeup: null, active: [] };
          try { if (frame.repeat && !entry.wakeupRepeat) throw new WakeupError(400); result = wakeups.submit(entry.session, frame, administrator.id); }
          catch (error) { result.error = error instanceof WakeupError && error.status === 429 ? 'limited' : error instanceof WakeupError ? 'invalid' : 'unavailable'; }
          ws.send(JSON.stringify({ v: 1, type: 'wakeup_response', id: frame.id, ...result, wakeup: result.wakeup && agentWakeup(result.wakeup), active: result.active.map(agentWakeup) }));
        } else if (frame.type === 'wakeup_cancel_request') {
          if (!entry.wakeups) throw new Error('Wake-up capability required');
          const agentWakeup = agentWakeups(entry.wakeupRepeat);
          let result: { cancelled: string[]; active: Wakeup[]; error?: 'invalid' | 'limited' | 'unavailable' } = { cancelled: [], active: [] };
          try { result = wakeups.cancel(entry.session, frame, administrator.id); }
          catch (error) { result.error = error instanceof WakeupError && error.status === 429 ? 'limited' : error instanceof WakeupError ? 'invalid' : 'unavailable'; }
          ws.send(JSON.stringify({ v: 1, type: 'wakeup_cancel_response', id: frame.id, ...result, active: result.active.map(agentWakeup) }));
        } else throw new Error('Unexpected frame');
      } catch (error) {
        const issues = (error as { issues?: { path: PropertyKey[]; message: string }[] })?.issues;
        const reason = issues ? issues.slice(0, 4).map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ').slice(0, 300) : error instanceof Error ? error.message.slice(0, 120) : 'unknown';
        // Dropping an established session over one rejected frame turns a local glitch into
        // "Remote: denied" and loses all sharing until the operator reconnects by hand.
        // The reason can quote keys an unauthenticated client chose: log it quoted, and keep it out of channel events.
        if (entry) { console.error(`Agent frame ignored (${entry.session.split('/').at(-1)?.slice(0, 8)}): ${JSON.stringify(reason)}`); return; }
        console.error(`Agent handshake rejected: ${JSON.stringify(reason)}`);
        try { channels.internal({ key: 'handshake/rejected', status: 'info', severity: 'warning', title: 'Agent handshake rejected', summary: 'An agent connection was rejected during its handshake. The coordinator log has the reason.' }); } catch { /* The log line above still records it. */ }
        ws.close(1008, 'Protocol or authorization failure');
      }
    });
    ws.on('close', (code, reason) => { clearTimeout(authTimeout); if (entry) disconnect(entry, `socket closed ${code}${reason.length ? ` ${reason.toString().slice(0, 120)}` : ''}`); });
  });
  // Retention scans the large tables, so it runs hourly, first a minute after start.
  const PRUNE_INTERVAL = 3600_000;
  let lastPrune = Date.now() - PRUNE_INTERVAL + 60_000, lastExpire = 0, lastSweep = Date.now();
  const timer = setInterval(() => {
    workspaceApprovals.prune(); workflowApprovals.prune();
    const now = Date.now();
    // A stalled event loop cannot process buffered heartbeats until it yields.
    const delayedSweep = now - lastSweep >= heartbeatMs * 6;
    lastSweep = now;
    for (const entry of live.values()) {
      if (machine(entry.machine)?.revoked) { entry.ws.send(JSON.stringify({ v: 1, type: 'revoke' })); entry.ws.terminate(); disconnect(entry, 'machine revoked'); }
      else if (!delayedSweep && now - entry.seen >= sweepWindow) { entry.ws.terminate(); disconnect(entry, `heartbeat timeout (${Math.round((now - entry.seen) / 1000)}s)`); }
    }
    // An agent that holds steering or follow-ups past a compaction confirms, before they would expire, that it still has them.
    for (const entry of live.values()) if (entry.compactionHold && entry.receiptLookup && live.get(entry.session) === entry && entry.ws.readyState === WebSocket.OPEN)
      sendReceiptRequest(entry, store.db.prepare("SELECT id,seq FROM commands WHERE session=? AND runtime=? AND status='accepted' AND kind IN ('steer','follow_up') AND expires<? ORDER BY created LIMIT 20").all(entry.session, entry.runtime, now + 20_000) as { id: string; seq: number }[]);
    store.db.prepare("UPDATE launches SET status='uncertain' WHERE status='accepted' AND id IN (SELECT id FROM commands WHERE status='accepted' AND expires<?)").run(now);
    store.db.prepare("UPDATE commands SET status='uncertain' WHERE status='accepted' AND expires<?").run(now);
    for (const entry of live.values()) requestUncertainReceipts(entry);
    threads.settleEnds();
    switches.tick();
    reloads.tick();
    wakeups.tick();
    channels.tick();
    try { channelHealth(now); } catch { /* Health events are best effort. */ }
    // Activity lasts only while connected; memory never accumulates offline runtime histories.
    for (const id of activity.keys()) if (!live.has(id)) activity.delete(id);
    if (now - lastPrune > PRUNE_INTERVAL) { store.prune(now); content.prune(new Set((store.db.prepare('SELECT id FROM sessions').all() as { id: string }[]).map(row => row.id))); lastPrune = lastExpire = now; }
    else if (now - lastExpire > 60_000) { store.expire(now); lastExpire = now; }
  }, Math.min(heartbeatMs, 1000));
  // Agents drop a coordinator that stops answering pings for 45 s; record long stalls.
  let tickAt = performance.now();
  const stallTimer = setInterval(() => { const now = performance.now(), lag = now - tickAt - 1000; tickAt = now; if (lag > 5000) console.error(`Event loop stalled ${Math.round(lag / 1000)}s`); }, 1000);
  stallTimer.unref();
  // Keep the weekly history going while no dashboard is open: one reading per machine and provider every 10 minutes.
  const usageTimer = setInterval(() => {
    const now = Date.now(); const chosen = new Map<string, [Session, Live]>();
    for (const entry of live.values()) {
      if (!entry.providerUsage) continue;
      const row = store.db.prepare('SELECT * FROM sessions WHERE id=?').get(entry.session) as unknown as Session | undefined;
      const model = row && (JSON.parse(row.summary) as Summary).model;
      if (row && model && canControl(row, now)) chosen.set(JSON.stringify([row.machine, model.slice(0, model.indexOf('/'))]), [row, entry]);
    }
    for (const [row, entry] of chosen.values()) void readUsage(row, entry, false).catch(() => {});
  }, 10 * 60_000);
  usageTimer.unref();
  return {
    server, store, inventory, liveContent: content,
    async listen() { await new Promise<void>(resolve => server.listen(options.port ?? 8787, options.host ?? '127.0.0.1', resolve)); return (server.address() as { port: number }).port; },
    close() {
      return closing ??= (async () => {
        clearInterval(timer); clearInterval(stallTimer); clearInterval(usageTimer); if (resumeOfferTimer) clearInterval(resumeOfferTimer); if (familyEndTimer) clearInterval(familyEndTimer); peerGrants.close();
        for (const timer of waitingPush.values()) clearTimeout(timer ?? undefined);
        waitingPush.clear();
        // Stop admission before awaiting jobs. Partial HTTP requests must not hold shutdown open.
        const httpClosed = new Promise<void>(resolve => server.close(() => resolve()));
        const drainTimer = setTimeout(() => { for (const socket of sockets) socket.destroy(); }, 1000);
        migrationRelay.close();
        directories.close();
        ccrider?.close();
        providerLogin.close(); localClaudeLogin.close();
        htmlPreviews.close();
        linked.close();
        linkedCache.clear();
        for (const entry of [...live.values()]) disconnect(entry, 'coordinator shutdown');
        content.flushPending(); archiveIndex.flush();
        for (const ws of wss.clients) ws.terminate();
        const wsClosed = new Promise<void>(resolve => wss.close(() => resolve()));
        try {
          agentMail?.close();
          await Promise.all([httpClosed, wsClosed, push.close(), migrations.close(), ...launching]);
          store.close();
          rmSync(lock, { recursive: true });
        } finally { clearTimeout(drainTimer); }
      })();
    },
  };
}
