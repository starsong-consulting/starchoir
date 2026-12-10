import { isCoordinationTool, type ContentEntry, type ContentRow } from '../../../packages/protocol/src/index.ts';

export const CHANNELS = ['All', 'Conversation', 'Coordination', 'Alerts', 'Reply requests'] as const;
export type Channel = typeof CHANNELS[number];
export function messageChannel(row: ContentRow): 'Conversation' | 'Coordination' | 'Alerts' {
  if (row.kind === 'tool') return (row.groupId ? row.groupCoordination && !row.groupConversation : isCoordinationTool(row.name)) ? 'Coordination' : 'Conversation';
  // A harness's own task and system notices are part of the conversation; only a model switch is an alert.
  if (row.provenance?.source === 'harness' && row.provenance.origin === 'event') return row.provenance.kind === 'model-fallback' ? 'Alerts' : 'Conversation';
  return row.provenance?.origin === 'event' ? 'Alerts' : row.provenance?.origin === 'agent' ? 'Coordination' : 'Conversation';
}
export function inChannel(row: ContentRow, channel: Channel) {
  if (channel === 'All') return true;
  if (row.kind === 'tool' && row.groupId) return channel === 'Coordination' ? row.groupCoordination === true : channel === 'Conversation' ? row.groupConversation === true : false;
  return channel === 'Reply requests' ? row.kind === 'message' && row.provenance?.expectsReply === true : messageChannel(row) === channel;
}
export function senderLabel(row: Extract<ContentRow, { kind: 'message' }>, name = 'Pi') {
  return row.provenance?.sender.name ?? (row.role === 'assistant' ? name : row.role === 'user' ? 'Input' : name === 'Pi' ? 'Extension' : name);
}
/** Thread membership is limited to structured identities in the loaded transcript. */
export function threadRows(rows: ContentEntry[], selected: string): Set<string> {
  const ids = new Set([selected]); const included = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const { row } of rows) {
      if (row.kind !== 'message' || !row.provenance || included.has(row.id)) continue;
      const p = row.provenance;
      const links = [p.id, p.threadId, p.replyTo].filter((id): id is string => !!id).map(id => `${p.source}:${id}`);
      if (!links.some(id => ids.has(id))) continue;
      included.add(row.id); for (const id of links) ids.add(id); changed = true;
    }
  }
  return included;
}
