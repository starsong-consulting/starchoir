import { z } from 'zod';
export const entryId = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
export const navigationReceipt = z.object({ command: z.string().uuid(), source: z.string().min(1).max(128) }).strict();
export const treePage = z.object({ leaf: entryId.nullable(), revision: z.string().length(64), offset: z.number().int().min(0).safe(), total: z.number().int().min(0).safe(), truncated: z.boolean(), nodes: z.array(z.object({ id: entryId, parent: entryId.nullable(), depth: z.number().int().min(0).safe(), type: z.string().max(64), messageAt: z.number().int().nonnegative().optional(), at: z.string().max(64), label: z.string().max(120), excerpt: z.string().max(200), forkable: z.boolean() }).strict()).max(40) }).strict();
export const treeRequestFrame = z.object({ v: z.literal(1), type: z.literal('tree_request'), id: z.string().uuid(), offset: z.number().int().min(0).safe() }).strict();
export const treeResponseFrame = z.object({ v: z.literal(1), type: z.literal('tree_response'), id: z.string().uuid(), page: treePage.nullable() }).strict();
export type TreePage = z.infer<typeof treePage>;
