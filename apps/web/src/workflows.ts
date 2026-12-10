import { requestFailure } from './network.ts';
import { sessionTarget, type Workflow, type WorkflowAuthor, type WorkflowMutation, type WorkflowScope, type WorkflowSummary, type WorkflowVersion } from '../../../packages/protocol/src/workflows.ts';

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/workflows${path}`, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', signal: AbortSignal.timeout(20_000) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(requestFailure(response.status, result)), { status: response.status });
  return result as T;
}

export const listWorkflows = async (session?: string) => (await request<{ workflows: WorkflowSummary[] }>(session ? `?session=${encodeURIComponent(session)}` : '')).workflows;
export const getWorkflow = async (id: string) => (await request<{ workflow: Workflow }>(`/${id}`)).workflow;
export const workflowVersions = async (id: string) => (await request<{ versions: WorkflowVersion[] }>(`/${id}/versions`)).versions;
export const mutateWorkflow = async (mutation: WorkflowMutation) => (await request<{ workflow: Workflow | null }>('', mutation)).workflow;

/** Names for scope targets, built from what the dashboard inventory already has. */
export interface ScopeNames {
  labels: { id: string; name: string }[];
  projects: { id: string; name: string }[];
  workspaces: { id: string; name: string }[];
  sessions: { machine: string; localId: string; summary: { name?: string; cwd: string } }[];
}
const sessionLabel = (row: ScopeNames['sessions'][number]) => row.summary.name || row.summary.cwd.split(/[\\/]/).filter(Boolean).slice(-2).join('/') || row.localId;
export function scopeName(names: ScopeNames, scope: WorkflowScope, target: string): string {
  if (scope === 'global') return 'Global';
  if (scope === 'session') { const row = names.sessions.find(item => sessionTarget(item.machine, item.localId) === target); return row ? `Session: ${sessionLabel(row)}` : 'Session: not connected'; }
  const list = scope === 'label' ? names.labels : scope === 'project' ? names.projects : names.workspaces;
  const found = list.find(item => item.id === target);
  return `${scope[0].toUpperCase()}${scope.slice(1)}: ${found?.name ?? 'removed'}`;
}
export function authorName(names: ScopeNames, author: WorkflowAuthor): string {
  if (author.kind === 'user') return 'you';
  const row = names.sessions.find(item => item.machine === author.machine && item.localId === author.localId);
  return row ? `session ${sessionLabel(row)}` : `session ${author.name || author.localId}`;
}
export const formatTime = (value: number) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
