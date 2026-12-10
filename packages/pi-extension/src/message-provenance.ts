import { isCustomType, messageProvenance, peerDelivery, PEER_MESSAGE_TYPE, type MessageProvenance } from '../../protocol/src/messages.ts';

const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, max: number) => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value) ? value : undefined;
const alerts = new Set(['subagent_watchdog_warning', 'subagent_watchdog_clarification', 'subagent-supervisor-unanswered', 'subagent-supervisor-blocked', 'subagent-completion-unanswered', 'subagent-completion-unhandled', 'subagent-workflow-result-write-failed', 'subagent-wait-subscription']);
const workerUpdates = new Set(['subagent-notify', 'subagent-incremental-child-notify']);

/** Only known extension contracts supply identity; message text never does. */
export function customProvenance(message: Record<string, unknown>): MessageProvenance | undefined {
  if (message.role !== 'custom') return;
  const details = object(message.details);
  if (isCustomType(message.customType, PEER_MESSAGE_TYPE)) {
    const parsed = peerDelivery.safeParse(details);
    if (!parsed.success) return;
    const peer = parsed.data;
    return { source: 'coordinator', origin: 'agent', relationship: 'peer', trust: 'authenticated', id: peer.id, threadId: peer.threadId, replyTo: peer.replyTo, sender: { id: peer.sender.session, name: peer.sender.name }, recipient: peer.recipient.session, ...(peer.operator ? { operator: peer.operator } : {}), ...(peer.thread ? { thread: peer.thread } : {}) };
  }
  let candidate: MessageProvenance | undefined;
  if (message.customType === 'intercom_message') {
    const from = object(details.from); const inbound = object(details.message);
    const id = text(inbound.id, 128); const senderId = text(from.id, 400);
    if (!id || !senderId) return;
    candidate = { source: 'intercom', origin: 'agent', relationship: 'peer', trust: inbound.crossMachine ? 'unverified' : 'local-extension', id, replyTo: text(inbound.replyTo, 128), sender: { id: senderId, name: text(from.name, 120) ?? 'Intercom peer' }, ...(typeof inbound.expectsReply === 'boolean' ? { expectsReply: inbound.expectsReply } : {}) };
  } else if (message.customType === 'subagent_supervisor_request') {
    const id = text(details.requestId, 128) ?? text(details.id, 128); const run = text(details.runId, 128);
    if (!id || !run) return;
    candidate = { source: 'subagents', origin: 'agent', relationship: 'worker', trust: 'local-extension', id, threadId: run, sender: { id: run, name: text(details.agent, 120) ?? 'Subagent' }, ...(typeof details.expectsReply === 'boolean' ? { expectsReply: details.expectsReply } : {}) };
  } else if (typeof message.customType === 'string' && workerUpdates.has(message.customType)) {
    candidate = { source: 'subagents', origin: 'agent', relationship: 'worker', trust: 'local-extension', sender: { id: 'subagents', name: 'Subagents' } };
  } else if (typeof message.customType === 'string' && alerts.has(message.customType)) {
    candidate = { source: 'subagents', origin: 'event', trust: 'local-extension', sender: { id: 'subagents', name: 'Subagent alert' }, severity: message.customType === 'subagent-workflow-result-write-failed' || message.customType === 'subagent-supervisor-blocked' ? 'error' : message.customType === 'subagent-wait-subscription' ? 'info' : 'warning' };
  }
  const parsed = messageProvenance.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

export function sessionMessage(entry: unknown): Record<string, unknown> | undefined {
  const value = object(entry);
  if (value.type === 'message') return object(value.message);
  if (value.type !== 'custom_message') return;
  const timestamp = typeof value.timestamp === 'string' ? Date.parse(value.timestamp) : value.timestamp;
  if (typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp) || timestamp < 0) return;
  return { role: 'custom', customType: value.customType, content: value.content, details: value.details, timestamp };
}
