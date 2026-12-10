import { z } from 'zod';
import type { ContentRow } from './index.ts';

export const permissionReceipt = z.object({
  tool: z.string().min(1).max(64), use: z.string().min(1).max(200), request: z.string().uuid(),
  outcome: z.enum(['allow', 'deny', 'unsent']), reason: z.string().min(1).max(256),
}).strict();
export type PermissionReceipt = z.infer<typeof permissionReceipt>;
export function receiptText({ tool, use, request, outcome, reason }: PermissionReceipt) {
  const decision = outcome === 'unsent' ? `${reason}; no permission sent` : `${outcome === 'allow' ? 'sent Allow once' : 'sent Deny'}. ${reason}`;
  return `Starchoir permission receipt: ${tool} (${use}, request ${request}): ${decision}.`;
}

// The idle-only bridge used host.notice: custom messages with neither body nor provenance.
const legacy = /^Starchoir permission receipt: ([\w.:-]{1,64}|unknown tool) \(([\w.:-]{1,200}|unknown ID), request ([\da-fA-F]{8}-(?:[\da-fA-F]{4}-){3}[\da-fA-F]{12})\): (?:(sent Allow once|sent Deny)\. ([^\r\n.]{1,256})|([^\r\n.;]{1,256}); no permission sent)\.$/;
export function claudeReceipt(row: ContentRow): PermissionReceipt | undefined {
  if (row.kind !== 'message' || row.role !== 'custom' || row.provenance || row.failure || row.body || row.truncated || row.state !== 'complete') return;
  if (row.permissionReceipt) return row.permissionReceipt;
  const m = legacy.exec(row.text);
  if (m) return permissionReceipt.safeParse({ tool: m[1], use: m[2], request: m[3], reason: m[5] ?? m[6], outcome: m[4] === 'sent Allow once' ? 'allow' : m[4] === 'sent Deny' ? 'deny' : 'unsent' }).data;
}
