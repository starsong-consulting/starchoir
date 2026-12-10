import React from 'react';
import { ActionIcon } from './ActionIcon.tsx';
import { Callout, Chip, CommandButton, CommandCheck, CommandInput, CommandTextarea, DialogActions, DialogCopy, EmptyState, Field, IconButton, Segmented, Select, toast } from './CommandControls.tsx';
import { CommandMenu } from './CommandMenu.tsx';
import { authorName, formatTime, getWorkflow, listWorkflows, mutateWorkflow, scopeName, workflowVersions, type ScopeNames } from './workflows.ts';
import { sessionTarget, workflowContent, workflowParameter, type Workflow, type WorkflowParameter, type WorkflowScope, type WorkflowSummary, type WorkflowVersion } from '../../../packages/protocol/src/workflows.ts';

type View = { kind: 'list' } | { kind: 'edit'; workflow?: Workflow } | { kind: 'versions'; workflow: WorkflowSummary };
export interface CurrentSession { id: string; machine: string; localId: string }
const message = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback;

/** The workflow library: browse, edit, disable, delete and roll back saved workflows. */
export function WorkflowLibrary({ names, current }: { names: ScopeNames; current?: CurrentSession }) {
  const [view, setView] = React.useState<View>({ kind: 'list' });
  const [filter, setFilter] = React.useState<'all' | 'session'>('all');
  const [items, setItems] = React.useState<WorkflowSummary[]>(); const [query, setQuery] = React.useState('');
  const [busy, setBusy] = React.useState(false); const [error, setError] = React.useState('');
  const alive = React.useRef(true);
  const scoped = filter === 'session' && current ? current.id : undefined;
  const load = React.useCallback(async () => {
    setBusy(true); setError('');
    try { const result = await listWorkflows(scoped); if (alive.current) setItems(result); }
    catch (reason) { if (alive.current) setError(message(reason, 'Workflows could not be loaded.')); }
    finally { if (alive.current) setBusy(false); }
  }, [scoped]);
  React.useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, [load]);

  async function change(run: () => Promise<unknown>, done?: string) {
    setBusy(true); setError('');
    try { await run(); if (done) toast(done, { tone: 'success' }); await load(); }
    catch (reason) { if (alive.current) { setError(message(reason, 'The change could not be saved.')); setBusy(false); } }
  }
  async function edit(item: WorkflowSummary) {
    setBusy(true); setError('');
    try { const workflow = await getWorkflow(item.id); if (alive.current) setView({ kind: 'edit', workflow }); }
    catch (reason) { if (alive.current) setError(message(reason, 'The workflow could not be loaded.')); }
    finally { if (alive.current) setBusy(false); }
  }

  if (view.kind === 'edit') return <WorkflowEditor names={names} current={current} workflow={view.workflow} close={saved => { setView({ kind: 'list' }); if (saved) void load(); }} />;
  if (view.kind === 'versions') return <WorkflowVersions names={names} workflow={view.workflow} close={changed => { setView({ kind: 'list' }); if (changed) void load(); }} />;
  const needle = query.trim().toLowerCase();
  const shown = (items ?? []).filter(item => !needle || item.name.includes(needle) || item.description.toLowerCase().includes(needle));
  return <section className="dialog-stack workflow-library"><h3>Workflows</h3>
    <DialogCopy>Saved procedures you and your agents can reuse. Run one from the workflow button next to the message input. Agents can read and save workflows in scopes their session belongs to. Every change keeps a version you can restore.</DialogCopy>
    <div className="workflow-toolbar">
      <CommandInput type="search" aria-label="Filter workflows" placeholder="Filter by name or description" value={query} onChange={event => setQuery(event.target.value)} />
      {current && <Segmented label="Workflows shown" size="sm" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'session', label: 'This session' }]} />}
      <CommandButton variant="primary" disabled={busy} onClick={() => setView({ kind: 'edit' })}><ActionIcon name="new" />New workflow</CommandButton>
    </div>
    {error && <Callout tone="danger" action={<CommandButton size="sm" disabled={busy} onClick={() => void load()}>Reload</CommandButton>}>{error}</Callout>}
    {!items ? <p className="projects-empty">{busy ? 'Loading workflows…' : 'Workflows are unavailable.'}</p>
      : !shown.length ? <EmptyState icon="workflow" title={items.length ? 'No matching workflows' : 'No workflows yet'}>{items.length ? 'Try another filter.' : 'Create one here, or ask an agent to save a procedure it just followed.'}</EmptyState>
      : <ul className="workflow-list" aria-label="Workflows">{shown.map(item => <li key={item.id} data-muted={!item.enabled || item.shadowed || undefined}>
        <div className="workflow-row">
          <ActionIcon name="workflow" />
          <div className="workflow-row-text">
            <span className="workflow-row-title"><strong>{item.name}</strong><Chip>{scopeName(names, item.scope, item.target)}</Chip>{!item.enabled && <Chip tone="warn">Disabled</Chip>}{item.shadowed && <Chip title="A narrower workflow with the same name takes precedence for this session">Overridden</Chip>}</span>
            <small>{item.description}</small>
            <small className="workflow-meta">v{item.revision} · changed {formatTime(item.updated)} by {authorName(names, item.updatedBy)}{item.parameters.length ? ` · ${item.parameters.length} parameter${item.parameters.length === 1 ? '' : 's'}` : ''}</small>
          </div>
          <CommandMenu placement="icon" size="sm" align="end" label={`Workflow actions: ${item.name}`} disabled={busy} triggerContent={<ActionIcon name="more" />} groups={[{ label: item.name, entries: [
            { label: 'Edit', icon: 'rename', run: () => void edit(item) },
            { label: item.enabled ? 'Disable' : 'Enable', icon: item.enabled ? 'stop' : 'check', run: () => void change(() => mutateWorkflow({ action: 'set_enabled', id: item.id, revision: item.revision, enabled: !item.enabled }), item.enabled ? `Disabled ${item.name}.` : `Enabled ${item.name}.`) },
            { label: 'Versions', icon: 'restore', run: () => setView({ kind: 'versions', workflow: item }) },
            { label: 'Delete', icon: 'delete', tone: 'danger', run: () => { if (window.confirm(`Delete workflow ${item.name} and all its versions? Disable it instead to keep the history.`)) void change(() => mutateWorkflow({ action: 'delete', id: item.id, revision: item.revision }), `Deleted ${item.name}.`); } },
          ] }]} />
        </div>
      </li>)}</ul>}
  </section>;
}

interface ParameterDraft { key: number; name: string; type: WorkflowParameter['type']; description: string; required: boolean; default: string; values: string }
const toDraft = (parameter: WorkflowParameter, key: number): ParameterDraft => ({ key, name: parameter.name, type: parameter.type, description: parameter.description ?? '', required: !!parameter.required, default: parameter.default ?? '', values: parameter.values?.join(', ') ?? '' });
function fromDraft(draft: ParameterDraft): WorkflowParameter {
  const values = draft.values.split(',').map(value => value.trim()).filter(Boolean);
  return { name: draft.name.trim(), type: draft.type, ...(draft.description.trim() ? { description: draft.description.trim() } : {}), ...(draft.required ? { required: true } : {}), ...(draft.default.trim() ? { default: draft.default.trim() } : {}), ...(draft.type === 'enum' ? { values } : {}) };
}
const scopeValue = (scope: WorkflowScope, target: string) => JSON.stringify([scope, target]);

function scopeOptions(names: ScopeNames, current: CurrentSession | undefined, workflow: Workflow | undefined) {
  const options = [{ value: scopeValue('global', ''), label: 'Global: every session', group: 'Shared' }];
  const workspaces = names.workspaces.length ? names.workspaces : [{ id: 'default', name: 'Default' }];
  for (const item of workspaces) options.push({ value: scopeValue('workspace', item.id), label: `Workspace: ${item.name}`, group: 'Workspace' });
  for (const item of names.projects) options.push({ value: scopeValue('project', item.id), label: `Project: ${item.name}`, group: 'Project' });
  for (const item of names.labels) options.push({ value: scopeValue('label', item.id), label: `Label: ${item.name}`, group: 'Label' });
  const sessions = new Set<string>();
  if (current) sessions.add(sessionTarget(current.machine, current.localId));
  if (workflow?.scope === 'session') sessions.add(workflow.target);
  for (const target of sessions) options.push({ value: scopeValue('session', target), label: scopeName(names, 'session', target), group: 'Session' });
  if (workflow && !options.some(option => option.value === scopeValue(workflow.scope, workflow.target))) options.push({ value: scopeValue(workflow.scope, workflow.target), label: scopeName(names, workflow.scope, workflow.target), group: 'Current' });
  return options;
}

function WorkflowEditor({ names, current, workflow, close }: { names: ScopeNames; current?: CurrentSession; workflow?: Workflow; close: (saved: boolean) => void }) {
  const [name, setName] = React.useState(workflow?.name ?? ''); const [description, setDescription] = React.useState(workflow?.description ?? '');
  const [body, setBody] = React.useState(workflow?.body ?? ''); const [enabled, setEnabled] = React.useState(workflow?.enabled ?? true);
  const [scope, setScope] = React.useState(workflow ? scopeValue(workflow.scope, workflow.target) : scopeValue('global', ''));
  const nextKey = React.useRef(0);
  const [parameters, setParameters] = React.useState<ParameterDraft[]>(() => (workflow?.parameters ?? []).map(item => toDraft(item, nextKey.current++)));
  const [busy, setBusy] = React.useState(false); const [error, setError] = React.useState('');
  const options = React.useMemo(() => scopeOptions(names, current, workflow), [names, current, workflow]);
  const update = (key: number, patch: Partial<ParameterDraft>) => setParameters(list => list.map(item => item.key === key ? { ...item, ...patch } : item));
  const unused = parameters.filter(item => item.name.trim() && !body.includes(`{{${item.name.trim()}}}`)).map(item => item.name.trim());

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const [kind, target] = JSON.parse(scope) as [WorkflowScope, string];
    const params = parameters.map(fromDraft);
    for (const item of params) { const checked = workflowParameter.safeParse(item); if (!checked.success) { setError(`Parameter ${item.name || '(unnamed)'}: ${checked.error.issues[0]?.message}`); return; } }
    const content = workflowContent.safeParse({ name: name.trim(), description: description.trim(), body, parameters: params });
    if (!content.success) { const issue = content.error.issues[0]; setError(`${issue?.path[0] ?? 'Workflow'}: ${issue?.message}`); return; }
    setBusy(true); setError('');
    try { await mutateWorkflow({ action: 'save', ...content.data, ...(workflow ? { id: workflow.id } : {}), revision: workflow?.revision ?? 0, scope: kind, target, enabled }); toast(`Saved ${content.data.name}.`, { tone: 'success' }); close(true); }
    catch (reason) { setError(message(reason, 'The workflow could not be saved.')); setBusy(false); }
  }

  return <form className="dialog-stack workflow-editor" onSubmit={save}>
    <div className="workflow-editor-head"><IconButton icon="back" label="Back to workflows" size="sm" onClick={() => close(false)} /><h3>{workflow ? `Edit ${workflow.name} · v${workflow.revision}` : 'New workflow'}</h3></div>
    <div className="workflow-fields">
      <Field label="Name" hint="Lowercase letters, digits and dashes."><CommandInput required maxLength={64} pattern="[a-z0-9][a-z0-9\-]*" value={name} onChange={event => setName(event.target.value)} data-initial-focus /></Field>
      <Field label="Scope" hint="A narrower scope with the same name takes precedence."><Select value={scope} options={options} onChange={event => setScope(event.target.value)} aria-label="Scope" /></Field>
    </div>
    <Field label="Description" hint="One line. Agents read this to decide when the workflow applies."><CommandInput required maxLength={500} value={description} onChange={event => setDescription(event.target.value)} /></Field>
    <fieldset className="workflow-parameters"><legend>Parameters</legend>
      {parameters.length ? parameters.map(item => <div key={item.key} className="workflow-parameter">
        <CommandInput aria-label="Parameter name" placeholder="name" maxLength={40} value={item.name} onChange={event => update(item.key, { name: event.target.value })} />
        <Select size="sm" aria-label="Parameter type" value={item.type} options={[{ value: 'string', label: 'Text' }, { value: 'enum', label: 'Choice' }, { value: 'boolean', label: 'Yes/no' }, { value: 'path', label: 'Path' }]} onChange={event => update(item.key, { type: event.target.value as ParameterDraft['type'] })} />
        <CommandInput aria-label="Default value" placeholder="default" value={item.default} onChange={event => update(item.key, { default: event.target.value })} />
        <label className="workflow-check"><CommandCheck checked={item.required} onChange={event => update(item.key, { required: event.target.checked })} />Required</label>
        <IconButton icon="delete" label={`Remove parameter ${item.name}`} size="sm" onClick={() => setParameters(list => list.filter(row => row.key !== item.key))} />
        {item.type === 'enum' && <CommandInput aria-label="Choices" placeholder="Choices, separated by commas" value={item.values} onChange={event => update(item.key, { values: event.target.value })} />}
        <CommandInput aria-label="Parameter description" placeholder="What to fill in (optional)" maxLength={300} value={item.description} onChange={event => update(item.key, { description: event.target.value })} />
      </div>) : <small className="workflow-hint">No parameters. Add one for each detail that changes between runs.</small>}
      <div><CommandButton size="sm" disabled={parameters.length >= 12} onClick={() => setParameters(list => [...list, { key: nextKey.current++, name: '', type: 'string', description: '', required: false, default: '', values: '' }])}><ActionIcon name="new" />Add parameter</CommandButton></div>
    </fieldset>
    <Field label="Instructions" hint={unused.length ? `Not used in the instructions: ${unused.map(item => `{{${item}}}`).join(', ')}` : 'Markdown. Write {{name}} where a parameter goes.'}>
      <CommandTextarea required rows={14} maxLength={16000} spellCheck value={body} onChange={event => setBody(event.target.value)} />
    </Field>
    <label className="workflow-check"><CommandCheck checked={enabled} onChange={event => setEnabled(event.target.checked)} />Enabled: offered in the composer and to agents</label>
    {error && <Callout tone="danger">{error}</Callout>}
    <DialogActions><CommandButton variant="ghost" disabled={busy} onClick={() => close(false)}>Cancel</CommandButton><CommandButton type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Save workflow'}</CommandButton></DialogActions>
  </form>;
}

function WorkflowVersions({ names, workflow, close }: { names: ScopeNames; workflow: WorkflowSummary; close: (changed: boolean) => void }) {
  const [versions, setVersions] = React.useState<WorkflowVersion[]>(); const [error, setError] = React.useState(''); const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { let live = true; workflowVersions(workflow.id).then(list => { if (live) setVersions(list); }, reason => { if (live) setError(message(reason, 'Versions could not be loaded.')); }); return () => { live = false; }; }, [workflow.id]);
  async function restore(version: WorkflowVersion) {
    setBusy(true); setError('');
    try { await mutateWorkflow({ action: 'restore', id: workflow.id, revision: workflow.revision, version: version.version }); toast(`Restored ${workflow.name} to v${version.version}.`, { tone: 'success' }); close(true); }
    catch (reason) { setError(message(reason, 'The version could not be restored.')); setBusy(false); }
  }
  return <section className="dialog-stack workflow-versions">
    <div className="workflow-editor-head"><IconButton icon="back" label="Back to workflows" size="sm" onClick={() => close(false)} /><h3>Versions of {workflow.name}</h3></div>
    <DialogCopy>Restoring copies an older version into a new one, so nothing is lost.</DialogCopy>
    {error && <Callout tone="danger">{error}</Callout>}
    {!versions ? !error && <p className="projects-empty">Loading versions…</p> : <ul className="workflow-list" aria-label="Versions">{versions.map(version => <li key={version.version}>
      <details className="workflow-version">
        <summary><ActionIcon name="chevron-right" /><strong>v{version.version}</strong><Chip>{scopeName(names, version.scope, version.target)}</Chip>{!version.enabled && <Chip tone="warn">Disabled</Chip>}{version.version === workflow.revision && <Chip tone="accent">Current</Chip>}
          <small>{formatTime(version.created)} by {authorName(names, version.author)}</small></summary>
        <div className="workflow-version-body">
          <p><strong>{version.name}</strong>: {version.description}</p>
          {version.parameters.length > 0 && <p>Parameters: {version.parameters.map(item => item.name).join(', ')}</p>}
          <pre>{version.body}</pre>
          {version.version !== workflow.revision && <div><CommandButton size="sm" disabled={busy} onClick={() => void restore(version)}><ActionIcon name="restore" />Restore v{version.version}</CommandButton></div>}
        </div>
      </details>
    </li>)}</ul>}
  </section>;
}
