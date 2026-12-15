import { z } from 'zod';
import { repoProfileKey, workerRole } from './agent-profiles.ts';
import { threadBrief, threadHarness, threadModel, threadThinking, threadTitle } from './threads.ts';
const uuid = z.string().uuid();
// A conversation is machine + localId: the coordinator resolves it to its live runtime when the request runs.
// session and runtime are informational and may name an earlier runtime; older agents still send them.
const address = { machine: uuid.optional(), localId: z.string().min(1).max(128), session: z.string().min(1).max(400).optional(), runtime: uuid.optional() };
const cursor = z.string().min(1).max(160);
export const PEER_FILE_CHUNK = 12 * 1024;
// Peer text is delivered as a follow-up command. Peer request frames ride the
// 256 KiB media frame budget; recipients on older agents still refuse commands
// above 32 KiB, which the sender sees as a rejected delivery.
export const PEER_TEXT_BYTES = 192 * 1024;
export const fitsPeerText = (value: string) => new TextEncoder().encode(JSON.stringify(value)).length <= PEER_TEXT_BYTES;
const peerText = z.string().min(1).refine(fitsPeerText);
// A request, not a claim: the coordinator decides whether the message is stamped as an operator relay.
const onBehalfOfOperator = z.literal(true).optional();
export const OPERATOR_RELAY_RESULTS = ['relayed', 'not_dispatcher', 'not_operator_turn', 'unsupported'] as const;
const localId = z.string().min(1).max(128);
// 'parent' or a localId from thread_family: the coordinator resolves it inside the caller's family.
const familyTarget = { to: z.union([z.literal('parent'), localId]), machine: uuid.optional() };
export const SESSION_ARCHIVE_HEADER = 'x-starchoir-session-archive';
/** Agents that understand the threadAnswers and fileChanges flags in their registered frame. */
export const THREAD_ANSWER_HEADER = 'x-starchoir-thread-answers';
export const FILE_CHANGES_HEADER = 'x-starchoir-file-changes';
export const SESSION_SWITCH_HEADER = 'x-starchoir-session-switch';
export const THREAD_METHODS = ['thread_create', 'thread_family', 'thread_message', 'thread_report', 'thread_rename', 'thread_move', 'thread_answer'] as const;
// A parent's answer to the open question of one of its threads: option indexes and custom text, as the dashboard sends them.
const threadAnswers = z.array(z.object({ questionIndex: z.number().int().min(0).max(3), selected: z.array(z.number().int().min(0).max(3)).max(4), custom: z.string().max(4000).optional() }).strict()).min(1).max(4);
export const isThreadOperation = (operation: { method: string }): operation is Extract<PeerOperation, { method: typeof THREAD_METHODS[number] }> => (THREAD_METHODS as readonly string[]).includes(operation.method);
export const peerOperation = z.discriminatedUnion('method', [
  z.object({ method: z.literal('sessions'), offset: z.number().int().min(0).max(1000).default(0) }).strict(),
  z.object({ method: z.literal('send'), id: uuid, ...address, mode: z.enum(['follow_up', 'steer']).default('follow_up'), text: peerText, requestedAt: z.number().int().nonnegative().safe(), onBehalfOfOperator }).strict(),
  z.object({ method: z.literal('reply'), id: uuid, replyTo: uuid, mode: z.enum(['follow_up', 'steer']).default('follow_up'), text: peerText, requestedAt: z.number().int().nonnegative().safe(), onBehalfOfOperator }).strict(),
  z.object({ method: z.literal('status'), id: uuid }).strict(),
  z.object({ method: z.literal('history'), ...address, before: cursor.optional() }).strict(),
  // show: what the dashboard does once a resumed session runs. open (default) shows it, notify tells the user it is ready, none does nothing.
  z.object({ method: z.literal('dashboard'), action: z.enum(['open', 'resume']), localId: z.string().min(1).max(128), machine: uuid.optional(), show: z.enum(['open', 'notify', 'none']).optional() }).strict(),
  z.object({ method: z.literal('dispatcher_result'), request: uuid, outcome: z.enum(['done', 'answer', 'visit']), text: z.string().trim().min(1).max(300).optional() }).strict(),
  z.object({ method: z.literal('notify'), text: z.string().trim().min(1).max(300), localId: z.string().min(1).max(128).optional(), machine: uuid.optional() }).strict(),
  z.object({ method: z.literal('search'), query: z.string().trim().min(1).max(160), limit: z.number().int().min(1).default(10), offset: z.number().int().min(0).optional() }).strict(),
  z.object({ method: z.literal('end'), localId: z.string().min(1).max(128).optional(), machine: uuid.optional(), abort: z.boolean().default(false) }).strict(),
  z.object({ method: z.literal('session_switch'), localId, machine: uuid.optional(), harness: threadHarness.optional(), model: threadModel.optional(), hold: z.boolean().optional() }).strict(),
  z.object({ method: z.literal('archive_session'), localId: localId.optional(), machine: uuid.optional(), archived: z.boolean().default(true), onBehalfOfOperator }).strict(),
  // brief is required for mode=brief; the coordinator checks it, because union members stay plain objects.
  // onBehalfOfOperator is still accepted from extensions that send it and changes nothing.
  z.object({ method: z.literal('thread_create'), id: uuid, role: workerRole.optional(), profile: repoProfileKey.optional(), ephemeral: z.boolean().optional(), mode: z.enum(['fork', 'brief']), title: threadTitle.optional(), at: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/).optional(), brief: threadBrief.optional(), harness: threadHarness.optional(), model: threadModel.optional(), thinking: threadThinking.optional(), onBehalfOfOperator }).strict(),
  z.object({ method: z.literal('thread_family'), lifecycle: z.boolean().optional(), startup: z.boolean().optional() }).strict(),
  z.object({ method: z.literal('thread_message'), id: uuid, ...familyTarget, mode: z.enum(['follow_up', 'steer']).default('follow_up'), text: peerText, requestedAt: z.number().int().nonnegative().safe(), onBehalfOfOperator }).strict(),
  z.object({ method: z.literal('thread_report'), id: uuid, done: z.boolean().optional(), text: peerText, requestedAt: z.number().int().nonnegative().safe() }).strict(),
  z.object({ method: z.literal('thread_rename'), title: threadTitle, thread: localId.optional(), machine: uuid.optional() }).strict(),
  // parent null makes the thread a top-level session.
  z.object({ method: z.literal('thread_move'), thread: localId, machine: uuid.optional(), parent: localId.nullable(), parentMachine: uuid.optional() }).strict(),
  // Exactly one of answers or forward; the coordinator checks it, because union members stay plain objects.
  z.object({ method: z.literal('thread_answer'), ...familyTarget, question: uuid, answers: threadAnswers.optional(), forward: z.literal(true).optional() }).strict(),
  // Files the caller changed outside its write and edit tools, so open previews offer a refresh.
  z.object({ method: z.literal('file_changed'), id: uuid, paths: z.array(z.string().min(1).max(4096).regex(/^[^\x00-\x1f\x7f]+$/)).min(1).max(20) }).strict(),
  z.object({ method: z.literal('file'), ...address, path: z.string().min(1).max(4096).regex(/^[^\x00-\x1f\x7f]+$/), offset: z.number().int().min(0).max(200 * 1024 * 1024).default(0), version: z.string().max(256).optional() }).strict(),
]);
// Result addresses lead with the stable machine + localId; session and runtime describe the current runtime only.
const familyEntry = z.object({
  machine: uuid, localId: z.string().max(128), machineName: z.string().max(80), name: z.string().max(120), session: z.string().min(1).max(400), runtime: uuid,
  state: z.enum(['idle', 'working', 'waiting_for_user', 'ended']), pending: z.boolean(), title: z.string().max(120).optional(), harness: threadHarness, lastActivity: z.number().int().nonnegative(),
  tags: z.record(z.string().max(64), z.string().max(200)).optional(), ephemeral: z.boolean().optional(), done: z.boolean().optional(), startupModelError: threadModel.optional(), report: z.object({ at: z.number().int().nonnegative(), excerpt: z.string().max(200), seen: z.boolean() }).strict().optional(), archived: z.boolean(),
}).strict();
export const MAX_FAMILY_ENTRIES = 40;
/** Threads an end_session call ended, left running until they are idle, or could not end. */
const familyThreads = z.array(z.object({ localId: z.string().min(1).max(400), name: z.string().max(400) }).strict());
export const peerResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sessions'), entries: z.array(z.object({ machine: uuid, localId: z.string().max(128), machineName: z.string().max(80), name: z.string().max(120), state: z.enum(['idle', 'working', 'waiting_for_user']), pending: z.boolean(), session: z.string().min(1).max(400), runtime: uuid }).strict()).max(40), nextOffset: z.number().int().min(0).max(1000).optional(), hiddenByWorkspace: z.number().int().min(1).optional() }).strict(),
  z.object({ kind: z.literal('message'), id: uuid, status: z.enum(['approval_pending', 'accepted', 'invoked', 'rejected_offline', 'rejected_scope', 'rejected_busy', 'rejected_expired', 'rejected_unsupported', 'duplicate_ignored', 'uncertain']), operator: z.enum(OPERATOR_RELAY_RESULTS).optional() }).strict(),
  z.object({ kind: z.literal('history'), before: cursor.optional(), messages: z.array(z.object({ id: uuid, at: z.number().int().nonnegative(), role: z.enum(['user', 'assistant']), text: z.string().max(800), truncated: z.boolean() }).strict()).max(30) }).strict(),
  z.object({ kind: z.literal('file'), name: z.string().max(256), data: z.string().max(PEER_FILE_CHUNK * 4 / 3), offset: z.number().int().nonnegative(), total: z.number().int().nonnegative(), version: z.string().max(256), complete: z.boolean(), text: z.boolean() }).strict(),
  z.object({ kind: z.literal('dashboard'), id: uuid, session: z.string().min(1).max(400), action: z.enum(['open', 'resume']), running: z.boolean(), held: z.literal(true).optional() }).strict(),
  z.object({ kind: z.literal('dispatcher_result'), request: uuid }).strict(),
  z.object({ kind: z.literal('notified'), id: uuid, session: z.string().min(1).max(400).optional(), pushed: z.boolean() }).strict(),
  z.object({ kind: z.literal('search'), entries: z.array(z.object({ machine: uuid, localId: z.string().max(128), machineName: z.string().max(80), name: z.string().max(120), session: z.string().min(1).max(400), running: z.boolean(), at: z.number().nonnegative(), source: z.string().max(20), excerpt: z.string().max(400).optional() }).strict()), partial: z.boolean(), nextOffset: z.number().int().min(0).optional(), hiddenByWorkspace: z.number().int().min(1).optional() }).strict(),
  z.object({ kind: z.literal('end'), session: z.string().min(1).max(400), aborted: z.boolean(), status: z.string().max(40), threads: z.object({ ended: familyThreads, pending: familyThreads, failed: familyThreads }).strict().optional() }).strict(),
  z.object({ kind: z.literal('session_switch'), machine: uuid, localId, id: uuid.optional(), status: z.enum(['switching', 'model_requested', 'rejected_busy', 'rejected_model', 'unsupported']) }).strict(),
  z.object({ kind: z.literal('session_archive'), machine: uuid, localId, archived: z.boolean() }).strict(),
  // id: the start request. localId appears once the thread's conversation is known (always for a rename).
  z.object({ kind: z.literal('thread'), id: uuid.optional(), localId: z.string().max(128).optional(), machine: uuid.optional(), title: z.string().max(120).optional(), parent: z.object({ machine: uuid, localId: z.string().max(128) }).nullable().optional(), status: z.enum(['starting', 'approval_pending']).optional() }).strict(),
  z.object({ kind: z.literal('family'), self: familyEntry, parent: familyEntry.optional(), root: familyEntry, children: z.array(familyEntry).max(MAX_FAMILY_ENTRIES), siblings: z.array(familyEntry).max(MAX_FAMILY_ENTRIES) }).strict(),
  // unsupported is produced by the agent's own client when the coordinator predates the operation; it never crosses the wire.
  z.object({ kind: z.literal('error'), id: uuid.optional(), error: z.enum(['denied', 'unavailable', 'limited', 'invalid', 'uncertain', 'not_found', 'approval_pending', 'unsupported']), models: z.array(z.string().max(600)).max(500).optional(), profiles: z.array(repoProfileKey).max(32).optional() }).strict(),
]);
export const peerRequestFrame = z.object({ v: z.literal(1), type: z.literal('peer_request'), id: uuid, operation: peerOperation }).strict();
export const peerResponseFrame = z.object({ v: z.literal(1), type: z.literal('peer_response'), id: uuid, result: peerResult }).strict();
export type PeerOperation = z.infer<typeof peerOperation>;
export type PeerResult = z.infer<typeof peerResult>;
export type FamilyEntry = z.infer<typeof familyEntry>;
