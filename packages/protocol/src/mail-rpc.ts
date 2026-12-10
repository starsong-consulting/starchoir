import { z } from 'zod';
export const MAIL_REQUEST = 'AGENT_MAIL_REQUEST_V1\n';
export const MAIL_RESPONSE = 'AGENT_MAIL_RESPONSE_V1\n';
export const MAIL_LIMIT = 8192;
const text = (max: number) => z.string().min(1).max(max).regex(/^[^\u0000-\u001f\u007f]+$/);
export const mailAction = z.enum(['accounts', 'check', 'folders', 'list', 'search', 'read', 'draft_list', 'draft_read', 'draft_create', 'draft_edit', 'status']);
export const mailOperation = z.object({ action: mailAction, account: z.string().max(64).regex(/^[a-zA-Z0-9_-]+$/).optional(), folder: text(256).optional(), limit: z.number().int().min(1).max(50).optional(), page: z.number().int().min(1).max(1000).optional(), query: text(1000).optional(), messageId: text(256).optional(), message: z.string().min(1).max(6000).optional(), expectedSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(), offset: z.number().int().min(0).max(4_194_304).optional(), resultHash: z.string().regex(/^[a-f0-9]{64}$/).optional(), operationId: z.string().uuid().optional() }).strict().superRefine((value, ctx) => {
  const required = value.action === 'accounts' ? [] : value.action === 'status' ? ['operationId'] : ['account', ...(['read', 'draft_read', 'draft_edit'].includes(value.action) ? ['messageId'] : []), ...(value.action === 'search' ? ['query'] : []), ...(['draft_create', 'draft_edit'].includes(value.action) ? ['message'] : []), ...(value.action === 'draft_edit' ? ['expectedSha256'] : [])];
  for (const key of required) if (!value[key as keyof typeof value]) ctx.addIssue({ code: 'custom', message: `Missing ${key}`, path: [key] });
  if (value.offset && (!value.resultHash || ['draft_create', 'draft_edit'].includes(value.action))) ctx.addIssue({ code: 'custom', message: 'Paging requires a stable read result hash', path: ['offset'] });
});
export type MailOperation = z.infer<typeof mailOperation>;
export const mailRequest = z.object({ id: z.string().uuid(), operation: mailOperation }).strict();
export const mailResponse = z.object({ id: z.string().uuid(), operationId: z.string().uuid().optional(), status: z.enum(['ok', 'denied', 'invalid', 'busy', 'failed', 'uncertain', 'unavailable', 'cancelled']), data: z.string().max(MAIL_LIMIT).optional(), offset: z.number().int().nonnegative().optional(), nextOffset: z.number().int().nonnegative().optional(), total: z.number().int().nonnegative().optional(), hash: z.string().regex(/^[a-f0-9]{64}$/).optional(), contentTrust: z.literal('untrusted_email').optional() }).strict();
export type MailResponse = z.infer<typeof mailResponse>;
export function mailPacket(prefix: string, value: unknown) { const packet = prefix + JSON.stringify(value); if (Buffer.byteLength(packet) > MAIL_LIMIT) throw new Error('Mail request exceeds the transport limit'); return packet; }
