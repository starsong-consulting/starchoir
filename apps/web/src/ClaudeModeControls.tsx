import React from 'react';
import type { Summary } from '../../../packages/protocol/src/index.ts';
import { serverNow } from './server-clock.ts';
import { ApprovalMode } from './ApprovalMode.tsx';

type Target = { id: string; summary: Summary; question?: unknown; claudeBusyModes?: boolean };
// Key this component by coordinator session (includes runtime), never by the logical handoff.
export function ClaudeModeControls({ target, available, destination, request, commands }: {
  target: Target; available: boolean; destination: boolean;
  request(path: string, data: unknown): Promise<{ status: string }>;
  commands: { id: string; session: string; status: string }[];
}) {
  const modes = target.summary.approvalModes;
  const [staged, setStaged] = React.useState<string>();
  const [flight, setFlight] = React.useState<{ id: string; mode: string }>();
  const [error, setError] = React.useState('');
  const waiting = !target.claudeBusyModes && (target.summary.state !== 'idle' || target.summary.pending || !!target.question);
  const dispatch = React.useCallback((mode: string) => {
    const id = crypto.randomUUID(), at = Date.now();
    setFlight({ id, mode }); setError('');
    void request('control', { id, session: target.id, requestedAt: serverNow(at), control: { kind: 'approval_mode', mode } }).then(result => {
      if (!['invoked', 'accepted'].includes(result.status)) throw Error(result.status);
    }).catch(reason => { setFlight(undefined); setError(`Mode change not confirmed: ${reason.message}`); });
  }, [target.id, request]);
  React.useEffect(() => {
    if (!staged) return;
    if (!available || !modes?.choices.includes(staged)) { setStaged(undefined); return; }
    if (!waiting && !flight) { setStaged(undefined); dispatch(staged); }
  }, [staged, available, modes, waiting, flight, dispatch]);
  const receipt = commands.find(c => c.id === flight?.id && c.session === target.id)?.status;
  React.useEffect(() => {
    if (!flight) return;
    if (receipt && !['invoked', 'accepted'].includes(receipt)) { setError(`Mode change: ${receipt}`); setFlight(undefined); }
    else if ((modes?.pending ?? modes?.current) === flight.mode) setFlight(undefined);
  }, [flight, modes, receipt]);
  React.useEffect(() => {
    if (!flight) return;
    const timer = setTimeout(() => { setError('Mode change unconfirmed; check Control activity.'); setFlight(undefined); }, 35_000);
    return () => clearTimeout(timer);
  }, [flight]);
  function choose(mode: string) {
    if (!available || flight || !modes?.choices.includes(mode)) return;
    setError('');
    if (staged && mode === (modes.pending ?? modes.current)) { setStaged(undefined); return; }
    if (waiting) setStaged(mode); else dispatch(mode);
  }
  const status = error || (staged ? `${staged === 'bypassPermissions' ? 'YOLO' : 'Change'} applies once this runtime is idle; keep this conversation open.` : flight ? 'Waiting for Claude to confirm.' : '');
  return <div className="conversation-mode">
    {modes && <ApprovalMode harness="claude" settings={staged ? { ...modes, pending: staged } : modes} disabled={!available || !!flight} choose={choose} status={status ? `${destination ? 'Handoff destination: ' : ''}${status}` : undefined} />}
  </div>;
}
