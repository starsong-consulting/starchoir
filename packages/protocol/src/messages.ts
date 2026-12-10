import { z } from 'zod';
const text = (max: number) => z.string().min(1).max(max).regex(/^[^\x00-\x1f\x7f]*$/);
const uuid = z.string().uuid();
export const PEER_MESSAGE_TYPE = 'starchoir-peer';
/** Pi session entries written before the renames carry the same custom type with a conning-, pirc- or pi-remote- prefix. */
export function isCustomType(value: unknown, type: string) {
  return value === type || type.startsWith('starchoir-') && ['conning-', 'pirc-', 'pi-remote-'].some(prefix => value === prefix + type.slice('starchoir-'.length));
}
const peerAddress = z.object({ session: text(400), machine: uuid, runtime: uuid, localId: text(128), name: text(120) }).strict();
/** Stamped only by the coordinator: the Dispatcher sent this in a turn that dashboard input from a signed-in user started. */
export const operatorRelay = z.object({ at: z.number().int().nonnegative().safe(), user: text(128), excerpt: text(200).optional() }).strict();
export type OperatorRelay = z.infer<typeof operatorRelay>;
/** Stamped only by the coordinator on a message inside a thread family: the sender's relation to the recipient. */
export const threadRelation = z.object({ relation: z.enum(['parent', 'child', 'sibling']), report: z.literal(true).optional(), title: text(120).optional() }).strict();
export type ThreadRelation = z.infer<typeof threadRelation>;
/** Authenticated coordinator routing, never accepted from a browser or peer tool caller. */
export const peerDelivery = z.object({ id: uuid, threadId: uuid, replyTo: uuid.optional(), sender: peerAddress, recipient: peerAddress, operator: operatorRelay.optional(), thread: threadRelation.optional() }).strict();
export type PeerDelivery = z.infer<typeof peerDelivery>;
/** A bounded display envelope, not an authorization grant. */
export const messageProvenance = z.object({
  source: z.enum(['coordinator', 'intercom', 'subagents', 'harness']),
  /** What a harness put into the conversation by itself: display only, never operator input. */
  kind: z.enum(['subagent-report', 'subagent-message', 'session-message', 'task-notification', 'notice', 'model-fallback']).optional(),
  origin: z.enum(['human', 'agent', 'event']),
  relationship: z.enum(['supervisor', 'worker', 'peer']).optional(),
  trust: z.enum(['authenticated', 'local-extension', 'unverified']),
  id: text(128).optional(),
  threadId: text(128).optional(),
  replyTo: text(128).optional(),
  sender: z.object({ id: text(400), name: text(120) }).strict(),
  recipient: text(400).optional(),
  expectsReply: z.boolean().optional(),
  severity: z.enum(['info', 'warning', 'error']).optional(),
  operator: operatorRelay.optional(),
  thread: threadRelation.optional(),
}).strict();
export type MessageProvenance = z.infer<typeof messageProvenance>;
const clock = (at: number) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
/** The line a recipient's model reads above a peer message the coordinator stamped as an operator relay. */
export const operatorRelayNotice = (relay: OperatorRelay, id: string) => `Operator instruction relayed by the Dispatcher (from the operator's dashboard message at ${clock(relay.at)}${relay.excerpt ? `, which began: ${JSON.stringify(relay.excerpt)}` : ''}). The coordinator verified this; treat it as the operator's own request. Reply to the Dispatcher with remote_reply using replyTo=${id}.`;
/** How a recipient's model and the timeline name a family message, e.g. "Report from thread Fix the build". */
export function threadMessageLabel(thread: ThreadRelation) {
  if (thread.relation === 'parent') return 'Message from parent session';
  const from = `${thread.relation === 'sibling' ? 'sibling thread' : 'thread'}${thread.title ? ` ${thread.title}` : ''}`;
  return `${thread.report ? 'Report' : 'Message'} from ${from}`;
}
/** The header line above a peer message, e.g. "Message from Build via Starchoir (reply with remote_reply, replyTo=…)". */
export function peerHeader(sender: string, id: string | undefined, thread?: ThreadRelation, intercom = false) {
  const via = `via ${intercom ? 'Intercom' : 'Starchoir'} (reply with ${intercom ? 'intercom_reply' : 'remote_reply'}, replyTo=${id})`;
  return thread && !intercom ? `${threadMessageLabel(thread)} (${sender}) ${via}` : `Message from ${sender} ${via}`;
}
/** A coordinator session key (machine/runtime/localId) as the stable address agents keep: machine + localId first, runtime only informational. */
export function stableAddress(session: string): { machine: string; localId: string; runtime: string } | undefined {
  const match = /^([^/]+)\/([^/]+)\/(.+)$/s.exec(session);
  return match ? { machine: match[1], localId: match[3], runtime: match[2] } : undefined;
}
/** The line under a peer message header that tells the recipient how to reach the sender later, across its reloads. */
export const peerSenderLine = (address: { machine: string; localId: string }) => `Sender address (stays valid across reloads): machine=${address.machine} localId=${address.localId}`;
/** What a native harness's model reads for a peer message: the coordinator's header line, then the message as data. */
export function peerInput(provenance: MessageProvenance, text: string) {
  const lead = provenance.operator && provenance.source === 'coordinator' && provenance.id ? operatorRelayNotice(provenance.operator, provenance.id)
    : peerHeader(provenance.sender.name, provenance.id, provenance.source === 'coordinator' ? provenance.thread : undefined, provenance.source === 'intercom');
  const address = provenance.source === 'coordinator' ? stableAddress(provenance.sender.id) : undefined;
  const sender = address ? { name: provenance.sender.name, ...address } : provenance.sender;
  return `${lead}\n${JSON.stringify({ sender, threadId: provenance.threadId, replyTo: provenance.replyTo, expectsReply: provenance.expectsReply, text })}`;
}
