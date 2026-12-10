import { z } from 'zod';
import { nativeHarness } from './native-harness.ts';
import { THINKING_LEVELS } from './thinking.ts';

export const THREAD_CREATION_GUIDANCE = 'Do the work inline by default. For authorized, bounded delegation, prefer the harness\'s subagents or background agents; use background jobs for commands that just need time. Start a Starchoir thread only when the operator asks for one or needs a separate conversation they can return to or steer. Temporary checks, reviews and parallel work alone do not need a thread.';

export const threadTitle = z.string().trim().min(1).max(120).regex(/^[^\x00-\x1f\x7f]*$/);
export const THREAD_BRIEF_BYTES = 24 * 1024;
export const threadBrief = z.string().trim().min(1).refine(value => new TextEncoder().encode(value).length <= THREAD_BRIEF_BYTES);
export const threadHarness = z.union([nativeHarness, z.literal('pi')]);
export const threadModel = z.string().min(3).max(600).regex(/^[A-Za-z0-9_.-]+\/[^\x00-\x1f\x7f]+$/);
export const threadThinking = z.enum(THINKING_LEVELS);
const session = z.string().min(1).max(400);
const forkTarget = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const marker = z.string().min(1).max(200).regex(/^[^\x00-\x1f\x7f]+$/);
export const threadCreate = z.object({
  id: z.string().uuid(), session, mode: z.enum(['fork', 'brief']), title: threadTitle.optional(),
  // at: the entry a fork starts from. marker: the parent row the dashboard hangs the thread marker on.
  ephemeral: z.boolean().optional(), at: forkTarget.optional(), marker: marker.optional(), brief: threadBrief.optional(), harness: threadHarness.optional(), model: threadModel.optional(), thinking: threadThinking.optional(),
}).strict().refine(value => value.mode === 'fork' || !!value.brief, 'A brief is required');
export const threadMutation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('move'), session, parent: session.nullable() }).strict(),
  z.object({ action: z.literal('rename'), session, title: threadTitle.nullable() }).strict(),
  z.object({ action: z.literal('archive'), session, archived: z.boolean() }).strict(),
  z.object({ action: z.literal('end_archive'), session, id: z.string().uuid() }).strict(),
  z.object({ action: z.literal('dismiss_startup'), session }).strict(),
  z.object({ action: z.literal('seen'), session }).strict(),
]);
export type ThreadCreate = z.infer<typeof threadCreate>;
export type ThreadMutation = z.infer<typeof threadMutation>;
export interface ThreadReport { id: string; at: number; excerpt: string; seen: boolean }
/** Thread metadata of one conversation, as the inventory carries it on a session. */
export interface ThreadInfo {
  parent?: { machine: string; localId: string };
  title?: string; forkPoint?: string;
  creator: 'operator' | 'agent'; createdBy?: { machine: string; localId: string };
  ephemeral?: boolean; done?: boolean; startupModelError?: string;
  archived: boolean; createdAt: number; report?: ThreadReport;
}
export const defaultThreadTitle = (text: string) => text.replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim().slice(0, 60).trim();
