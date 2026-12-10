import React from 'react';
import { sessionTemplates, type SessionTemplate, type SessionTemplateMutation } from '../../../packages/protocol/src/session-templates.ts';
import type { SessionLabel } from '../../../packages/protocol/src/labels.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { Callout, CommandButton, CommandInput, DialogCopy, EmptyState } from './CommandControls.tsx';
import { CommandMenu } from './CommandMenu.tsx';
import { LabelSwatch } from './SessionLabels.tsx';

/** Saved New session templates: rename or delete them here; New session creates and applies them. */
export function TemplatesPanel({ request, machineLabel, labels }: {
  request: (mutation?: SessionTemplateMutation) => Promise<{ templates?: unknown }>; machineLabel: (id: string) => string; labels: SessionLabel[];
}) {
  const [templates, setTemplates] = React.useState<SessionTemplate[]>(); const [busy, setBusy] = React.useState(false); const [error, setError] = React.useState('');
  const [editing, setEditing] = React.useState<string>(); const [name, setName] = React.useState('');
  const alive = React.useRef(true);
  async function run(mutation?: SessionTemplateMutation) {
    setBusy(true); setError('');
    try { const result = await request(mutation); if (alive.current) { setTemplates(sessionTemplates.parse(result.templates)); setEditing(undefined); } }
    catch (reason) { if (alive.current) setError(reason instanceof Error ? reason.message : 'Templates could not be loaded.'); }
    finally { if (alive.current) setBusy(false); }
  }
  React.useEffect(() => { alive.current = true; void run(); return () => { alive.current = false; }; }, []);
  return <section className="dialog-stack templates-panel"><h3>Session templates <span className="projects-summary-count">{templates?.length ?? ''}</span></h3>
    <DialogCopy>Templates prefill New session with a machine, directory, label and name. Save new ones from the New session dialog.</DialogCopy>
    {!templates ? <p className="projects-empty">{busy ? 'Loading templates…' : 'Templates are unavailable.'}</p> : templates.length ? <ul className="project-list" aria-label="Templates">{templates.map(template => <li key={template.id}>
      {editing === template.id ? <form className="project-rename" onSubmit={event => { event.preventDefault(); if (name.trim()) void run({ ...template, action: 'save', name: name.trim() }); }}>
        <CommandInput aria-label="Template name" autoFocus maxLength={120} value={name} onChange={event => setName(event.target.value)} /><CommandButton type="submit" size="sm" variant="primary" disabled={busy || !name.trim()}>Save</CommandButton><CommandButton size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(undefined)}>Cancel</CommandButton>
      </form> : <div className="project-row"><ActionIcon name="templates" /><strong>{template.name}</strong><LabelSwatch label={labels.find(label => label.id === template.labelId)} />
        <small title={`${machineLabel(template.machine)} · ${template.cwd}`}>{machineLabel(template.machine)} · {template.cwd}</small>
        <CommandMenu placement="icon" size="sm" align="end" label={`Template actions: ${template.name}`} disabled={busy} triggerContent={<ActionIcon name="more" />} groups={[{ label: template.name, entries: [
          { label: 'Rename', icon: 'rename', run: () => { setEditing(template.id); setName(template.name); } },
          { label: 'Delete', icon: 'delete', tone: 'danger', run: () => { if (window.confirm(`Delete template “${template.name}”? Sessions started from it are not affected.`)) void run({ action: 'delete', id: template.id, revision: template.revision }); } },
        ] }]} />
      </div>}
    </li>)}</ul> : <EmptyState icon="templates" title="No templates yet">Save a session setup as a template to start new sessions from it.</EmptyState>}
    {error && <Callout tone="danger" action={<CommandButton size="sm" disabled={busy} onClick={() => void run()}>Reload</CommandButton>}>{error}</Callout>}
  </section>;
}
