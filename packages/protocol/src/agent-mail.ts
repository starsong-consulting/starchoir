import { z } from 'zod';

const common = z.object({ id: z.number().int().positive().safe(), agent: z.string(), reason: z.string().nullish() });
const addresses = z.array(z.string());
export const mailPreview = z.discriminatedUnion('kind', [
  common.extend({
    kind: z.literal('held'), account: z.string(), sender: z.string(), to: addresses, cc: addresses, bcc: addresses,
    envelope: addresses, subject: z.string(), text: z.string(), html: z.string().nullish(),
    attachments: z.array(z.object({
      index: z.number().int().nonnegative(), filename: z.string().nullish(), size: z.number().int().nonnegative(), content_type: z.string(),
    })),
  }),
  common.extend({ kind: z.literal('access'), account: z.string() }),
  common.extend({ kind: z.literal('permission'), account: z.string(), recipient: z.string(), session: z.string().nullable(), runtime: z.string().uuid().nullable() }),
  common.extend({ kind: z.literal('agent') }),
]);
export type MailReview = z.infer<typeof mailPreview> & { ticket: string };

const scope = { account: z.string().min(1), recipient: z.string() };
const duration = z.enum(['once', 'hour', 'run', 'forever']);
const list = z.object({ action: z.literal('list') }).strict();
const grant = z.object({ ...scope, duration, expires: z.string().nullable() });
export const sessionMailConfig = z.object({ grants: z.array(grant), disabled: z.boolean(), accounts: z.array(z.object({ alias: z.string(), email: z.string() })) });
export type SessionMailConfig = z.infer<typeof sessionMailConfig>;
// Only the dashboard can change grants. Session tools have no identity, duration or grant fields.
export const sessionMailChange = z.discriminatedUnion('action', [list,
  z.object({ action: z.literal('grant'), ...scope, duration }).strict(),
  z.object({ action: z.literal('revoke'), ...scope }).strict(),
]);
export const sessionMailOperation = z.discriminatedUnion('action', [list,
  z.object({ action: z.literal('request'), ...scope, recipient: z.string().optional(), reason: z.string().trim().min(1).max(500) }).strict(),
  z.object({ action: z.literal('status'), request_id: z.number().int().positive().safe() }).strict(),
  z.object({ action: z.literal('send'), account: scope.account, to: addresses.min(1), cc: addresses.optional(), bcc: addresses.optional(), subject: z.string(), text: z.string() }).strict(),
]);
export const sessionMailResult = z.union([
  z.object({ error: z.string(), message: z.string().optional() }),
  z.object({ grants: z.array(grant) }),
  z.object({ status: z.literal('approval_pending'), request_id: z.number().int().positive().safe() }),
  z.object({ status: z.enum(['pending', 'approved', 'denied']) }),
  z.object({ status: z.literal('sent'), message_id: z.string(), refused: addresses.optional() }),
]);
export type SessionMailOperation = z.infer<typeof sessionMailOperation>;
export type SessionMailResult = z.infer<typeof sessionMailResult>;
