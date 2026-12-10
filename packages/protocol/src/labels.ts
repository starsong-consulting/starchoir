import { z } from 'zod';
export const LABEL_COLORS = ['teal', 'blue', 'green', 'amber', 'orange', 'red', 'pink', 'purple', 'gray', 'cyan', 'sky', 'navy', 'indigo', 'violet', 'lavender', 'mint', 'lime', 'yellow', 'coral', 'rose', 'brown', 'slate'] as const;
export const LABEL_COLOR_HEX: Record<typeof LABEL_COLORS[number], string> = { teal: '#258a86', blue: '#397cce', green: '#4d934a', amber: '#b78314', orange: '#d4772c', red: '#c64d4d', pink: '#c6508e', purple: '#8b61bd', gray: '#7b818a', cyan: '#0891b2', sky: '#38bdf8', navy: '#244578', indigo: '#4f46b5', violet: '#a855d0', lavender: '#c4b5fd', mint: '#6ecbb0', lime: '#a3bd39', yellow: '#f1cf4c', coral: '#f08b70', rose: '#df789b', brown: '#94654a', slate: '#52677e' };
export const labelColor = z.union([z.enum(LABEL_COLORS), z.string().regex(/^#[0-9a-f]{6}$/i)]).transform(value => value.toLowerCase());
export const sessionLabel = z.object({ id: z.string().uuid(), name: z.string().trim().min(1).max(48).regex(/^[^\u0000-\u001f\u007f]+$/), color: labelColor, revision: z.number().int().min(1) }).strict();
export type SessionLabel = z.infer<typeof sessionLabel>;
const session = z.string().min(1).max(400);
export const labelMutation = z.discriminatedUnion('action', [
  sessionLabel.omit({ revision: true }).extend({ action: z.literal('save'), revision: z.number().int().nonnegative(), session: session.optional() }).strict(),
  z.object({ action: z.literal('delete'), id: z.string().uuid(), revision: z.number().int().min(1) }).strict(),
  z.object({ action: z.literal('assign'), session, label: z.string().uuid().nullable() }).strict(),
]);
export type LabelMutation = z.infer<typeof labelMutation>;
