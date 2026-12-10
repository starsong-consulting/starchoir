import { Callout, CommandButton, CommandInput, DialogCopy, EmptyState, Select } from './CommandControls.tsx';
import { CommandMenu } from './CommandMenu.tsx';
import { ActionIcon } from './ActionIcon.tsx';
import { FooterSection } from './FooterSection.tsx';
import React from 'react';
import type { Project, ProjectMutation, ProjectState } from '../../../packages/protocol/src/projects.ts';
import { projectOrder, projectPath } from './project-view.ts';

export function ProjectSelect({ projects, value, disabled, onChange }: { projects: Project[]; value?: string; disabled?: boolean; onChange: (value: string | null) => void }) {
  return <Select aria-label="Project" value={value ?? ''} disabled={disabled} onChange={event => onChange(event.target.value || null)}>
    <option value="">No project</option>
    {projectOrder(projects).map(({ project }) => <option key={project.id} value={project.id}>{projectPath(project, projects).join(' / ')}</option>)}
  </Select>;
}

export function ProjectsPanel({ state, mutate, bretto, onNotice }: {
  state: ProjectState;
  mutate: (mutation: ProjectMutation) => Promise<void>;
  bretto: (body: { action: 'connect'; boardUrl: string; token?: string } | { action: 'sync' } | { action: 'disconnect' }) => Promise<{ ok: boolean; error?: string }>;
  onNotice: (message: string) => void;
}) {
  const [name, setName] = React.useState('');
  const [parent, setParent] = React.useState('');
  const [editing, setEditing] = React.useState<string | null>(null);
  const [editName, setEditName] = React.useState('');
  const [boardUrl, setBoardUrl] = React.useState(state.bretto.boardUrl ?? '');
  const [token, setToken] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const ordered = projectOrder(state.projects);
  const counts = new Map<string, number>();
  for (const assignment of state.assignments) counts.set(assignment.projectId, (counts.get(assignment.projectId) ?? 0) + 1);
  async function run(work: () => Promise<void>) { if (busy) return; setBusy(true); setError(''); try { await work(); } catch (reason) { setError((reason as Error).message || 'Project update failed.'); } finally { setBusy(false); } }
  async function connect(event: React.FormEvent) { event.preventDefault(); await run(async () => { const result = await bretto({ action: 'connect', boardUrl, ...(token ? { token } : {}) }); if (!result.ok) throw new Error(result.error || 'Bretto connection failed.'); setToken(''); onNotice('Bretto board connected.'); }); }
  async function sync() { await run(async () => { const result = await bretto({ action: 'sync' }); if (!result.ok) throw new Error(result.error || 'Bretto sync failed.'); onNotice('Bretto projects synced.'); }); }
  async function copyPrompt() { try { await navigator.clipboard.writeText('Use the project_inventory tool to inspect connected Pi sessions, then propose a project hierarchy and session assignments. Projects may contain nested subprojects and many session-sized tasks. Call project_apply with the resulting JSON plan after reviewing it; do not overwrite manual assignments.'); onNotice('Project proposal prompt copied.'); } catch { setError('Could not copy the proposal prompt.'); } }
  const remove = (project: Project) => { if (window.confirm(`Delete project “${project.name}”? Its sessions become unassigned; subprojects move to its parent.`)) void run(async () => { await mutate({ action: 'delete', id: project.id }); if (parent === project.id) setParent(''); }); };
  return <FooterSection className="projects-panel">
    <summary>Projects <span className="projects-summary-count">{state.projects.length}</span></summary>
    <DialogCopy>Group sessions into projects and subprojects; labels stay separate. To assign a session, open it and choose a project under Details. In the sidebar's Projects view, drag a project handle to reorder or nest it; on touch, hold its title.</DialogCopy>
    {ordered.length ? <ul className="project-list" aria-label="Project list">{ordered.map(({ project, depth }) => <li key={project.id} style={{ '--project-depth': Math.min(depth, 4) } as React.CSSProperties}>
      {editing === project.id ? <form className="project-rename" onSubmit={event => { event.preventDefault(); const next = editName.trim(); if (!next) return; void run(async () => { if (next !== project.name) await mutate({ action: 'update', id: project.id, name: next }); setEditing(null); }); }}>
        <CommandInput aria-label="Project name" autoFocus maxLength={120} value={editName} onChange={event => setEditName(event.target.value)} /><CommandButton type="submit" size="sm" variant="primary" disabled={busy || !editName.trim()}>Save</CommandButton><CommandButton size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(null)}>Cancel</CommandButton>
      </form> : <div className="project-row"><ActionIcon name="projects" /><strong title={[projectPath(project, state.projects).join(' / '), project.description].filter(Boolean).join(' · ')}>{project.name}</strong>
        <small>{counts.get(project.id) ?? 0} {(counts.get(project.id) ?? 0) === 1 ? 'session' : 'sessions'}</small>
        <CommandMenu placement="icon" size="sm" align="end" label={`Project actions: ${project.name}`} disabled={busy} triggerContent={<ActionIcon name="more" />} groups={[{ label: project.name, entries: [
          { label: 'Rename', icon: 'rename', run: () => { setEditing(project.id); setEditName(project.name); } },
          { label: 'Delete', icon: 'delete', tone: 'danger', run: () => remove(project) },
        ] }]} />
      </div>}
    </li>)}</ul> : <EmptyState icon="projects" title="No projects yet">Create one below, or ask a Pi session to propose a structure.</EmptyState>}
    <form className="project-create" onSubmit={event => { event.preventDefault(); if (!name.trim()) return; void run(async () => { await mutate({ action: 'create', name: name.trim(), parentId: parent || null }); setName(''); }); }}>
      <label>New project<CommandInput value={name} maxLength={120} onChange={event => setName(event.target.value)} placeholder="Project name" /></label>
      <div className="command-form-field"><span className="command-form-label" aria-hidden="true">Parent</span><Select aria-label="Parent" value={parent} onChange={event => setParent(event.target.value)}><option value="">None (top level)</option>{ordered.map(({ project }) => <option key={project.id} value={project.id}>{projectPath(project, state.projects).join(' / ')}</option>)}</Select></div>
      <CommandButton type="submit" variant="primary" disabled={busy || !name.trim()}>Create</CommandButton>
    </form>
    <div className="project-proposal"><DialogCopy>Need a starting structure? Ask a connected Pi session to propose one.</DialogCopy><CommandButton size="sm" onClick={() => void copyPrompt()}>Copy proposal prompt</CommandButton></div>
    <FooterSection className="bretto-settings"><summary>Bretto sync <span className="projects-summary-count">{state.bretto.configured ? 'Connected' : 'Not connected'}</span></summary>
      <DialogCopy>Optionally sync projects with a Bretto board. Projects work without it. The token stays on the coordinator and never reaches Pi agents or project cards.</DialogCopy>
      {state.bretto.configured && <div className="project-actions"><small>Board: {state.bretto.boardUrl}{state.bretto.lastSync ? ` · last sync ${new Date(state.bretto.lastSync).toLocaleString()}` : ''}</small><CommandButton size="sm" disabled={busy} onClick={() => void sync()}>Sync now</CommandButton><CommandButton size="sm" variant="danger" disabled={busy} onClick={() => void run(async () => { const result = await bretto({ action: 'disconnect' }); if (!result.ok) throw new Error(result.error || 'Bretto disconnect failed.'); })}>Disconnect</CommandButton></div>}
      <form className="bretto-form" onSubmit={connect}><label>Bretto board URL<CommandInput type="url" value={boardUrl} onChange={event => setBoardUrl(event.target.value)} placeholder="https://bretto.org/workspace/boards/board" /></label><label>Personal API token<CommandInput type="password" autoComplete="new-password" value={token} onChange={event => setToken(event.target.value)} placeholder={state.bretto.configured ? 'Leave blank to keep the current token' : 'Bretto token with write access'} /></label><CommandButton type="submit" variant="primary" disabled={busy || !boardUrl || !state.bretto.configured && !token}>{state.bretto.configured ? 'Reconnect' : 'Connect'}</CommandButton></form>
    </FooterSection>
    {(error || state.bretto.lastError) && <Callout tone="danger">{error || state.bretto.lastError}</Callout>}
  </FooterSection>;
}
