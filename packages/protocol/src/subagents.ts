import { z } from 'zod';
const text = (max: number) => z.string().max(max).regex(/^[^\x00-\x1f\x7f]*$/);
const count = z.number().int().nonnegative().safe();
export const subagentEntry = z.object({ key: text(128), agent: text(64), role: text(32).optional(), model: text(128).optional(), effort: text(16).optional(), goal: text(160).optional(), startedAt: count.optional(), tokens: z.object({ input: count, output: count, total: count }).strict().optional() }).strict();
export const subagentSnapshot = z.object({ status: z.enum(['live', 'unavailable']), entries: z.array(subagentEntry), totalActive: count.max(1_000_000), omitted: count.max(1_000_000) }).strict();
export const subagentsFrame = z.object({ v: z.literal(1), type: z.literal('subagents'), snapshot: subagentSnapshot, continued: z.literal(true).optional() }).strict();
export type SubagentSnapshot = z.infer<typeof subagentSnapshot>;
export type SubagentEntry = z.infer<typeof subagentEntry>;
export interface SubagentView { snapshot?: SubagentSnapshot; receivedAt?: number; available: boolean; }
export interface SubagentMeta { status: 'live' | 'unavailable' | 'stale'; totalActive: number; omitted: number; receivedAt: number; }
