import { useHarnessName } from './SessionHarness.ts';
import React from 'react';
import { createPortal } from 'react-dom';
import { ActionIcon } from './ActionIcon.tsx';
import type { ReloadJob } from '../../../packages/protocol/src/reloads.ts';
export const ReloadStatusTarget = React.createContext<HTMLElement | null>(null);
export interface ReloadActions { queue: (id: string, sessions: string[], kind?: 'reload' | 'restart') => Promise<ReloadJob[]>; cancel: (ids: string[]) => Promise<ReloadJob[]>; }
function statusText(kind: 'reload' | 'restart', name: string, status: ReloadJob['status']) {
  const action = kind === 'restart' ? 'Restart' : 'Reload';
  return {
    waiting: `${action} queued on the coordinator. You can close this tab.`,
    sending: `${action} sent. Waiting for ${name} to confirm receipt.`,
    invoked: `${name} received the ${kind} request.`,
    uncertain: `${action} receipt is unconfirmed. Check ${name}; it will not be resent automatically.`,
    failed: `${action} was not applied. Check this session before requesting another ${kind}.`,
    cancelled: `Queued ${kind} cancelled.`,
  }[status];
}
export function DeferredReload({ session, available, job, queue, cancel, compact = false, inBar = false, kind = 'reload' }: ReloadActions & { session: string; available: boolean; job?: ReloadJob; compact?: boolean; inBar?: boolean; kind?: 'reload' | 'restart' }) {
  const verb = kind; const name = useHarnessName();
  const statusTarget = React.useContext(ReloadStatusTarget);
  const [local, setLocal] = React.useState<ReloadJob>(); const [notice, setNotice] = React.useState(''); const [flight, setFlight] = React.useState(false);
  const request = React.useRef<string | undefined>(undefined); const alive = React.useRef(true);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const current = local && (!job || local.updated >= job.updated) ? local : job;
  const active = current && ['waiting', 'sending', 'uncertain'].includes(current.status);
  const message = notice || (current ? statusText(kind, name, current.status) : '');
  const status = message ? <p role="status" className={inBar ? 'sr-only' : undefined}>{message}</p> : null;
  return <div className="deferred-reload"><button type="button" className={inBar ? 'command-button' : compact ? 'sheet-action' : undefined} data-variant={inBar ? 'ghost' : undefined} data-size={inBar ? 'md' : undefined} aria-label={verb === 'restart' ? 'Restart when idle' : 'Reload when idle'} title={message || (verb === 'restart' ? `Restart the ${name} process when this session becomes idle` : 'Reload extensions when this session becomes idle')} disabled={!available || !!active || flight} onClick={async () => {
    if (!request.current && !window.confirm(`Schedule one ${verb} for this exact ${name} session when it is idle with no queued messages or open prompts? The coordinator keeps the request if you close this tab.`)) return;
    request.current ??= crypto.randomUUID(); setFlight(true); setNotice('');
    try {
      const jobs = await queue(request.current, [session], kind); if (!jobs[0]) throw new Error('Missing request');
      request.current = undefined; if (alive.current) setLocal(jobs[0]);
    } catch (error) {
      if (alive.current && (error as { status?: number }).status === 409) { request.current = undefined; setNotice('Request declined. Check the session connection and pending maintenance.'); }
      else if (alive.current) setNotice(`${verb === 'restart' ? 'Restart' : 'Reload'} scheduling not confirmed. Retrying checks the same request.`);
    }
    finally { if (alive.current) setFlight(false); }
  }}>{inBar ? <><ActionIcon name={kind === 'restart' ? 'restart' : 'scheduled'} />{verb === 'restart' ? 'Restart' : 'Reload'}</> : compact ? <><ActionIcon name={kind === 'restart' ? 'restart' : 'scheduled'} /><span>{current?.status === 'waiting' ? 'Queued' : current?.status === 'uncertain' ? 'Check' : verb === 'restart' ? 'Restart later' : 'Reload later'}</span></> : verb === 'restart' ? 'Restart when idle' : 'Reload when idle'}</button>{current?.status === 'waiting' && <button type="button" className={inBar ? 'command-button' : compact ? 'sheet-action' : undefined} data-variant={inBar ? 'ghost' : undefined} data-size={inBar ? 'md' : undefined} aria-label={verb === 'restart' ? 'Cancel queued restart' : 'Cancel queued reload'} title={verb === 'restart' ? 'Cancel queued restart' : 'Cancel queued reload'} disabled={flight} onClick={async () => {
    setFlight(true); setNotice('');
    try { const jobs = await cancel([current.id]); if (alive.current && jobs[0]) setLocal(jobs[0]); }
    catch { if (alive.current) setNotice('Could not confirm cancellation. Check the queue before trying again.'); }
    finally { if (alive.current) setFlight(false); }
  }}>{inBar ? <><ActionIcon name="close" />Cancel</> : compact ? <><ActionIcon name="close" /><span>Cancel</span></> : `Cancel queued ${verb}`}</button>}{compact && statusTarget ? createPortal(status, statusTarget) : status}</div>;
}
