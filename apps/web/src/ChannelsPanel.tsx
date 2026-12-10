import React from 'react';
import { ActionIcon } from './ActionIcon.tsx';
import { SessionAnchor } from './SessionNavigation.tsx';
import { Callout, Chip, CommandButton, CommandInput, CommandTextarea, DialogActions, DialogCopy, EmptyState, Field, Segmented, Select } from './CommandControls.tsx';
import { channelEvent, channelOverview, formatRules, mutateChannels, parseRoles, parseRules } from './channels.ts';
import { formatTime } from './workflows.ts';
import { DEFAULT_WORKSPACE } from '../../../packages/protocol/src/workspaces.ts';
import type { ChannelAuthor, ChannelEventDetail, ChannelEventSummary, ChannelMutation, ChannelOverview, ChannelParty, ChannelView } from '../../../packages/protocol/src/channels.ts';

const message = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback;
const authorName = (author: ChannelAuthor) => author.kind === 'session' ? author.name : author.kind === 'source' ? `Source ${author.name}` : author.kind === 'user' ? 'You' : 'Starchoir';
const severityTone = { info: 'neutral', warning: 'warn', critical: 'danger' } as const;
function SessionLink({ party }: { party: ChannelParty }) {
  return party.session ? <SessionAnchor href={`/s/${encodeURIComponent(party.session)}`}>{party.name}</SessionAnchor> : <span>{party.name}</span>;
}
function statusChip(event: ChannelEventSummary) {
  if (event.status === 'resolved') return <Chip tone="success">Resolved</Chip>;
  if (event.claimedBy) return <Chip tone="accent">{event.acked ? 'Acknowledged' : 'Claimed'}</Chip>;
  if (event.escalated) return <Chip tone="danger">Escalated</Chip>;
  return event.status === 'info' ? <Chip>Info</Chip> : <Chip tone="attention">Firing</Chip>;
}

/** Settings section for role channels: the event feed, channels with their webhook sources, and role subscribers. */
export function ChannelsPanel({ workspaces, sessions = [] }: { workspaces: { id: string; name: string }[]; sessions?: { machine: string; localId: string; name: string }[] }) {
  const [data, setData] = React.useState<ChannelOverview>(); const [error, setError] = React.useState(''); const [busy, setBusy] = React.useState(false);
  const [shown, setShown] = React.useState<'open' | 'all'>('open'); const [expanded, setExpanded] = React.useState<string>();
  const [editing, setEditing] = React.useState<ChannelView | 'new'>(); const [issued, setIssued] = React.useState<{ channel: string; source: string; token: string; path: string }>();
  const alive = React.useRef(true);
  const load = React.useCallback(async () => {
    try { const result = await channelOverview(); if (alive.current) { setData(result); setError(''); } }
    catch (reason) { if (alive.current) setError(message(reason, 'Channels could not be loaded.')); }
  }, []);
  React.useEffect(() => { alive.current = true; void load(); const timer = setInterval(() => void load(), 15_000); return () => { alive.current = false; clearInterval(timer); }; }, [load]);
  async function change(mutation: ChannelMutation) {
    setBusy(true); setError('');
    try { const result = await mutateChannels(mutation); await load(); return result; }
    catch (reason) { if (alive.current) setError(message(reason, 'The change could not be saved.')); }
    finally { if (alive.current) setBusy(false); }
  }
  async function addSource(channel: ChannelView, name: string, adapter: 'alertmanager' | 'generic') {
    const result = await change({ action: 'create_source', channelId: channel.id, name, adapter });
    if (result?.source && alive.current) setIssued({ channel: channel.name, source: name, token: result.source.token, path: result.source.path });
  }

  if (editing) return <ChannelEditor channel={editing === 'new' ? undefined : editing} workspaces={workspaces} close={saved => { setEditing(undefined); if (saved) void load(); }} />;
  const events = (data?.events ?? []).filter(event => shown === 'all' || event.status === 'firing' || event.status === 'info' && Date.now() - event.lastSeen < 86_400_000);
  const roles = [...new Set((data?.subscriptions ?? []).map(item => item.role))];
  // Roles a channel can hand out: its defaults and the roles of its label rules.
  const offered = [...new Set((data?.channels ?? []).flatMap(channel => [...channel.defaultRoles, ...channel.rules.flatMap(rule => rule.roles)]))].sort();
  const [assignRole, setAssignRole] = React.useState(''); const [assignSession, setAssignSession] = React.useState('');
  return <section className="dialog-stack channels-panel"><h3>Channels</h3>
    <DialogCopy>Channels carry events from monitoring, CI and other sessions to the sessions that hold a role. A session subscribes to a role with its channel_subscribe tool and is told about each new event; in a claim channel one session takes it. Critical events nobody takes can reach you by push (Notifications).</DialogCopy>
    {error && <Callout tone="danger" action={<CommandButton size="sm" onClick={() => void load()}>Reload</CommandButton>}>{error}</Callout>}
    {issued && <Callout tone="success" title={`Token for source ${issued.source} on ${issued.channel}`} action={<CommandButton size="sm" onClick={() => setIssued(undefined)}>Done</CommandButton>}>
      <p>Copy it now; it is not shown again. Send events with POST to <code>{window.location.origin}{issued.path}</code> and the header <code>Authorization: Bearer &lt;token&gt;</code>.</p>
      <p className="channel-token">{issued.token}</p>
    </Callout>}

    <div className="workflow-toolbar"><h4>Events</h4><Segmented label="Events shown" size="sm" value={shown} onChange={setShown} options={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} /></div>
    {!data ? <p className="projects-empty">Loading channels…</p>
      : !events.length ? <EmptyState icon="notifications" title={shown === 'open' ? 'No open events' : 'No events yet'}>Events appear here when a source posts to a channel or a session publishes one.</EmptyState>
      : <ul className="workflow-list channel-events" aria-label="Channel events">{events.map(event => <li key={event.id} data-status={event.status}>
        <div className="workflow-row">
          <ActionIcon name="notifications" />
          <div className="workflow-row-text">
            <span className="workflow-row-title"><strong>{event.title}</strong>{statusChip(event)}<Chip tone={severityTone[event.severity]}>{event.severity}</Chip></span>
            <small>{event.channel}{event.roles.length ? ` · ${event.roles.join(', ')}` : ' · no role'}{event.claimedBy && <> · taken by <SessionLink party={event.claimedBy} /></>}</small>
            <small className="workflow-meta">Since {formatTime(event.firstSeen)}{event.resolvedAt ? ` · resolved ${formatTime(event.resolvedAt)}` : event.lastSeen > event.firstSeen ? ` · last seen ${formatTime(event.lastSeen)}` : ''}{event.notes ? ` · ${event.notes} note${event.notes === 1 ? '' : 's'}` : ''}</small>
          </div>
          <CommandButton size="sm" variant="ghost" aria-expanded={expanded === event.id} onClick={() => setExpanded(expanded === event.id ? undefined : event.id)}>{expanded === event.id ? 'Hide' : 'Details'}</CommandButton>
        </div>
        {expanded === event.id && <EventDetail id={event.id} revision={`${event.revision}/${event.notes}/${event.claimedBy?.localId ?? ''}/${event.acked}`} busy={busy} change={change} />}
      </li>)}</ul>}

    <div className="workflow-toolbar"><h4>Channels</h4><CommandButton size="sm" disabled={busy} onClick={() => setEditing('new')}><ActionIcon name="new" />New channel</CommandButton></div>
    {data && <ul className="workflow-list" aria-label="Channels">{data.channels.map(channel => <li key={channel.id}>
      <div className="workflow-row">
        <ActionIcon name="workflow" />
        <div className="workflow-row-text">
          <span className="workflow-row-title"><strong>{channel.name}</strong><Chip>{channel.mode === 'claim' ? `Claim, ${channel.leaseMinutes} min lease` : 'Notify all'}</Chip>{channel.builtin && <Chip title="Starchoir reports rejected agent handshakes and failed wake-ups here">Built in</Chip>}</span>
          <small>{workspaces.find(space => space.id === channel.workspaceId)?.name ?? 'Default workspace'} · roles: {[...new Set([...channel.defaultRoles, ...channel.rules.flatMap(rule => rule.roles)])].join(', ') || 'from events only'}{channel.workflow ? ` · workflow ${channel.workflow}` : ''}{channel.escalateMinutes ? ` · push after ${channel.escalateMinutes} min` : ''}</small>
          {channel.sources.map(source => <small key={source.id} className="workflow-meta">Source {source.name} ({source.adapter === 'alertmanager' ? 'Alertmanager' : 'generic webhook'}) · {source.lastSeen ? `last event ${formatTime(source.lastSeen)}` : 'nothing received yet'} <CommandButton size="sm" variant="ghost" disabled={busy} onClick={() => { if (window.confirm(`Delete source ${source.name}? Its token stops working.`)) void change({ action: 'delete_source', id: source.id }); }}>Delete</CommandButton></small>)}
          {!channel.builtin && <SourceForm busy={busy} taken={channel.sources.map(source => source.name)} add={(name, adapter) => void addSource(channel, name, adapter)} />}
        </div>
        <CommandButton size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(channel)}>Edit</CommandButton>
        {!channel.builtin && <CommandButton size="sm" variant="ghost" disabled={busy} onClick={() => { if (window.confirm(`Delete channel ${channel.name} with its events and sources?`)) void change({ action: 'delete_channel', id: channel.id }); }}>Delete</CommandButton>}
      </div>
    </li>)}</ul>}

    <h4>Subscribers</h4>
    {data && (!roles.length ? <p className="projects-empty">No session has subscribed to a role yet. Assign a role below, or ask a session to subscribe itself.</p>
      : <ul className="workflow-list" aria-label="Role subscribers">{data.subscriptions.map(item => <li key={`${item.machine}/${item.localId}/${item.role}`}>
        <div className="workflow-row">
          <ActionIcon name="machine" />
          <div className="workflow-row-text">
            <span className="workflow-row-title"><strong>{item.role}</strong><SessionLink party={item} />{item.online ? <Chip tone="success">Running</Chip> : <Chip title="The Dispatcher is told about events for ended subscribers and decides whether to resume one">Ended</Chip>}</span>
            <small className="workflow-meta">{item.minSeverity === 'info' ? 'All severities' : `${item.minSeverity} and above`} · {item.offline === 'hold' ? 'events are kept while it is not running' : 'events are dropped while it is not running'}</small>
          </div>
          <CommandButton size="sm" variant="ghost" disabled={busy} onClick={() => void change({ action: 'unsubscribe', machine: item.machine, localId: item.localId, role: item.role })}>Remove</CommandButton>
        </div>
      </li>)}</ul>)}
    {offered.length > 0 && sessions.length > 0 && <form className="channel-assign" aria-label="Assign a role" onSubmit={event => {
      event.preventDefault(); const target = sessions.find(item => `${item.machine}/${item.localId}` === assignSession);
      if (target && assignRole) void change({ action: 'subscribe', machine: target.machine, localId: target.localId, role: assignRole }).then(() => setAssignSession(''));
    }}>
      <Select size="sm" aria-label="Role" value={assignRole} onChange={event => setAssignRole(event.target.value)} options={[{ value: '', label: 'Role' }, ...offered.map(role => ({ value: role, label: role }))]} />
      <Select size="sm" aria-label="Session" value={assignSession} onChange={event => setAssignSession(event.target.value)} options={[{ value: '', label: 'Session' }, ...sessions.map(item => ({ value: `${item.machine}/${item.localId}`, label: item.name }))]} />
      <CommandButton size="sm" type="submit" disabled={busy || !assignRole || !assignSession}>Assign role</CommandButton>
    </form>}
  </section>;
}

function SourceForm({ busy, taken, add }: { busy: boolean; taken: string[]; add(name: string, adapter: 'alertmanager' | 'generic'): void }) {
  const [open, setOpen] = React.useState(false); const [name, setName] = React.useState(''); const [adapter, setAdapter] = React.useState<'alertmanager' | 'generic'>('alertmanager');
  const valid = /^[a-z0-9][a-z0-9-]*$/.test(name) && !taken.includes(name);
  if (!open) return <span><CommandButton size="sm" disabled={busy} onClick={() => setOpen(true)}><ActionIcon name="new" />Add source</CommandButton></span>;
  return <span className="channel-note-form">
    <CommandInput aria-label="Source name" placeholder="Source name, e.g. alertmanager" value={name} onChange={event => setName(event.target.value)} />
    <Select aria-label="Source format" size="sm" value={adapter} onChange={event => setAdapter(event.target.value as 'alertmanager' | 'generic')} options={[{ value: 'alertmanager', label: 'Alertmanager' }, { value: 'generic', label: 'Generic webhook' }]} />
    <CommandButton size="sm" variant="primary" disabled={busy || !valid} onClick={() => { add(name, adapter); setOpen(false); setName(''); }}>Create token</CommandButton>
    <CommandButton size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</CommandButton>
  </span>;
}

function EventDetail({ id, revision, busy, change }: { id: string; revision: string; busy: boolean; change(mutation: ChannelMutation): Promise<unknown> }) {
  const [event, setEvent] = React.useState<ChannelEventDetail>(); const [error, setError] = React.useState(''); const [note, setNote] = React.useState('');
  React.useEffect(() => { let alive = true; channelEvent(id).then(result => { if (alive) { setEvent(result); setError(''); } }, reason => { if (alive) setError(message(reason, 'The event could not be loaded.')); }); return () => { alive = false; }; }, [id, revision]);
  if (error) return <div className="channel-detail"><Callout tone="danger">{error}</Callout></div>;
  if (!event) return <div className="channel-detail"><small>Loading…</small></div>;
  const links = Object.entries(((event.payload as { links?: Record<string, unknown> } | null)?.links) ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && /^https?:\/\//.test(entry[1]));
  const waiting = (event.deliveries ?? []).filter(item => !item.seen && !item.relay && item.state !== 'done');
  return <div className="channel-detail">
    {event.summary && <p>{event.summary}</p>}
    <small>From {authorName(event.source)} · event {event.id.slice(0, 8)}{event.leaseUntil ? ` · claim lasts until ${formatTime(event.leaseUntil)}` : ''}</small>
    {links.length > 0 && <small>{links.map(([name, url], index) => <React.Fragment key={name}>{index > 0 && ' · '}<a href={url} target="_blank" rel="noreferrer noopener">{name}</a></React.Fragment>)}</small>}
    {(event.deliveries?.length ?? 0) > 0 && <small>Told: {event.deliveries!.filter(item => item.seen).map(item => `${item.to.name}${item.acked ? ' (acknowledged)' : ''}`).join(', ') || 'nobody yet'}{waiting.length ? ` · waiting: ${waiting.map(item => item.to.name).join(', ')}` : ''}</small>}
    {event.noteList.length > 0 && <ul aria-label="Notes">{event.noteList.map((item, index) => <li key={index}><strong>{authorName(item.author)}</strong> <small>{formatTime(item.at)}</small><div>{item.text}</div></li>)}</ul>}
    <details><summary>Payload</summary><pre>{typeof event.payload === 'string' ? event.payload : JSON.stringify(event.payload, null, 2)}</pre></details>
    <div className="channel-note-form">
      <CommandInput aria-label="Note" placeholder="Add a note for the sessions on this event" value={note} maxLength={2000} onChange={item => setNote(item.target.value)} />
      <CommandButton size="sm" disabled={busy || !note.trim()} onClick={() => void change({ action: 'note', id, text: note.trim() }).then(() => setNote(''))}>Add note</CommandButton>
    </div>
    {event.status !== 'resolved' && <DialogActions>
      <CommandButton size="sm" disabled={busy} onClick={() => void change({ action: 'resolve', id, ...(note.trim() ? { note: note.trim() } : {}) }).then(() => setNote(''))}>Mark resolved</CommandButton>
      {!event.acked && <CommandButton size="sm" disabled={busy} title="Stops the push escalation" onClick={() => void change({ action: 'ack', id })}>Acknowledge</CommandButton>}
      {event.claimedBy && <CommandButton size="sm" disabled={busy} title="Offers the event to the subscribers again" onClick={() => void change({ action: 'release', id })}>Release claim</CommandButton>}
    </DialogActions>}
  </div>;
}

function ChannelEditor({ channel, workspaces, close }: { channel?: ChannelView; workspaces: { id: string; name: string }[]; close(saved: boolean): void }) {
  const [name, setName] = React.useState(channel?.name ?? ''); const [workspaceId, setWorkspaceId] = React.useState(channel?.workspaceId ?? DEFAULT_WORKSPACE);
  const [mode, setMode] = React.useState<'notify' | 'claim'>(channel?.mode ?? 'notify'); const [lease, setLease] = React.useState(String(channel?.leaseMinutes ?? 30)); const [escalate, setEscalate] = React.useState(String(channel?.escalateMinutes ?? 10));
  const [workflow, setWorkflow] = React.useState(channel?.workflow ?? ''); const [roles, setRoles] = React.useState(channel?.defaultRoles.join(', ') ?? ''); const [rules, setRules] = React.useState(formatRules(channel?.rules ?? []));
  const [busy, setBusy] = React.useState(false); const [error, setError] = React.useState('');
  const spaces = workspaces.some(space => space.id === workspaceId) ? workspaces : [{ id: workspaceId, name: 'Default workspace' }, ...workspaces];
  async function save() {
    setBusy(true); setError('');
    try {
      await mutateChannels({ action: 'save_channel', ...(channel ? { id: channel.id } : {}), name: name.trim(), workspaceId, mode, leaseMinutes: Number(lease) || 30, escalateMinutes: Number(escalate) || 0, ...(workflow.trim() ? { workflow: workflow.trim() } : {}), defaultRoles: parseRoles(roles), rules: parseRules(rules) });
      close(true);
    } catch (reason) { setError(message(reason, 'The channel could not be saved.')); setBusy(false); }
  }
  return <section className="dialog-stack channels-panel"><h3>{channel ? `Channel ${channel.name}` : 'New channel'}</h3>
    {error && <Callout tone="danger">{error}</Callout>}
    <div className="channel-form">
      <div className="channel-form-row">
        <Field label="Name" hint="Lowercase letters, digits and dashes. Part of the webhook address."><CommandInput value={name} disabled={channel?.builtin} onChange={event => setName(event.target.value)} placeholder="summit-monitoring" /></Field>
        <Field label="Workspace" hint="Sessions in this workspace, and workspaces allowed to message it, can use the channel."><Select aria-label="Workspace" value={workspaceId} onChange={event => setWorkspaceId(event.target.value)} options={spaces.map(space => ({ value: space.id, label: space.name }))} /></Field>
      </div>
      <Field label="Delivery"><Segmented label="Delivery" value={mode} onChange={setMode} options={[{ value: 'notify', label: 'Notify all subscribers' }, { value: 'claim', label: 'One session claims' }]} /></Field>
      <div className="channel-form-row">
        {mode === 'claim' && <Field label="Claim lease (minutes)" hint="An unacknowledged claim expires and the event is offered again."><CommandInput type="number" min={1} max={1440} value={lease} onChange={event => setLease(event.target.value)} /></Field>}
        <Field label="Push after (minutes)" hint="Critical events nobody took by then are pushed to you. 0 turns it off."><CommandInput type="number" min={0} max={1440} value={escalate} onChange={event => setEscalate(event.target.value)} /></Field>
        <Field label="Triage workflow" hint="Optional workflow name mentioned in notifications."><CommandInput value={workflow} onChange={event => setWorkflow(event.target.value)} placeholder="summit-alert-triage" /></Field>
      </div>
      <Field label="Default roles" hint="Used when an event names no role and no rule matches. Separate with commas."><CommandInput value={roles} onChange={event => setRoles(event.target.value)} placeholder="summit-ops" /></Field>
      <Field label="Role rules" hint="One per line: label=value -> role. Labels come from the alert; severity is info, warning or critical. An alert label starchoir_role overrides the rules."><CommandTextarea rows={4} value={rules} onChange={event => setRules(event.target.value)} placeholder={'job=stoneway -> mail-admin\nseverity=critical -> summit-ops'} /></Field>
    </div>
    <DialogActions><CommandButton variant="primary" disabled={busy || !name.trim()} onClick={() => void save()}>Save channel</CommandButton><CommandButton disabled={busy} onClick={() => close(false)}>Cancel</CommandButton></DialogActions>
  </section>;
}
