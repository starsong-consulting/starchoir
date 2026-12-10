import { z } from 'zod';
export const reloadKind = z.enum(['reload', 'restart']);
export const reloadRequest = z.object({ id: z.string().uuid(), sessions: z.array(z.string().min(1).max(400)).min(1).max(1000), kind: reloadKind.optional() }).strict();
export const reloadCancellation = z.object({ ids: z.array(z.string().uuid()).min(1).max(1000) }).strict();
export const reloadJob = z.object({ id: z.string().uuid(), session: z.string().min(1).max(400), kind: reloadKind.optional(), status: z.enum(['waiting', 'sending', 'invoked', 'uncertain', 'failed', 'cancelled']), created: z.number(), updated: z.number() }).strict();
export type ReloadJob = z.infer<typeof reloadJob>;
