import { z } from 'zod';
const uuid = z.string().uuid();
export const MIGRATION_CHUNK = 128 * 1024;
export const migrationPath = z.string().min(1).max(4096).refine(value => value === '.' || !value.startsWith('/') && !value.includes('\\') && !/[\x00-\x1f\x7f]/.test(value) && value.split('/').every(part => part !== '..' && part !== '.' && part !== ''));
export const migrationPaths = z.array(migrationPath);
// A saved plan rides in every heartbeat summary, so it must fit beside the rest of that frame.
export const plannedMigrationPaths = migrationPaths.refine(paths => new TextEncoder().encode(JSON.stringify(paths)).length <= 8192);
const bytes = z.number().int().min(0).safe();
const transfer = { transfer: uuid };
export const migrationOperation = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('prepare'), ...transfer, paths: migrationPaths }).strict(),
  z.object({ kind: z.literal('check'), ...transfer }).strict(),
  z.object({ kind: z.literal('read'), ...transfer, offset: bytes }).strict(),
  z.object({ kind: z.literal('begin'), ...transfer, cwd: z.string().min(1).max(4096), size: z.number().int().min(1).safe() }).strict(),
  z.object({ kind: z.literal('write'), ...transfer, offset: bytes, data: z.string().min(1).max(Math.ceil(MIGRATION_CHUNK / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/) }).strict(),
  z.object({ kind: z.literal('commit'), ...transfer }).strict(),
  z.object({ kind: z.literal('release'), ...transfer }).strict(),
]);
export const migrationResult = z.object({
  error: z.enum(['busy', 'denied', 'invalid', 'limited', 'unavailable', 'uncertain', 'changed', 'exists']).optional(),
  size: bytes.optional(),
  count: bytes.optional(),
  files: z.array(z.object({ path: migrationPath, size: z.number().int().nonnegative(), executable: z.boolean() }).strict()).max(80).optional(),
  omitted: z.number().int().nonnegative().optional(),
  skipped: z.array(z.string().max(4096)).max(80).optional(),
  offset: bytes.optional(),
  data: z.string().max(Math.ceil(MIGRATION_CHUNK / 3) * 4).regex(/^[A-Za-z0-9+/]*={0,2}$/).optional(),
  status: z.enum(['launched', 'uncertain']).optional(),
  tmuxSession: z.string().min(1).max(256).optional(),
}).strict();
export const migrationRequestFrame = z.object({ v: z.literal(1), type: z.literal('migration_request'), id: uuid, runtime: uuid, localId: z.string().min(1).max(128), operation: migrationOperation }).strict();
export const migrationResponseFrame = z.object({ v: z.literal(1), type: z.literal('migration_response'), id: uuid, result: migrationResult }).strict();
export const migrationPreviewRequest = z.object({ id: uuid, session: z.string().min(1).max(400), machine: uuid, cwd: z.string().min(1).max(4096), paths: migrationPaths }).strict();
export type MigrationOperation = z.infer<typeof migrationOperation>;
export type MigrationResult = z.infer<typeof migrationResult>;
