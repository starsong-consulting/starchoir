import { z } from 'zod';

export const windowSize = z.number().int().positive().safe();
export const contextSettings = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('models'), choices: z.array(z.object({ model: z.string().min(1).max(192), capacity: windowSize }).strict()) }).strict(),
  z.object({ kind: z.literal('resume'), standard: windowSize, maximum: windowSize, requested: windowSize.nullable(), submitted: windowSize.nullable() }).strict(),
]);
export type ContextSettings = z.infer<typeof contextSettings>;
