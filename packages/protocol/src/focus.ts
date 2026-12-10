import { z } from 'zod';

/** What a conversation is on and what it has left open. Each update replaces the whole entry: one current item plus any deferred ones. */
export const FOCUS_STATES = ['working', 'next', 'waiting_user', 'waiting_external', 'idle'] as const;
export type FocusState = typeof FOCUS_STATES[number];
const line = z.string().trim().min(1).max(300).regex(/^[^\x00-\x1f\x7f]+$/);
export const sessionFocus = z.object({
  state: z.enum(FOCUS_STATES),
  item: line.optional(),
  later: z.array(line).optional(),
  at: z.number().int().nonnegative(),
}).strict().refine(value => value.state === 'idle' || !!value.item, 'Describe the item for every state except idle.');
export type SessionFocus = z.infer<typeof sessionFocus>;

export const FOCUS_DESCRIPTION = [
  'Record what this conversation is on and what it leaves open, for the operator\'s cross-session list of open work.',
  'Call it whenever that changes, and before ending a turn that leaves something open; call it with state idle once nothing is open.',
  'Each call replaces the previous entry.',
  'States: working (doing it now), next (what you would do next if asked to continue), waiting_user (needs the operator\'s decision, approval or action),',
  'waiting_external (blocked on something outside, such as a reply, a build or a locked credential), idle (nothing open).',
  `item: one line naming the open step. later: deferred items for after it, most important first.`,
].join(' ');

/** Validates tool arguments into an entry; throws a readable reason the agent can act on. */
export function makeFocus(args: { state?: unknown; item?: unknown; later?: unknown }, at = Date.now()): SessionFocus {
  const later = Array.isArray(args.later) ? args.later.filter(entry => typeof entry === 'string' && entry.trim()) : undefined;
  const parsed = sessionFocus.safeParse({ state: args.state, ...(typeof args.item === 'string' && args.item.trim() ? { item: args.item } : {}), ...(later?.length ? { later } : {}), at });
  if (!parsed.success) throw new Error(parsed.error.issues.map(issue => `${issue.path.join('.') || 'focus'}: ${issue.message}`).join('; '));
  return parsed.data;
}
