import { z } from 'zod';
import { sessionName } from './index.ts';
const cwd = z.string().min(1).max(4096).refine(value => (value.startsWith('/') || value === '~' || value.startsWith('~/')) && !/[\x00-\x1f\x7f]/.test(value));
export const sessionTemplate = z.object({ id: z.string().uuid(), machine: z.string().uuid(), cwd, name: sessionName, labelId: z.string().uuid().nullable(), revision: z.number().int().positive() }).strict();
export type SessionTemplate = z.infer<typeof sessionTemplate>;
export const sessionTemplates = z.array(sessionTemplate).max(100);
export const sessionTemplateMutation = z.discriminatedUnion('action', [
  sessionTemplate.extend({ action: z.literal('save'), revision: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal('delete'), id: z.string().uuid(), revision: z.number().int().positive() }).strict(),
]);
export type SessionTemplateMutation = z.infer<typeof sessionTemplateMutation>;
