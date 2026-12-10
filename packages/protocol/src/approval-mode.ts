import { z } from 'zod';

export const legacyApprovalMode = z.enum(['default', 'auto', 'accept-edits', 'plan', 'pirc-reads', 'on-request', 'untrusted', 'auto-review', 'never']);
export const approvalMode = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/);
export type ApprovalMode = z.infer<typeof approvalMode>;
export const approvalModes = z.object({
  current: approvalMode, choices: z.array(approvalMode).min(1).max(66), pending: approvalMode.optional(),
  nativeLabels: z.array(z.object({ id: approvalMode, name: z.string().max(160) }).strict()).max(64).optional(),
}).strict();
