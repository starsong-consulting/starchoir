import { nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';
import React, { useEffect, useId, useState } from 'react';
import { CommandButton, CommandDialog, CommandInput, Field, Select } from './CommandControls.tsx';
import { DEFAULT_WORKSPACE, type Workspace, type WorkspaceAccess, type WorkspaceApproval, type WorkspaceRule } from '../../../packages/protocol/src/workspaces.ts';
export const OPEN_APPROVALS = 'starchoir:open-workspace-approvals';

type Api = (path: string, body?: unknown, signal?: AbortSignal) => Promise<any>;
type Address = { id: string; machine: string; localId: string; runtime: string; workspaceId?: string; messageChannels?: boolean; controllable: boolean };

export function SessionWorkspacePicker({ session, spaces, move }: { session: Address; spaces: Workspace[]; move: (workspaceId: string) => Promise<void> }) {
  const current = session.workspaceId ?? DEFAULT_WORKSPACE;
  const [choice, setChoice] = useState(current);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const labelId = useId();
  useEffect(() => setChoice(current), [current]);
  return <div className="session-workspace">
    <span id={labelId}>Workspace</span><Select aria-labelledby={labelId} size="sm" value={choice} disabled={busy} onChange={event => { setChoice(event.target.value); setNotice(''); }} options={spaces.map(space => ({ value: space.id, label: space.name }))} />
    {choice !== current && <CommandButton size="sm" disabled={busy} onClick={async () => {
      setBusy(true); setNotice('');
      try { await move(choice); setNotice('Workspace updated.'); }
      catch { setNotice('Could not move this session. Check its current workspace and try again.'); }
      finally { setBusy(false); }
    }}>Move session</CommandButton>}
    {session.controllable && (session.messageChannels ?? !nativeIdentity(session.localId)) && spaces.length > 1 && <CommandButton size="sm" onClick={async () => {
      try { await navigator.clipboard.writeText(JSON.stringify({ machine: session.machine, localId: session.localId })); setNotice('Peer address copied. Share it with the sending session to request approval.'); }
      catch { setNotice('Could not copy the peer address.'); }
    }}>Copy peer address</CommandButton>}
    {notice && <small role="status">{notice}</small>}
  </div>;
}

const accessOptions: [WorkspaceAccess, string][] = [
  ['approval', 'Approval required to message'], ['message', 'Message'], ['history', 'Read conversation'], ['history_files', 'Read conversation and shared files'], ['history_message', 'Read conversation and message'], ['history_files_message', 'Read conversation, shared files, and message'],
];

/** Cross-workspace and global workflow requests: a sidebar button while any are pending, and the dialog the main-screen banner opens. */
export function WorkspaceApprovals({ spaces, count, call }: { spaces: Workspace[]; count: number; call: Api }) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [approvals, setApprovals] = useState<WorkspaceApproval[]>([]);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!open || !count) { setApprovals([]); return; }
    const controller = new AbortController();
    void call('workspace-approvals', undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) setApprovals(result.approvals);
    }).catch(() => { if (!controller.signal.aborted) setNotice('Could not load approval requests.'); });
    return () => controller.abort();
  }, [open, count, refresh, call]);
  const describe = (endpoint: WorkspaceApproval['from']) => `${spaces.find(space => space.id === endpoint.workspaceId)?.name ?? 'Workspace'}: ${endpoint.name}`;
  useEffect(() => { const show = () => { setNotice(''); setOpen(true); }; window.addEventListener(OPEN_APPROVALS, show); return () => window.removeEventListener(OPEN_APPROVALS, show); }, []);
  async function decide(id: string, approve: boolean, scope: 'once' | 'session' | 'always' = 'once') {
    if (busy) return;
    const request = approvals.find(row => row.id === id); const read = !!request?.kind && request.kind !== 'message' && request.kind !== 'workflow';
    setBusy(true); setNotice('');
    try {
      const response = await call('workspace-approvals', { id, approve, scope });
      if (request?.kind === 'workflow') { setApprovals(rows => rows.filter(row => row.id !== id)); setNotice(!approve ? 'Workflow change rejected.' : response.result?.kind === 'saved' ? 'Workflow saved.' : response.result?.message ?? 'The workflow could not be saved.'); return; }
      if (read) { setApprovals(rows => rows.filter(row => row.id !== id)); setNotice(approve ? `Allowed${scope === 'always' ? ' from now on' : scope === 'session' ? ' for this session' : ' once'}. ${request.kind === 'channel' ? 'Channel events now reach the session.' : 'The asking session retries its read.'}` : request.kind === 'channel' ? 'Subscription rejected.' : 'Read rejected.'); return; }
      setApprovals(rows => rows.filter(row => row.id !== id));
      const status = response.result?.status;
      setNotice(!approve ? 'Message rejected.' : status === 'accepted' || status === 'invoked' ? 'Approved and submitted for delivery.' : status === 'uncertain' ? 'Delivery is uncertain. Check the recipient before trying again.' : 'Approval did not deliver the message. The sender can check its status.');
    } catch (error) { setNotice((error as { status?: number }).status === 409 ? 'This request is no longer pending.' : 'Could not confirm the decision. Check the request before trying again.'); }
    finally { setBusy(false); setRefresh(value => value + 1); }
  }
  return <>
    {open && <CommandDialog title="Approval requests" onClose={() => setOpen(false)}>
      <section className="workspace-approvals" aria-label="Approval requests">
        {!approvals.length && <CommandButton size="sm" onClick={() => setRefresh(value => value + 1)}>Refresh requests</CommandButton>}
        {approvals.map(request => request.kind === 'workflow' ? <article className="workspace-approval" key={request.id}>
          <p><strong>From:</strong> {describe(request.from)} <small title={request.from.session}>{request.from.session.split('/').slice(2).join('/').slice(0, 12)}</small></p>
          <p>Wants to change a global workflow, which every workspace sees</p>
          <pre dir="auto">{request.text}</pre>
          <div className="workspace-approval-actions"><CommandButton size="sm" disabled={busy} onClick={() => void decide(request.id, false)}>Reject</CommandButton><CommandButton size="sm" variant="primary" disabled={busy} onClick={() => void decide(request.id, true)}>Approve</CommandButton></div>
        </article> : <article className="workspace-approval" key={request.id}>
          <p><strong>From:</strong> {describe(request.from)} <small title={request.from.session}>{request.from.session.split('/').slice(2).join('/').slice(0, 12)}</small><br /><strong>To:</strong> {describe(request.to)} <small title={request.to.session}>{request.to.session.split('/').slice(2).join('/').slice(0, 12)}</small></p>
          <p>{request.kind === 'channel' ? 'Wants to subscribe to a channel of this workspace' : request.kind === 'history' ? 'Wants to read the shared conversation' : request.kind === 'file' ? 'Wants to read a shared file' : request.mode === 'steer' ? 'Message: steer (may interrupt work)' : 'Message: follow-up'}</p>
          <pre dir="auto">{request.text}</pre>
          <div className="workspace-approval-actions"><CommandButton size="sm" disabled={busy} onClick={() => void decide(request.id, false)}>Reject</CommandButton><CommandButton size="sm" disabled={busy} title="Allow only this request" onClick={() => void decide(request.id, true, 'once')}>Allow once</CommandButton><CommandButton size="sm" disabled={busy} title="Allow this kind of request from this session to that workspace until the coordinator restarts" onClick={() => void decide(request.id, true, 'session')}>For this session</CommandButton><CommandButton size="sm" variant="primary" disabled={busy} title={`Add a rule: ${describe(request.from).split(':')[0]} may ${request.kind === 'history' ? 'read conversations in' : request.kind === 'file' ? 'read shared files in' : 'message'} ${describe(request.to).split(':')[0]}`} onClick={() => void decide(request.id, true, 'always')}>Always</CommandButton></div>
        </article>)}
        {notice && <p role="status" className="dialog-copy">{notice}</p>}
      </section>
    </CommandDialog>}
  </>;
}

/** Settings section: create workspaces and set access rules between them. */
export function WorkspaceSettings({ spaces, rules, create, setAccess }: { spaces: Workspace[]; rules?: WorkspaceRule[]; create: (name: string) => Promise<Workspace>; setAccess: (source: string, target: string, access: WorkspaceAccess | null) => Promise<void> }) {
  const [policyNotice, setPolicyNotice] = useState('');
  const [changingPolicy, setChangingPolicy] = useState(false);
  const [source, setSource] = useState(DEFAULT_WORKSPACE);
  const [target, setTarget] = useState('*');
  const stored = rules?.find(rule => rule.source === source && rule.target === target)?.access ?? '';
  const fallback = (target !== '*' && target !== source ? rules?.find(rule => rule.source === source && rule.target === '*') : undefined)?.access;
  const [draftPolicy, setDraftPolicy] = useState<WorkspaceAccess | ''>();
  const policy = draftPolicy ?? stored;
  const [name, setName] = useState('');
  const [createNotice, setCreateNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const fromId = useId(); const toId = useId(); const accessId = useId();
  const workspaceOptions = spaces.map(space => ({ value: space.id, label: space.name }));
  return <section className="dialog-stack workspace-settings"><h3>Workspaces</h3>
    <p className="dialog-copy">Sessions belong to one workspace. Filter the sidebar by workspace from the session filter.</p>
    <ul className="workspace-list">{spaces.map(space => <li key={space.id}>{space.name}{space.crosstalk ? <small> crosstalk</small> : null}</li>)}</ul>
    <form className="workspace-create" aria-label="New workspace" onSubmit={async event => {
      event.preventDefault(); if (saving || !name.trim()) return;
      setSaving(true); setCreateNotice('');
      try { const created = await create(name.trim()); setName(''); setCreateNotice(`Created ${created.name}.`); }
      catch { setCreateNotice('Could not create the workspace. Check for an existing workspace with that name.'); }
      finally { setSaving(false); }
    }}><Field label="New workspace"><span className="workspace-create-row"><CommandInput value={name} onChange={event => setName(event.target.value)} maxLength={60} disabled={saving} placeholder="Name" /><CommandButton type="submit" variant="primary" disabled={saving || !name.trim()}>Create</CommandButton></span></Field>{createNotice && <small role="status">{createNotice}</small>}</form>
    <form className="workspace-policy" aria-label="Workspace access" onSubmit={async event => {
      event.preventDefault(); if (changingPolicy || policy === stored) return;
      setChangingPolicy(true); setPolicyNotice('');
      try { await setAccess(source, target, policy || null); setDraftPolicy(undefined); setPolicyNotice('Access rule saved.'); }
      catch { setPolicyNotice('Could not confirm the change. Check the current rule before retrying.'); }
      finally { setChangingPolicy(false); }
    }}>
      <h4>Access rules</h4>
      <p className="dialog-copy">Access rules apply from source to target only. A specific target overrides the all-workspaces rule.</p>
      <div className="workspace-policy-fields">
        <span id={fromId}>From workspace</span><Select aria-labelledby={fromId} value={source} disabled={changingPolicy} onChange={event => { setSource(event.target.value); setDraftPolicy(undefined); setPolicyNotice(''); }} options={workspaceOptions} />
        <span id={toId}>To workspace</span><Select aria-labelledby={toId} value={target} disabled={changingPolicy} onChange={event => { setTarget(event.target.value); setDraftPolicy(undefined); setPolicyNotice(''); }} options={[{ value: '*', label: 'All other workspaces' }, ...workspaceOptions]} />
        <span id={accessId}>Access</span><Select aria-labelledby={accessId} value={policy} disabled={changingPolicy} onChange={event => setDraftPolicy(event.target.value as WorkspaceAccess | '')} options={[{ value: '', label: fallback ? `Inherit: ${accessOptions.find(([id]) => id === fallback)?.[1]}` : 'Default access' }, ...accessOptions.map(([id, label]) => ({ value: id, label }))]} />
      </div>
      <div><CommandButton type="submit" variant="primary" disabled={changingPolicy || policy === stored}>Save rule</CommandButton></div>
      {policyNotice && <p role="status" className="dialog-copy">{policyNotice}</p>}
    </form>
  </section>;
}
