import { z } from 'zod';

export const DEFAULT_WORKSPACE = 'default';
export const workspaceId = z.union([z.literal(DEFAULT_WORKSPACE), z.string().uuid()]);
export const workspaceTarget = z.union([workspaceId, z.literal('*')]);
export const workspaceAccess = z.enum(['approval', 'message', 'history', 'history_files', 'history_message', 'history_files_message']);
export type WorkspaceAccess = z.infer<typeof workspaceAccess>;
export interface WorkspaceRule { source: string; target: string; access: WorkspaceAccess; }
export const workspaceMutation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), name: z.string().trim().min(1).max(60).regex(/^[^\x00-\x1f\x7f]+$/) }).strict(),
  z.object({ action: z.literal('set_crosstalk'), workspaceId, enabled: z.boolean() }).strict(),
  z.object({ action: z.literal('set_access'), source: workspaceId, target: workspaceTarget, access: workspaceAccess.nullable() }).strict(),
  z.object({ action: z.literal('assign'), session: z.string().min(1).max(400), workspaceId, previous: workspaceId }).strict(),
]);
export type WorkspaceMutation = z.infer<typeof workspaceMutation>;
export const approvalScope = z.enum(['once', 'session', 'always']);
export type ApprovalScope = z.infer<typeof approvalScope>;
/** once: this message, or one retry of this read; session: the asking conversation until the coordinator restarts; always: a standing workspace rule. */
export const workspaceDecision = z.object({ id: z.string().uuid(), approve: z.boolean(), scope: approvalScope.optional() }).strict();
export type PeerAccessKind = 'message' | 'history' | 'file';
// A header rather than a hello field so either side can upgrade without breaking strict v1 frames.
export const PEER_APPROVAL_HEADER = 'x-starchoir-peer-approval';

export interface Workspace { id: string; name: string; crosstalk?: true; }
export interface WorkspaceApproval {
  id: string;
  from: { name: string; session: string; workspaceId: string };
  to: { name: string; session: string; workspaceId: string };
  text: string;
  mode: 'follow_up' | 'steer';
  /** What the session asked for; a message unless set. channel: a role subscription into a channel of the target workspace. workflow: a global workflow change, with to naming every workspace. */
  kind?: PeerAccessKind | 'channel' | 'workflow';
  expiresAt: number;
}
