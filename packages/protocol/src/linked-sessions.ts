import { z } from 'zod';
import { peerResult } from './peers.ts';
const sessions = peerResult.options[0];
export const linkedSessionsResult = z.object({ origin: z.string().url().max(512).refine(value => { try { const url = new URL(value); return url.protocol === 'https:' && url.origin === value && !url.username && !url.password; } catch { return false; } }), result: sessions }).strict();
export const linkedSessionsRequestFrame = z.object({ v: z.literal(1), type: z.literal('linked_sessions_request'), id: z.string().uuid(), runtime: z.string().uuid(), localId: z.string().min(1).max(128), offset: z.number().int().min(0).max(1000) }).strict();
export const linkedSessionsResponseFrame = z.object({ v: z.literal(1), type: z.literal('linked_sessions_response'), id: z.string().uuid(), result: linkedSessionsResult.nullable() }).strict();
export type LinkedSessionsResult = z.infer<typeof linkedSessionsResult>;
