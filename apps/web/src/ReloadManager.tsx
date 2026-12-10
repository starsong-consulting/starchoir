import React from 'react';
import { CommandButton, DialogCopy, DialogActions } from './CommandControls.tsx';
import type { ReloadJob } from '../../../packages/protocol/src/reloads.ts';
import { supportsExtensionReload } from '../../../packages/protocol/src/native-harness.ts';
import type { ReloadActions } from './DeferredReload.tsx';
import { SidebarControl, type MenuGroup } from './SidebarControl.tsx';

interface Target { id: string; localId: string; machine: string; controllable: boolean; advancedControls?: boolean; lifecycle?: { restart?: boolean }; summary?: { name?: string }; }
export type OlderReloads = { jobs: ReloadJob[]; next: { updated: number; id: string } | null };
type Kind = 'reload' | 'restart';
type Batch = { id: string; sessions: string[]; kind: Kind };

export function ReloadManager({ sessions, jobs, machine, machineName, available, queue, cancel, loadOlder, inactive }: ReloadActions & {
  sessions: Target[]; jobs: ReloadJob[]; machine: string; machineName: string; available: boolean; loadOlder: (after?: OlderReloads['next']) => Promise<OlderReloads>;
  inactive: { panel: React.ReactNode; onOpenChange: (open: boolean) => void };
}) {
  const [flight, setFlight] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const [review, setReview] = React.useState(false);
  const [retry, setRetry] = React.useState<Batch>();
  const waiting = jobs.filter(job => job.status === 'waiting');
  const [older, setOlder] = React.useState<OlderReloads>(); const [loadingOlder, setLoadingOlder] = React.useState(false);
  async function showOlder() {
    setLoadingOlder(true);
    try { const page = await loadOlder(older?.next); setOlder(previous => ({ jobs: [...(previous?.jobs ?? []), ...page.jobs], next: page.next })); }
    catch { setNotice('Could not load older requests. Try again.'); }
    finally { setLoadingOlder(false); }
  }
  // Session keys end in the conversation's local ID, which outlives the runtime a job was queued for.
  const names = React.useMemo(() => new Map(sessions.map(s => [`${s.machine}/${s.localId}`, s.summary?.name])), [sessions]);
  function jobName(job: ReloadJob) {
    const [jobMachine, , ...rest] = job.session.split('/'), localId = rest.join('/');
    return names.get(`${jobMachine}/${localId}`) || localId || job.session;
  }
  const jobList = (rows: ReloadJob[]) => <ul className="reload-jobs">{rows.map(job => <li key={job.id}><span>{jobName(job)}</span> <small>{job.kind ?? 'reload'} · {job.status} · <time dateTime={new Date(job.updated).toISOString()}>{new Date(job.updated).toLocaleString()}</time></small></li>)}</ul>;

  async function submit(batch: Batch) {
    setReview(false); setFlight(true); setNotice(`Scheduling ${batch.kind}…`);
    try {
      const jobs = await queue(batch.id, batch.sessions, batch.kind);
      setRetry(undefined); setNotice(`Scheduled ${jobs.length} session ${batch.kind}${jobs.length === 1 ? '' : 's'} on the coordinator. You can close this tab.`);
    } catch (error) {
      if ((error as { status?: number }).status === 409) { setRetry(undefined); setNotice(`${batch.kind === 'restart' ? 'Restart' : 'Reload'} declined. Check session capabilities and pending maintenance before scheduling again.`); }
      else { setRetry(batch); setNotice(`Could not confirm the ${batch.kind} request. Retry to check the same sessions.`); }
    } finally { setFlight(false); }
  }
  async function cancelWaiting() {
    setFlight(true); setNotice('Cancelling waiting requests…');
    try {
      const results = await cancel(waiting.map(job => job.id));
      setNotice(`Cancelled ${results.filter(job => job.status === 'cancelled').length} waiting requests. Requests already sent are unchanged.`);
    } catch { setNotice('Could not confirm cancellation. Check the queue before trying again.'); }
    finally { setFlight(false); }
  }
  const receipt = <>{notice && <p role="status">{notice}</p>}{retry && <CommandButton disabled={!available || flight} onClick={() => void submit(retry)}>Retry {retry.kind} request</CommandButton>}</>;
  function schedule(kind: Kind, scoped: boolean): MenuGroup['entries'][number] {
    const verb = kind === 'reload' ? 'Reload' : 'Restart';
    const targets = sessions.filter(s => s.controllable && (!scoped || s.machine === machine) &&
      (kind === 'reload' ? supportsExtensionReload(s.localId, s.advancedControls) : s.lifecycle?.restart));
    const disabled = !available || flight || !!retry || !targets.length;
    return {
      label: `${verb} ${scoped ? 'this machine' : 'all sessions'} when idle`, disabled, furtherInput: true,
      onOpenChange: open => setReview(open),
      panel: close => review ? <><p className="dialog-lead">{kind === 'reload' ? 'Reload installed Pi extensions' : 'Restart the session process'} for {targets.length} eligible connected {targets.length === 1 ? 'session' : 'sessions'} {scoped ? `on ${machineName}` : 'across all machines'}?</p>
        <DialogCopy>Each request waits until the session is idle with no queued messages or open prompts. The coordinator keeps it if you close this tab.</DialogCopy>
        <DialogActions><CommandButton data-initial-focus onClick={close}>Cancel</CommandButton>
          <CommandButton variant="primary" disabled={disabled} onClick={() => void submit({ id: crypto.randomUUID(), sessions: targets.map(row => row.id), kind })}>Schedule {kind}</CommandButton></DialogActions></> : receipt,
    };
  }
  const groups: MenuGroup[] = [{ label: 'All machines', entries: [schedule('reload', false), schedule('restart', false)] }];
  if (machine) groups.push({ label: `Machine: ${machineName}`, entries: [schedule('reload', true), schedule('restart', true)] });
  groups.push({ label: 'Management', entries: [
    // A function panel renders only while the dialog is open: the job list is long and dates are slow to format.
    { label: 'Manage maintenance requests', panel: () => <><p>{waiting.length} waiting · {jobs.filter(job => job.status === 'sending').length} sent · {jobs.filter(job => job.status === 'uncertain').length} unconfirmed</p>
      <CommandButton variant="danger" disabled={!available || flight || !waiting.length} onClick={() => void cancelWaiting()}>Cancel waiting requests</CommandButton>{receipt}
      {jobs.length ? jobList([...jobs].sort((a, b) => b.updated - a.updated)) : <p>No requests in the last day.</p>}
      {older && (older.jobs.length ? jobList(older.jobs) : <p>No older requests.</p>)}
      {(!older || older.next) && <CommandButton disabled={loadingOlder} onClick={() => void showOlder()}>{loadingOlder ? 'Loading…' : 'Show older'}</CommandButton>}</> },
    { label: 'Inactive sessions', ...inactive },
  ] });
  return <SidebarControl icon="actions" label="Actions" groups={groups} />;
}
