import { z } from 'zod';
export const LEGACY_MAX_FILE_BYTES = 20 * 1024 * 1024;
export const FILE_CHUNK_BYTES = 96 * 1024;
export const FILE_READ_CHUNK_BYTES = 168 * 1024;
export const FILE_UPLOAD_CHUNK_BYTES = 168 * 1024;
export const FILE_MULTIPART_BYTES = 4 * 1024 * 1024;
export const MAX_SECRET_CHARS = 16 * 1024;
export const MAX_SCRATCHPAD_CHARS = 32 * 1024;
export const SECRET_TTL_MS = 60 * 60 * 1000;
export const MAX_SECRET_PROMPT = 8192;
export const MAX_SECRET_FIELDS = 10;
export const SECRET_INPUTS = ['password', 'text', 'multiline'] as const;
export const secretName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/);
/** One input of a multi-secret form. `stored` marks a value the agent already holds and will reuse. */
export const secretField = z.object({ name: secretName, label: z.string().min(1).max(120), description: z.string().min(1).max(2048).optional(), input: z.enum(SECRET_INPUTS).optional(), optional: z.literal(true).optional(), ttlMs: z.number().int().min(60_000).max(7 * 86_400_000).optional(), stored: z.literal(true).optional() }).strict();
export type SecretField = z.infer<typeof secretField>;
const bytes = z.number().int().min(0).safe();
// Stored copies are shortened to fit the filesystem; the name itself is only a label.
export const validUploadName = (name: string) => !!name && name.length <= 255 && !/[/\\\x00-\x1f\x7f]/.test(name);
export const uploadName = z.string().refine(validUploadName);
const path = z.string().min(1).max(4096).regex(/^[^\x00-\x1f\x7f]*$/);
// Padded base64. A flat character class with a length check accepts the same strings as
// a grouped quantifier, which costs far more on every relayed chunk.
const dataPattern = /^[A-Za-z0-9+/]*={0,2}$/;
const base64 = (max: number) => z.string().max(max).regex(dataPattern).refine(value => value.length % 4 === 0, 'Invalid base64');
const data = base64(FILE_UPLOAD_CHUNK_BYTES * 4 / 3);
const readData = base64(FILE_READ_CHUNK_BYTES * 4 / 3);
// A file's version token: the first 128 bits of the SHA-256 of its read `version`
// (device, inode, size, modification and change times). Image URLs carry it, so a
// changed file gets a new URL and an unchanged one can be cached as immutable.
export const fileToken = z.string().regex(/^[a-f0-9]{32}$/);
export const MAX_VERSION_PATHS = 128;
export const fileOperation = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('scratchpad_read') }).strict(),
  z.object({ kind: z.literal('scratchpad_write'), text: z.string().max(MAX_SCRATCHPAD_CHARS) }).strict(),
  z.object({ kind: z.literal('secret'), requestId: z.string().uuid(), value: z.string().min(1).max(MAX_SECRET_CHARS) }).strict(),
  z.object({ kind: z.literal('secrets'), requestId: z.string().uuid(), values: z.array(z.object({ name: secretName, value: z.string().min(1).max(MAX_SECRET_CHARS) }).strict()).max(MAX_SECRET_FIELDS) }).strict(),
  z.object({ kind: z.literal('upload'), id: z.string().uuid(), name: uploadName, total: bytes, offset: bytes, data }).strict(),
  z.object({ kind: z.literal('local_upload'), id: z.string().uuid(), stage: z.string().uuid(), name: uploadName, total: bytes, offset: bytes, length: z.number().int().min(0).max(FILE_MULTIPART_BYTES) }).strict(),
  z.object({ kind: z.literal('upload_cancel'), id: z.string().uuid() }).strict(),
  z.object({ kind: z.literal('read'), path, offset: bytes, version: z.string().max(256).optional(), length: z.number().int().min(1).max(FILE_READ_CHUNK_BYTES).optional() }).strict(),
  z.object({ kind: z.literal('thumbnail'), path, digest: z.string().regex(/^[a-f0-9]{64}$/).optional(), version: fileToken.optional() }).strict(),
  z.object({ kind: z.literal('grant'), path, folder: path.optional() }).strict(),
  z.object({ kind: z.literal('list_folder'), path, offset: z.number().int().nonnegative().safe().default(0), versions: z.literal(true).optional() }).strict(),
  z.object({ kind: z.literal('versions'), paths: z.array(path).min(1).max(MAX_VERSION_PATHS) }).strict(),
  z.object({ kind: z.literal('cleanup'), keep: z.array(path).max(512).default([]) }).strict(),
]);
export const fileResult = z.object({ text: z.string().max(MAX_SCRATCHPAD_CHARS).optional(), entries: z.array(z.object({ name: z.string().min(1).max(255), kind: z.enum(['file', 'folder']), version: fileToken.optional(), modified: z.number().int().nonnegative().safe().optional() }).strict()).max(200).optional(), modified: z.number().int().nonnegative().safe().optional(), versions: z.array(fileToken.nullable()).max(MAX_VERSION_PATHS).optional(), source: fileToken.optional(), more: z.boolean().optional(), path: path.optional(), name: z.string().max(256).optional(), total: bytes.optional(), offset: bytes.optional(), complete: z.boolean().optional(), data: readData.optional(), version: z.string().max(256).optional(), mime: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain', 'application/octet-stream']).optional(), cleaned: z.number().int().min(0).max(256).optional(), error: z.enum(['denied', 'unavailable']).optional() }).strict();
export const fileRequestFrame = z.object({ v: z.literal(1), type: z.literal('file_request'), id: z.string().uuid(), runtime: z.string().uuid(), localId: z.string().min(1).max(128), operation: fileOperation }).strict();
export const fileResponseFrame = z.object({ v: z.literal(1), type: z.literal('file_response'), id: z.string().uuid(), result: fileResult }).strict();
export type FileOperation = z.infer<typeof fileOperation>;
export type FileResult = z.infer<typeof fileResult>;
