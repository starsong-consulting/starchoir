import { z } from 'zod';

/** Coordinator-persisted unread review state for one conversation lineage. */
export const sessionReviewState = z.object({
  lastCompletedAt: z.number().int().nonnegative(),
  lastReviewedAt: z.number().int().nonnegative(),
  lastExcerpt: z.string().max(240),
  writtenFiles: z.number().int().nonnegative().optional(),
}).strict();
export type SessionReviewState = z.infer<typeof sessionReviewState>;

export const SUGGESTION_KINDS = ['headline', 'followup', 'blocker'] as const;
export type SuggestionKind = typeof SUGGESTION_KINDS[number];

/** One agent-proposed headline, blocker, or follow-up suggestion, dismissible individually. */
export const sessionSuggestion = z.object({
  id: z.string().min(1).max(128),
  machine: z.string().min(1).max(128),
  localId: z.string().min(1).max(128),
  kind: z.enum(SUGGESTION_KINDS),
  text: z.string().trim().min(1).max(300).regex(/^[^\x00-\x1f\x7f]+$/),
  at: z.number().int().nonnegative(),
}).strict();
export type SessionSuggestion = z.infer<typeof sessionSuggestion>;

export const reviewSessionRequest = z.object({
  machine: z.string().min(1).max(128),
  localId: z.string().min(1).max(128),
  reviewedAt: z.number().int().nonnegative().optional(),
}).strict();
export type ReviewSessionRequest = z.infer<typeof reviewSessionRequest>;

export const suggestionMutation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('dismiss'), id: z.string().min(1).max(128) }).strict(),
]);
export type SuggestionMutation = z.infer<typeof suggestionMutation>;
