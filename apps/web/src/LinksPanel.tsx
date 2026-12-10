import React from 'react';
import { ActionIcon } from './ActionIcon.tsx';
import { Callout, CommandButton, CommandInput, DialogActions, DialogCopy, EmptyState, Field, IconButton, Select } from './CommandControls.tsx';
import { LINK_ICONS, LinkIcon } from './LinkIcon.tsx';
import { linkAddress, useLinks } from './links.ts';
import { LINK_LIMIT, linkMutation, type Link, type LinkMutation } from '../../../packages/protocol/src/links.ts';

const message = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback;
const fieldProblems: Record<string, string> = {
  name: 'Enter a name of up to 60 characters.',
  url: 'Enter an http or https URL without credentials.',
  remoteUrl: 'Other URL: enter an http or https URL without credentials, or leave it empty.',
};

/** Settings section for pinned links: the ordered list and the editor. */
export function LinksPanel() {
  const { links, loaded, error: loadError, refresh, mutate } = useLinks();
  const [editing, setEditing] = React.useState<Link | 'new'>(); const [busy, setBusy] = React.useState(false); const [error, setError] = React.useState('');
  const alive = React.useRef(true);
  React.useEffect(() => { alive.current = true; void refresh(); return () => { alive.current = false; }; }, [refresh]);
  async function change(mutation: LinkMutation) {
    setBusy(true); setError('');
    try { await mutate(mutation); }
    catch (reason) { if (alive.current) setError(message(reason, 'The change could not be saved.')); void refresh(); }
    finally { if (alive.current) setBusy(false); }
  }
  function move(index: number, delta: number) {
    const ids = links.map(link => link.id); [ids[index], ids[index + delta]] = [ids[index + delta], ids[index]];
    void change({ action: 'reorder', ids });
  }

  if (editing) return <LinkEditor link={editing === 'new' ? undefined : editing} save={mutate} close={() => setEditing(undefined)} />;
  return <section className="dialog-stack links-panel"><h3>Links</h3>
    <DialogCopy>Pin the tools you use beside your sessions, such as a mail inbox or a dev server. They open in a new tab from the Links menu in the sidebar and from Jump.</DialogCopy>
    {(error || loadError) && <Callout tone="danger" action={<CommandButton size="sm" onClick={() => { setError(''); void refresh(); }}>Reload</CommandButton>}>{error || loadError}</Callout>}
    <div className="workflow-toolbar"><h4>Links</h4><CommandButton size="sm" disabled={busy || !loaded || links.length >= LINK_LIMIT} onClick={() => setEditing('new')}><ActionIcon name="new" />Add link</CommandButton></div>
    {!loaded ? !loadError && <p className="projects-empty">Loading links…</p>
      : !links.length ? <EmptyState icon="open" title="No links yet">Add one for a tool you open often.</EmptyState>
      : <ul className="workflow-list links-list" aria-label="Links">{links.map((link, index) => <li key={link.id}>
        <div className="workflow-row">
          <LinkIcon link={link} />
          <div className="workflow-row-text">
            <span className="workflow-row-title"><strong>{link.name}</strong></span>
            <small className="workflow-meta">{linkAddress(link.url)}{link.remoteUrl ? ` · from other machines ${linkAddress(link.remoteUrl)}` : ''}</small>
          </div>
          <div className="links-row-actions">
            <IconButton size="sm" icon="chevron-up" label={`Move ${link.name} up`} disabled={busy || index === 0} onClick={() => move(index, -1)} />
            <IconButton size="sm" icon="chevron-down" label={`Move ${link.name} down`} disabled={busy || index === links.length - 1} onClick={() => move(index, 1)} />
            <CommandButton size="sm" variant="ghost" aria-label={`Edit ${link.name}`} disabled={busy} onClick={() => setEditing(link)}>Edit</CommandButton>
            <CommandButton size="sm" variant="ghost" aria-label={`Remove ${link.name}`} disabled={busy} onClick={() => { if (window.confirm(`Remove the link ${link.name}?`)) void change({ action: 'delete', id: link.id }); }}>Remove</CommandButton>
          </div>
        </div>
      </li>)}</ul>}
  </section>;
}

function LinkEditor({ link, save, close }: { link?: Link; save(mutation: LinkMutation): Promise<void>; close(): void }) {
  const [id] = React.useState(() => link?.id ?? crypto.randomUUID());
  const [name, setName] = React.useState(link?.name ?? '');
  const [icon, setIcon] = React.useState(link && LINK_ICONS.some(item => item.value === link.icon) ? link.icon : '');
  const [url, setUrl] = React.useState(link?.url ?? ''); const [remoteUrl, setRemoteUrl] = React.useState(link?.remoteUrl ?? '');
  const [busy, setBusy] = React.useState(false); const [error, setError] = React.useState('');
  const alive = React.useRef(true); React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = linkMutation.safeParse({ action: 'save', id, revision: link?.revision ?? 0, name, icon, url, remoteUrl });
    if (!parsed.success) { const issue = parsed.error.issues[0]; setError(fieldProblems[String(issue.path[0])] ?? issue.message); return; }
    setBusy(true); setError('');
    try { await save(parsed.data); if (alive.current) close(); }
    catch (reason) { if (alive.current) { setError(message(reason, 'The link could not be saved.')); setBusy(false); } }
  }
  return <section className="dialog-stack links-panel"><h3>{link ? `Link ${link.name}` : 'New link'}</h3>
    <form className="channel-form links-form" aria-label={link ? `Link ${link.name}` : 'New link'} noValidate onSubmit={event => void submit(event)}>
      <div className="channel-form-row">
        <Field label="Name"><CommandInput autoFocus value={name} maxLength={60} onChange={event => setName(event.target.value)} placeholder="Agent Mail" /></Field>
        <div className="command-form-field"><span className="command-form-label" aria-hidden="true">Icon</span><Select aria-label="Icon" value={icon} onChange={event => setIcon(event.target.value)} options={[{ value: '', label: 'Letter tile' }, ...LINK_ICONS]} /></div>
      </div>
      <Field label="URL"><CommandInput type="url" inputMode="url" spellCheck={false} autoCapitalize="none" value={url} maxLength={2000} onChange={event => setUrl(event.target.value)} placeholder="http://127.0.0.1:8025/" /></Field>
      <Field label="URL from other machines" hint="Optional. Used when the dashboard is not opened from localhost."><CommandInput type="url" inputMode="url" spellCheck={false} autoCapitalize="none" value={remoteUrl} maxLength={2000} onChange={event => setRemoteUrl(event.target.value)} placeholder="https://mail.example.net/" /></Field>
      {error && <Callout tone="danger">{error}</Callout>}
      <DialogActions><CommandButton type="submit" variant="primary" disabled={busy}>Save link</CommandButton><CommandButton disabled={busy} onClick={close}>Cancel</CommandButton></DialogActions>
    </form>
  </section>;
}
