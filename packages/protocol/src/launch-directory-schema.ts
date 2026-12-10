import { z } from 'zod';
const cwd = z.string().min(1).max(4096).refine(value => (value.startsWith('/') || value === '~' || value.startsWith('~/') || /^[A-Za-z]:[\\/]/.test(value)) && !/[\x00-\x1f\x7f]/.test(value));
export const directoryOperation = z.object({ cwd, create: z.boolean() }).strict();
export const directoryResult = z.object({ status: z.enum(['exists', 'missing', 'not_directory', 'denied', 'unavailable', 'uncertain']), path: z.string().max(4096).optional(), ancestor: z.string().max(4096).optional(), missing: z.array(z.string().min(1).max(255)).max(128).optional() }).strict();
export type DirectoryOperation = z.infer<typeof directoryOperation>;
export type DirectoryResult = z.infer<typeof directoryResult>;
