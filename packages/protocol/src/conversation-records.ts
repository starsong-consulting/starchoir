import { z } from 'zod';

export const MAX_CONVERSATION_RECORDS = 1000;
const identifier = z.string().min(1).max(96).regex(/^[A-Za-z0-9_-]+$/);
const revision = z.number().int().nonnegative().safe();
const record = z.object({
  key: identifier,
  kind: z.literal('bretto_card'),
  value: z.object({ workspaceId: identifier, boardId: identifier, cardId: identifier, label: z.string().trim().min(1).max(120).regex(/^[^\x00-\x1f\x7f]+$/).optional() }).strict(),
}).strict();
export const recordOperation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }).strict(),
  z.object({ action: z.literal('read'), key: identifier }).strict(),
  record.extend({ action: z.literal('create'), expectedRevision: revision }),
  record.extend({ action: z.literal('update'), expectedRevision: revision }),
  z.object({ action: z.literal('remove'), key: identifier, expectedRevision: revision }).strict(),
]);
export const recordResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('records'), revision, records: record.array().max(MAX_CONVERSATION_RECORDS) }).strict(),
  z.object({ kind: z.literal('error'), error: z.enum(['invalid','conflict','limited','not_found','unavailable','uncertain','denied']) }).strict(),
]);
export type ConversationRecord = z.infer<typeof record>;
export type RecordOperation = z.infer<typeof recordOperation>;
export type RecordResult = z.infer<typeof recordResult>;
