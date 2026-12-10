import { useHarnessName } from './SessionHarness.ts';
import React from 'react';
import type { Summary } from '../../../packages/protocol/src/index.ts';
import { failureLabel } from '../../../packages/protocol/src/usage.ts';
import type { SubagentMeta } from '../../../packages/protocol/src/subagents.ts';
const activeWorkers = (available: boolean, stale: boolean, subagents?: SubagentMeta) => available && !stale && subagents?.status === 'live' ? subagents.totalActive : 0;
export type ActivitySummary = Pick<Summary, 'state' | 'pending' | 'providerIssue' | 'needsAttention' | 'terminalUi' | 'background'>;
export function sessionActivity(summary: ActivitySummary, available: boolean, stale: boolean, status: string, subagents?: SubagentMeta, harnessName = 'Pi', question = false) {
  const workers = activeWorkers(available, stale, subagents);
  const uncertainWorkers = available && !stale && subagents?.status === 'stale' && subagents.totalActive > 0;
  const bg = !stale && available && status === 'online' ? summary.background : undefined;
  const counts = [bg?.jobs && `${bg.jobs} running background job${bg.jobs === 1 ? '' : 's'}`, bg?.subscriptions && `${bg.subscriptions} armed wait subscription${bg.subscriptions === 1 ? '' : 's'}`].filter(Boolean).join(', ');
  const state = summary.needsAttention ? { kind: 'waiting', label: 'Needs attention', hint: 'The agent flagged this session for your attention.' }
    : stale ? { kind: 'unknown', label: 'Unknown', hint: 'Coordinator disconnected.' }
    : !available ? status === 'stale' ? { kind: 'unknown', label: 'Stale', hint: `${harnessName} connection stale.` } : { kind: 'offline', label: 'Offline', hint: `${harnessName} disconnected.` }
    : summary.state === 'compacting' ? { kind: 'compacting', label: 'Compacting', hint: 'Compacting context.' }
    : question || summary.state === 'waiting_for_user' || summary.terminalUi && summary.terminalUi.kind !== 'custom' ? { kind: 'waiting', label: 'Waiting', hint: 'Waiting for input.' }
    : bg?.blocking ? { kind: 'background-wait', label: 'Background wait', hint: 'A tool is waiting for background work.' }
    : summary.state === 'working' && summary.providerIssue?.kind === 'reconnecting' ? { kind: 'limited', label: `Reconnecting${summary.providerIssue.attempt ? ` (${summary.providerIssue.attempt})` : ''}`, hint: `The model connection failed; retrying${summary.providerIssue.attempt ? `, attempt ${summary.providerIssue.attempt}` : ''}${summary.providerIssue.detail ? `: ${summary.providerIssue.detail}` : ''}.` }
    : summary.state === 'working' ? { kind: 'busy', label: 'Busy', hint: 'Working.' }
    : workers && !counts ? { kind: 'busy', label: 'Busy', hint: 'Parent ready.' }
    : summary.providerIssue ? { kind: ['usage_limit', 'rate_limit'].includes(summary.providerIssue.kind) ? 'limited' : 'provider-error', label: failureLabel(summary.providerIssue), hint: `Last model request: ${failureLabel(summary.providerIssue)}.` }
    : summary.pending ? { kind: 'queued', label: 'Queued', hint: 'Messages queued.' }
    : counts ? { kind: 'background', label: 'Background', hint: 'Parent ready.' }
    : uncertainWorkers ? { kind: 'unknown', label: 'Workers stale', hint: 'Subagent status is stale; active work is unconfirmed.' }
    : { kind: 'idle', label: 'Idle', hint: 'Ready.' };
  return { ...state, hint: [state.hint, counts && `${counts}.`, workers && `${workers} active subagent${workers === 1 ? '' : 's'}.`].filter(Boolean).join(' ') };
}
export function ComposerStatus({ summary, available, stale, status, subagents, question }: { question?: boolean; summary: ActivitySummary; available: boolean; stale: boolean; status: string; subagents?: SubagentMeta }) {
  const workers = activeWorkers(available, stale, subagents);
  const state = sessionActivity(summary, available, stale, status, subagents, useHarnessName(), question);
  const hint = `${state.hint}${!stale && available && summary.pending && state.kind !== 'queued' && (summary.state !== 'idle' || workers > 0 || summary.background?.blocking) ? ' Messages queued.' : ''}`;
  return <span className={`composer-status ${state.kind}`} role="status" aria-label="Session activity" aria-live="polite" aria-atomic="true" title={hint}><span className="composer-status-dot" aria-hidden="true" /><span>{state.label}{workers > 0 && ` · ${workers} agent${workers === 1 ? '' : 's'}`}</span><span className="sr-only">. {hint}</span></span>;
}
