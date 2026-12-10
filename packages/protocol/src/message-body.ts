import { z } from 'zod';

// Offsets throughout the reader are UTF-16 code units (String.length), never UTF-8 bytes.
const offset = z.number().int().nonnegative().safe();
export const messageBody = z.object({ version: z.string().uuid(), length: offset }).strict();
export const bodyCursor = z.object({ rowId: z.string().uuid(), version: z.string().uuid(), offset }).strict();
export type BodyCursor = z.infer<typeof bodyCursor>;
export const bodyPage = bodyCursor.extend({ text: z.string().min(1).max(24 * 1024) }).strict();
export type BodyPage = z.infer<typeof bodyPage>;
export const bodyRequest = z.object({ v: z.literal(1), type: z.literal('body_request'), id: z.string().uuid(), cursor: bodyCursor }).strict();
export const bodyResponse = z.object({ v: z.literal(1), type: z.literal('body_response'), id: z.string().uuid(), page: bodyPage.nullable() }).strict();
