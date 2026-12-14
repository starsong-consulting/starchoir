import { z } from 'zod';

export const windowSize = z.number().int().positive().safe();
const choices = z.array(z.object({ model: z.string().min(1).max(192), capacity: windowSize }).strict());
export const contextSettings = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('models'), choices }).strict(),
  z.object({ kind: z.literal('pi'), standard: windowSize, maximum: windowSize, requested: windowSize.nullable(), choices }).strict(),
  z.object({ kind: z.literal('resume'), standard: windowSize, maximum: windowSize, requested: windowSize.nullable(), submitted: windowSize.nullable() }).strict(),
]);
export type ContextSettings = z.infer<typeof contextSettings>;
