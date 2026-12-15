import { sessionFocus } from './focus.ts';
import { loginOperation, loginResult } from './provider-login-schema.ts';
import { claudeLoginOperation, claudeLoginResult } from './claude-login-schema.ts';
import { recordOperation, recordResult } from './conversation-records.ts';
import { workflowOperation, workflowResult } from './workflows.ts';
import { channelOperation, channelResult } from './channels.ts';
import { sessionMailOperation, sessionMailResult } from './agent-mail.ts';
import { permissionReceipt } from './claude-receipt.ts';
import { approvalMode, approvalModes } from './approval-mode.ts';
import { profileContext, repoProfilesReport } from './agent-profiles.ts';
import { contextSettings, windowSize } from './context-settings.ts';
import { bodyRequest, bodyResponse, messageBody } from './message-body.ts';
import { nativeSessionId, nativeHarness, launchIdentity } from './native-harness.ts';
import { z } from 'zod';
import { MAX_QUESTION_HEADER, formAnswer, formSpec } from './forms.ts';
export { MAX_QUESTION_HEADER };
import { projectAgentState, projectApplyResult, projectPlan } from './projects.ts';
export { projectAgentState, projectApplyResult, projectPlan, projectStateSchema } from './projects.ts';
import { fileRequestFrame, fileResponseFrame, MAX_SECRET_FIELDS, MAX_SECRET_PROMPT, secretField } from './files.ts';
import { entryId, navigationReceipt, treeRequestFrame, treeResponseFrame } from './tree.ts';
import { subagentsFrame } from './subagents.ts';
import { peerRequestFrame, peerResponseFrame } from './peers.ts';
import { plannedMigrationPaths, migrationRequestFrame, migrationResponseFrame } from './migration.ts';
import { THINKING_LEVELS } from './thinking.ts';
import { peerDelivery, messageProvenance } from './messages.ts';
import { wakeupCancelRequest, wakeupCancelResponse, wakeupRequest, wakeupResponse } from './wakeups.ts';
export { WAKEUP_EXPIRY_MS, WAKEUP_MAX_ACTIVE, WAKEUP_MAX_AHEAD_MS, WAKEUP_MAX_NOTE, WAKEUP_MAX_PER_CONVERSATION, WAKEUP_MAX_REPEAT_COUNT, WAKEUP_MIN_REPEAT_MS, nextWakeup, wakeupRepeat, type WakeupRepeat, wakeup, wakeupCancelRequest, wakeupCancelResponse, wakeupRequest, wakeupResponse, wakeupStatus, wakeupText, type Wakeup, type WakeupStatus } from './wakeups.ts';
import { directoryOperation, directoryResult } from './launch-directory-schema.ts';
import { linkedSessionsRequestFrame, linkedSessionsResponseFrame } from './linked-sessions.ts';
export { THINKING_LEVELS, type ThinkingLevel } from './thinking.ts';
import { billingMode, providerFailure, sessionUsage, usageRequestFrame, usageResponseFrame } from './usage.ts';

export type SessionSearchSource = 'title' | 'session' | 'message' | 'tool' | 'activity';
export interface SessionSearchMatch { session: string; at: number; source: SessionSearchSource; excerpt: string; }
/** A session in the coordinator host's harness logs that no coordinator conversation represents. */
export interface ExternalSearchMatch { provider: string; id: string; cwd: string; title: string; at: number; source: 'title' | 'message'; excerpt: string; }
export interface SessionSearchCoverage { offline: number; unavailable: number; incomplete: number; omitted: number; historyUnavailable?: number; }
export interface SessionSearchResults { matches: SessionSearchMatch[]; external?: ExternalSearchMatch[]; hasMore: boolean; partial?: boolean; coverage?: SessionSearchCoverage; }

export const VERSION = 1;
export const MAX_FRAME = 32_768;
// Agents that send x-starchoir-large-commands accept command, batch, answer and record frames up to this size.
export const MAX_COMMAND_FRAME = 16 * 1024 * 1024;
export const COMMAND_TTL = 30_000;
export const uuid = z.string().uuid();
export const label = z.string().min(1).max(256).regex(/^[^\x00-\x1f\x7f]*$/);
export const state = z.enum(['idle', 'working', 'waiting_for_user', 'compacting']);
export const activity = z.enum(['run_started', 'run_settled', 'tool_started', 'tool_ended', 'waiting_for_user', 'user_ready', 'session_changed', 'compacted']);
export const MAX_ACTIVITY = 100;
export const MAX_TOOL_DURATION_MS = 86_400_000;
export const toolName = z.string().min(1).max(64).regex(/^[A-Za-z0-9_.:-]+$/);
const coordinationTools = new Set(['intercom', 'remote_sessions', 'remote_message', 'remote_reply', 'remote_message_status', 'subagent', 'subagent_supervisor', 'bg_wait']);
export const isCoordinationTool = (name: string) => coordinationTools.has(name);
const toolIdentity = { id: z.string().regex(/^[a-f0-9]{64}$/), name: toolName };
export const toolMetadata = z.discriminatedUnion('phase', [
  z.object({ ...toolIdentity, phase: z.literal('started') }).strict(),
  z.object({ ...toolIdentity, phase: z.literal('ended'), outcome: z.enum(['success', 'error']), durationMs: z.number().int().min(0).max(MAX_TOOL_DURATION_MS).optional() }).strict(),
]);
export const MAX_MODEL_KEY = 577;
export const MAX_CATALOG_MODELS = 20_000;
export const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
export const modelCatalogFrame = z.object({ v: z.literal(VERSION), type: z.literal('models'), revision: uuid, offset: z.number().int().min(0).max(MAX_CATALOG_MODELS), models: z.array(z.string().min(1).max(MAX_MODEL_KEY).regex(/^[^\x00-\x1f\x7f]*$/)).max(80), complete: z.boolean(), omitted: z.number().int().min(0).max(1_000_000) }).strict();
export const thinkingLevel = z.enum(THINKING_LEVELS);
export const contextUsage = z.object({ tokens: z.number().int().nonnegative().safe().nullable(), contextWindow: z.number().int().positive().safe() }).strict();
export const terminalUi = z.object({ kind: z.enum(['confirm', 'select', 'input', 'editor', 'custom']), since: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }).strict();
const backgroundActivity = z.object({ jobs: z.number().int().min(0).max(1_000_000), subscriptions: z.number().int().min(0).max(1_000_000), blocking: z.boolean() }).strict();
export const summary = z.object({ localId: z.string().min(1).max(128), sessionFile: z.string().min(1).max(4096).regex(/^[^\x00-\x1f\x7f]*$/).optional(), createdAt: z.number().int().nonnegative().safe().optional(), launchId: uuid.optional(), tmuxSession: label.optional(), migrationPaths: plannedMigrationPaths.optional(), cwd: z.string().min(1).max(4096).regex(/^[^\x00-\x1f\x7f]*$/), name: label.optional(), model: z.string().min(1).max(MAX_MODEL_KEY).regex(/^[^\x00-\x1f\x7f]*$/).optional(), models: z.array(z.string().min(1).max(192)).max(80).optional(), thinking: thinkingLevel.optional(), thinkingLevels: z.array(thinkingLevel).max(7).optional(), nativeQueue: z.literal(true).optional(), activeTurnId: nativeSessionId.optional(), approvalModes:approvalModes.optional(), harnessMode:z.string().max(80).optional(), claudeResolvedModel:z.string().min(1).max(512).optional(), context: contextUsage.optional(), contextSettings: contextSettings.optional(), usage: sessionUsage.optional(), billing: billingMode.optional(), providerIssue: providerFailure.optional(), background: backgroundActivity.optional(), terminalUi: terminalUi.optional(), needsAttention: z.boolean().optional(), focus: sessionFocus.optional(), goal: z.object({objective:z.string().max(2000),status:z.enum(['active','paused','blocked','complete']),source:z.enum(['user','agent']),note:z.string().max(800),remaining:z.number().int().min(0).max(5)}).strict().optional(), branch: label.optional(), state, pending: z.boolean() }).strict();
export const slashDescriptor = z.object({ name: z.string().min(1).max(64).regex(/^[A-Za-z0-9_.:-]+$/), description: z.string().max(96), source: z.enum(['builtin', 'extension', 'prompt', 'skill']) }).strict();
export const sessionName = z.string().trim().min(1).max(120).regex(/^[^\x00-\x1f\x7f]*$/);
export const slashText = z.string().min(2).max(2000).regex(/^\/[A-Za-z0-9_.:-]+(?: [^\x00-\x1f\x7f]*)?$/);
export const control = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('prompt'), text: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('source_archive'), source: launchIdentity, instruction: z.string().max(2000), recent: z.string().max(16000).optional() }).strict(),
  z.object({ kind: z.literal('steer'), expectedTurnId: nativeSessionId.optional(), text: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('follow_up'), text: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('redirect'), expectedTurnId: nativeSessionId, text: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('abort') }).strict(),
  z.object({ kind: z.literal('clear_attention') }).strict(),
  z.object({ kind: z.literal('cancel_tools'), tool: toolIdentity.id }).strict(),
  z.object({ kind: z.literal('background_tool'), tool: toolIdentity.id }).strict(),
  z.object({ kind: z.literal('launch_session'), harness: nativeHarness.optional(), cwd: z.string().min(1).max(4096).regex(/^[^\x00-\x1f\x7f]*$/), name: sessionName.optional(), tmuxName: z.string().regex(/^pi-[a-z0-9-]{1,32}-[a-f0-9-]{32,36}$/).optional() }).strict(),
  z.object({ kind: z.literal('resume_session'), cwd: z.string().min(1).max(4096).regex(/^[^\x00-\x1f\x7f]*$/), targetId: launchIdentity, sessionFile: z.string().min(1).max(4096).regex(/^[^\x00-\x1f\x7f]*$/).optional(), tmuxName: z.string().regex(/^pi-[a-z0-9-]{1,32}-[a-f0-9]{32}$/).optional() }).strict(),
  z.object({ kind: z.literal('slash'), text: slashText }).strict(),
  z.object({ kind: z.literal('detach') }).strict(),
  // force ends a busy session too: the harness is stopped mid-turn and queued input is dropped.
  z.object({ kind: z.literal('end'), force: z.literal(true).optional() }).strict(),
  z.object({ kind: z.literal('new_session') }).strict(),
  z.object({ kind: z.literal('clear_context') }).strict(),
  z.object({ kind: z.literal('navigate'), target: entryId, leaf: entryId.nullable() }).strict(),
  z.object({ kind: z.literal('fork'), target: entryId, leaf: entryId.nullable() }).strict(),
  z.object({ kind: z.literal('branch_session'), target: entryId.optional(), tmuxName: z.string().regex(/^pi-[a-z0-9-]{1,32}-[a-f0-9-]{36}$/) }).strict(),
  z.object({ kind: z.literal('model'), provider: z.string().min(1).max(64).regex(/^[A-Za-z0-9_.-]+$/), modelId: z.string().min(1).max(512).regex(/^[^\x00-\x1f\x7f]*$/) }).strict(),
  z.object({ kind: z.literal('approval_mode'), mode: approvalMode }).strict(),
  z.object({ kind: z.literal('context_budget'), model: z.string().regex(/^(?:codex|openai-codex)\/[\w.-]{1,120}$/), tokens: windowSize.nullable() }).strict(),
  z.object({ kind: z.literal('thinking'), level: thinkingLevel }).strict(),
  z.object({ kind: z.literal('rename'), name: sessionName }).strict(),
  z.object({ kind: z.literal('compact') }).strict(),
  // force reloads a native bridge that is busy, has background tasks or has no saved turn yet.
  z.object({ kind: z.literal('reload'), force: z.literal(true).optional() }).strict(),
  z.object({ kind: z.literal('restart') }).strict(),
]);
export const questionRequest = z.object({ id: uuid, secret: z.union([z.literal(true), z.object({ name: z.string().min(1).max(80).optional(), ttlMs: z.number().int().min(60_000).max(7 * 86_400_000).optional(), prompt: z.string().min(1).max(MAX_SECRET_PROMPT).optional(), fields: z.array(secretField).min(1).max(MAX_SECRET_FIELDS).refine(fields => new Set(fields.map(field => field.name)).size === fields.length, 'Duplicate secret names').optional() }).strict()]).optional(), native: z.object({ kind: z.enum(['confirm', 'select', 'form']), since: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), inputBody: messageBody.optional(), delivery: z.literal('submitted').optional(), blocked: z.array(z.number().int().min(0).max(3)).max(4).optional(), notes: z.literal(true).optional() }).strict().optional(), questions: z.array(z.object({ question: z.string().min(1).max(2048), header: z.string().max(MAX_QUESTION_HEADER), multiSelect: z.boolean(), options: z.array(z.object({ label: z.string().max(60), description: z.string().max(2048), preview: z.string().max(4096).optional() }).strict()).max(4) }).strict()).min(1).max(4), form: formSpec.optional() }).strict();
export const questionResponse = z.object({ id: uuid, answers: z.array(z.object({ questionIndex: z.number().int().min(0).max(3), selected: z.array(z.number().int().min(0).max(3)).max(4), custom: z.string().optional(), notes: z.string().optional() }).strict()).max(4), globalNote: z.string().optional(), cancelled: z.boolean(), form: formAnswer.optional() }).strict();
export const browserQuestionAnswer = z.object({ session: z.string().min(1).max(400), response: questionResponse }).strict();
export type QuestionRequest = z.infer<typeof questionRequest>;
export type QuestionResponse = z.infer<typeof questionResponse>;
export const todoTask = z.object({ id: z.number().int().positive(), subject: z.string().min(1).max(160), status: z.enum(['pending', 'in_progress', 'completed']), activeForm: z.string().max(160).optional(), blockedBy: z.array(z.number().int().positive()).max(20).optional() }).strict();
export const todoSnapshot = z.array(todoTask);
export type TodoTask = z.infer<typeof todoTask>;
export const outcome = z.enum(['invoked', 'rejected_archive', 'rejected_archive_reader', 'rejected_archive_index', 'rejected_archive_missing', 'rejected_archive_empty', 'rejected_archive_ambiguous', 'rejected_archive_source', 'rejected_archive_import', 'rejected_busy', 'rejected_model', 'rejected_scope', 'rejected_expired', 'rejected_replay', 'uncertain', 'failed']);
export const command = z.object({ v: z.literal(VERSION), type: z.literal('command'), id: uuid, runtime: uuid, localId: z.string().min(1).max(128), seq: z.number().int().positive().safe(), issuedAt: z.number().int().nonnegative(), expiresAt: z.number().int().nonnegative(), control, archiveLookup: z.object({ piSource: summary.pick({ cwd: true, sessionFile: true }).required().strict().optional() }).strict().optional(), peer: peerDelivery.optional() }).strict();
export const MAX_CONTENT_FRAME = 24 * 1024;
export const MAX_CONTENT_ROWS = 100;
export const MAX_NATIVE_CAPTURE_ROWS = 120;
// Recent entries loaded when a session connects, so a fresh view is not empty.
export const MAX_HISTORY_ROWS = 30;
export const MAX_SESSION_CONTENT = 1024 * 1024;
export const MAX_GLOBAL_CONTENT = 8 * 1024 * 1024;
// Image previews travel in their own frame: base64 payloads do not fit the text budget.
export const MAX_MEDIA_FRAME = 262_144;
export const MAX_MEDIA_PER_SESSION = 4 * 1024 * 1024;
export const MAX_MEDIA_GLOBAL = 16 * 1024 * 1024;
export const mediaMime = z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
export const mediaFrame = z.object({ v: z.literal(VERSION), type: z.literal('media'), generation: uuid, rowId: toolIdentity.id, seq: z.number().int().positive().safe(), mime: mediaMime, data: z.string().min(1).max(MAX_MEDIA_FRAME).regex(/^[A-Za-z0-9+/]+={0,2}$/) }).strict();
const preview = z.string().max(MAX_CONTENT_FRAME);
export const contentRow = z.discriminatedUnion('kind', [
  z.object({ id: uuid, entryId: entryId.optional(), approvalToolId: toolIdentity.id.optional(), permissionReceipt: permissionReceipt.optional(), messageAt: z.number().int().nonnegative().optional(), kind: z.literal('message'), role: z.enum(['user', 'assistant', 'custom']), provenance: messageProvenance.optional(), text: preview, body: messageBody.optional(), failure: providerFailure.optional(), state: z.enum(['streaming', 'complete', 'incomplete']), truncated: z.boolean() }).strict(),
  z.object({ id: toolIdentity.id, kind: z.literal('tool'), name: toolName, input: preview, output: preview, details: preview, preview: z.string().max(512).optional(), state: z.enum(['running', 'success', 'error', 'incomplete']), durationMs: z.number().int().min(0).max(MAX_TOOL_DURATION_MS).optional(), media: z.number().int().min(0).max(8).optional(), truncated: z.boolean(), groupId: uuid.optional(), omitted: z.number().int().nonnegative().max(1_000_000_000).optional(), groupCount: z.number().int().positive().max(1_000_000_000).optional(), groupRunning: z.number().int().nonnegative().max(500).optional(), groupErrors: z.number().int().nonnegative().max(500).optional(), groupIncomplete: z.number().int().nonnegative().max(500).optional(), groupApprovals: z.array(z.object({ ...toolIdentity, position: z.number().int().positive() }).strict()).max(500).optional(), groupNames: z.array(toolName).max(8).optional(), groupCoordination: z.boolean().optional(), groupConversation: z.boolean().optional() }).strict(),
]);
const captureEntry = z.object({ row: contentRow, history: z.literal(true).optional(), at: z.number().int().nonnegative().optional() }).strict();
export type ContentRow = z.infer<typeof contentRow>;
const hasGroupFields = (row: ContentRow) => row.kind === 'tool' && ['groupId', 'groupCount', 'groupRunning', 'groupErrors', 'groupIncomplete', 'groupNames', 'groupApprovals', 'groupCoordination', 'groupConversation'].some(key => key in row);
export const toolRequestFrame = z.object({ v: z.literal(VERSION), type: z.literal('tool_request'), id: uuid, rowId: toolIdentity.id }).strict();
export const toolResponseFrame = z.object({ v: z.literal(VERSION), type: z.literal('tool_response'), id: uuid, row: contentRow.nullable() }).strict();
export const toolFindRequestFrame = z.object({ v: z.literal(VERSION), type: z.literal('tool_find_request'), id: uuid, rows: z.array(toolIdentity.id).max(100), required: z.array(z.string().min(1).max(160)).max(80), any: z.array(z.string().min(1).max(160)).min(1).max(80) }).strict();
export const toolFindResponseFrame = z.object({ v: z.literal(VERSION), type: z.literal('tool_find_response'), id: uuid, match: z.object({ rowId: toolIdentity.id, excerpt: z.string().max(242).regex(/^[^\x00-\x1f\x7f]*$/) }).strict().nullable(), partial: z.boolean().optional() }).strict();
export const archiveSearchRequestFrame = z.object({ v: z.literal(VERSION), type: z.literal('archive_search_request'), id: uuid, required: z.array(z.string().min(1).max(160)).max(80), any: z.array(z.string().min(1).max(160)).min(1).max(80) }).strict();
export const archiveSearchMatch = z.object({ at: z.number().int().nonnegative(), source: z.enum(['message', 'tool']), excerpt: z.string().max(242).regex(/^[^\x00-\x1f\x7f]*$/) }).strict();
export type ArchiveSearchMatch = z.infer<typeof archiveSearchMatch>;
export const archiveSearchResponseFrame = z.object({ v: z.literal(VERSION), type: z.literal('archive_search_response'), id: uuid, match: archiveSearchMatch.nullable() }).strict();
export const historyPage = z.object({ cursor: entryId.nullable(), hasMore: z.boolean(), rows: z.array(z.object({ at: z.number().int().nonnegative(), row: contentRow, history: z.literal(true) }).strict()) }).strict();
export type HistoryPage = z.infer<typeof historyPage>;
export const historyRequestFrame = z.object({ v: z.literal(VERSION), type: z.literal('history_request'), id: uuid, before: entryId.nullable(), anchor: z.object({ at: z.number().int().nonnegative(), row: contentRow }).strict().optional(), compact: z.boolean().optional() }).strict();
export const historyResponseFrame = z.object({ v: z.literal(VERSION), type: z.literal('history_response'), id: uuid, page: historyPage.nullable() }).strict();
export interface ContentEntry { at: number; row: ContentRow; group?: string; history?: boolean; }
export interface MediaEntry { row: string; mime: string; }
export interface LiveContent { generation: string; since: number; mode: 'live' | 'disabled' | 'legacy'; connected: boolean; gaps: number; evicted: number; rows: ContentEntry[]; media?: MediaEntry[]; historyAvailable?: boolean; }
const directoryRequestFrame = z.object({ v: z.literal(VERSION), type: z.literal('directory_request'), id: uuid, runtime: uuid, localId: z.string().min(1).max(128), operation: directoryOperation }).strict();
const directoryResponseFrame = z.object({ v: z.literal(VERSION), type: z.literal('directory_response'), id: uuid, result: directoryResult }).strict();
export const agentFrame = z.discriminatedUnion('type', [
  z.object({ v: z.literal(VERSION), type: z.literal('hello'), machine: uuid, runtime: uuid, signature: z.string().max(128), piVersion: label, summary, peers: z.boolean().optional(), messageChannels: z.boolean().optional(), content: z.boolean().optional(), providerUsage: z.boolean().optional(), advancedControls: z.boolean().optional(), modelWhileBusy: z.boolean().optional(), resumeSessions: z.boolean().optional(), branchSessions: z.boolean().optional(), receiptLookup: z.boolean().optional(), launchSessions: z.boolean().optional(), launchDirectories: z.boolean().optional(), linkedSessions: z.boolean().optional(), namedLaunchSessions: z.boolean().optional(), descriptiveTmux: z.boolean().optional(), migration: z.boolean().optional(), cancelTools: z.boolean().optional(), backgroundTools: z.boolean().optional(), toolDetails: z.boolean().optional(), thinkingControls: z.boolean().optional(), thinkingWhileBusy: z.boolean().optional(), modelCatalog: z.boolean().optional(), files: z.boolean().optional(), largeFileReads: z.boolean().optional(), largeFiles: z.boolean().optional(), localFileImport: z.boolean().optional(), localFileState: z.string().regex(/^[a-f0-9]{64}$/).optional(), uploadResume: z.boolean().optional(), folderApproval: z.boolean().optional(), folderBrowsing: z.boolean().optional(), attention: z.boolean().optional(), tree: z.boolean().optional(), history: z.boolean().optional(), subagents: z.boolean().optional(), wakeups: z.boolean().optional(), slashCommands: z.array(slashDescriptor).optional(), lifecycle: z.object({ detach: z.boolean(), end: z.boolean(), newSession: z.boolean().optional(), restart: z.boolean().optional(), compact: z.boolean().optional() }).strict().optional(), navigation: navigationReceipt.optional() }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('local_file_proof'), id: uuid, proof: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('heartbeat'), summary }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('repo_profiles'), report: repoProfilesReport }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('archive_ready') }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('content'), generation: uuid, seq: z.number().int().positive().safe(), dropped: z.number().int().min(0).max(1_000_000), row: contentRow, history: z.literal(true).optional(), at: z.number().int().nonnegative().optional() }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('content_batch'), generation: uuid, seq: z.number().int().positive().safe(), dropped: z.number().int().min(0).max(1_000_000), rows: z.array(captureEntry).min(1).max(20) }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('content_restore'), generation: uuid, rows: z.array(captureEntry).max(20), final: z.boolean() }).strict(),
  bodyResponse,
  mediaFrame,
  usageResponseFrame,
  peerRequestFrame,
  modelCatalogFrame,
  fileResponseFrame,
  migrationResponseFrame,
  directoryResponseFrame,
  z.object({ v:z.literal(VERSION), type:z.literal('provider_login_response'), id:uuid, result:loginResult }).strict(),
  z.object({ v:z.literal(VERSION), type:z.literal('claude_login_response'), id:uuid, result:claudeLoginResult }).strict(),
  linkedSessionsResponseFrame,
  treeResponseFrame,
  historyResponseFrame,
  toolResponseFrame,
  toolFindResponseFrame,
  archiveSearchResponseFrame,
  subagentsFrame,
  z.object({ v: z.literal(VERSION), type: z.literal('event'), event: activity, tool: toolMetadata.optional() }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('question'), request: questionRequest.nullable() }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('todos'), tasks: todoSnapshot, continued: z.literal(true).optional() }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('result'), id: uuid, seq: z.number().int().positive().safe(), outcome }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('receipt_response'), id: uuid, receipts: z.array(z.object({ id: uuid, seq: z.number().int().positive().safe(), outcome: outcome.nullable() }).strict()).max(20) }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('record_request'), id: uuid, operation: recordOperation }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('workflow_request'), id: uuid, operation: workflowOperation }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('mail_request'), id: uuid, operation: sessionMailOperation }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('channel_request'), id: uuid, operation: channelOperation }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('project_state_request'), id: uuid }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('project_apply_request'), id: uuid, plan: projectPlan }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('wakeup_request'), ...wakeupRequest.shape }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('wakeup_cancel_request'), ...wakeupCancelRequest.shape }).strict(),
]).superRefine((frame, ctx) => {
  if (frame.type === 'tool_response' && frame.row && (frame.row.kind !== 'tool' || hasGroupFields(frame.row))) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid tool detail', path: ['row'] });
  if (frame.type === 'content_batch' && !Number.isSafeInteger(frame.seq + frame.rows.length - 1)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Content sequence overflow', path: ['seq'] });
  if ((frame.type === 'content_batch' || frame.type === 'content_restore') && frame.rows.some(entry => hasGroupFields(entry.row))) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Agent cannot publish tool groups', path: ['rows'] });
  if (frame.type === 'content' && hasGroupFields(frame.row)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Agent cannot publish tool groups', path: ['row'] });
  if (frame.type === 'history_response' && frame.page?.rows.some(entry => hasGroupFields(entry.row))) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Agent cannot publish tool groups', path: ['page'] });
  if (frame.type === 'event' && frame.tool && frame.event !== (frame.tool.phase === 'started' ? 'tool_started' : 'tool_ended')) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Tool metadata must match a tool lifecycle event', path: ['tool'] });
  }
});
export const serverFrame = z.discriminatedUnion('type', [
  z.object({ v: z.literal(VERSION), type: z.literal('agent_profile'), context: profileContext.nullable() }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('resume_peers'), id: uuid, commands: z.array(z.object({ runtime: uuid, id: uuid, seq: z.number().int().positive().safe() }).strict()).min(1).max(20) }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('receipt_request'), id: uuid, runtime: uuid, localId: z.string().min(1).max(128), commands: z.array(z.object({ id: uuid, seq: z.number().int().positive().safe() }).strict()).min(1).max(20) }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('challenge'), nonce: z.string().length(64) }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('registered'), repoProfiles: z.literal(true).optional(), records: z.literal(true).optional(), threads: z.literal(true).optional(), sessionArchive: z.literal(true).optional(), /** The coordinator accepts the 0.6 peer methods thread_answer and file_changed. */ threadAnswers: z.literal(true).optional(), fileChanges: z.literal(true).optional(), sessionSwitch: z.literal(true).optional(), heartbeatMs: z.number().int().positive(), claudeModes:z.literal(true).optional(), agyPolicy:z.literal(true).optional(), agyForms:z.literal(true).optional(), approvalModes:z.literal(true).optional(), backgroundActivity: z.literal(true).optional(), contextSettings: z.literal(true).optional(), piBudgets: z.literal(true).optional(), goals:z.boolean().optional(), focus: z.literal(true).optional(), sessionFile: z.boolean().optional(), attention: z.boolean().optional(), localFileProbe: uuid.optional(), peers: z.boolean().optional(), toolDetails: z.boolean().optional(), wakeups: z.boolean().optional(), wakeupRepeat: z.literal(true).optional(), operatorRelay: z.literal(true).optional(), secretForms: z.literal(true).optional(), forms: z.literal(true).optional(), capture: z.object({ generation: uuid, restore: z.literal(true).optional(), messageBodies: z.literal(true).optional(), approvalToolIds: z.literal(true).optional(), permissionReceipts: z.literal(true).optional() }).strict().optional() }).strict(),
  command,
  z.object({ v: z.literal(VERSION), type: z.literal('human_input_batch'), commands: z.array(command).min(2).max(20) }).strict(),
  usageRequestFrame,
  peerResponseFrame,
  fileRequestFrame,
  migrationRequestFrame,
  directoryRequestFrame,
  z.object({ v:z.literal(VERSION), type:z.literal('provider_login_request'), id:uuid, runtime:uuid, localId:z.string().min(1).max(128), owner:z.string().regex(/^[a-f0-9]{64}$/), operation:loginOperation }).strict(),
  z.object({ v:z.literal(VERSION), type:z.literal('claude_login_request'), id:uuid, runtime:uuid, localId:z.string().min(1).max(128), owner:z.string().regex(/^[a-f0-9]{64}$/), operation:claudeLoginOperation }).strict(),
  linkedSessionsRequestFrame,
  treeRequestFrame,
  historyRequestFrame,
  bodyRequest,
  toolRequestFrame,
  toolFindRequestFrame,
  archiveSearchRequestFrame,
  z.object({ v: z.literal(VERSION), type: z.literal('models_request') }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('question_answer'), response: questionResponse }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('revoke') }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('record_response'), id: uuid, result: recordResult }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('workflow_response'), id: uuid, result: workflowResult }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('workflows_ready') }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('channel_response'), id: uuid, result: channelResult }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('channels_ready') }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('mail_ready') }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('mail_response'), id: uuid, result: sessionMailResult }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('project_state_response'), id: uuid, state: projectAgentState }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('project_apply_response'), id: uuid, result: projectApplyResult.or(z.object({ error: z.enum(['denied', 'invalid', 'unavailable']) }).strict()) }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('wakeup_response'), ...wakeupResponse.shape }).strict(),
  z.object({ v: z.literal(VERSION), type: z.literal('wakeup_cancel_response'), ...wakeupCancelResponse.shape }).strict(),
]);
export const browserControl = z.object({ id: uuid, session: z.string().min(1).max(400), requestedAt: z.number().int().nonnegative(), control }).strict();
export const enrollment = z.object({ token: z.string().length(64), label, publicKey: z.string().max(256) }).strict();
export const machineConfig = z.object({ url: z.string().url(), machine: uuid, privateKey: z.string().max(512) }).strict();
export type Command = z.infer<typeof command>;
export type Control = z.infer<typeof control>;
export type Outcome = z.infer<typeof outcome>;
export type Summary = z.infer<typeof summary>;
export type MachineConfig = z.infer<typeof machineConfig>;
export type Activity = z.infer<typeof activity>;
export type ToolMetadata = z.infer<typeof toolMetadata>;
export interface ActivityEntry {
  id: string;
  at: number;
  event: Activity;
  tool?: ToolMetadata;
  toolGroup?: string;
  startObserved?: boolean;
  incomplete?: boolean;
}
export const signaturePayload = (nonce: string, machine: string, runtime: string) => `pi-remote-v1\n${nonce}\n${machine}\n${runtime}`;
export const sessionKey = (machine: string, runtime: string, localId: string) => `${machine}/${runtime}/${localId}`;
