import { CommandButton, CommandDialog, CommandInput, IconButton, Select, useAnchored } from './CommandControls.tsx';
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { sessionName } from '../../../packages/protocol/src/index.ts';
import { LAUNCH_DEFAULTS_KEY, parseLaunchDefaults, validLaunchDirectory, type LaunchDefaults } from './launch-defaults.ts';
import { sessionTemplates, type SessionTemplate, type SessionTemplateMutation } from '../../../packages/protocol/src/session-templates.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { labelStyle } from './session-labels.ts';
import { DEFAULT_WORKSPACE, type Workspace } from '../../../packages/protocol/src/workspaces.ts';

import { harnessLabel, nativeHarness, type NativeHarness } from '../../../packages/protocol/src/native-harness.ts';

interface LaunchInput { harness?: NativeHarness; id: string; cwd: string; machine?: string; name?: string; labelId?: string; workspaceId?: string; }
interface Target { harnesses?: NativeHarness[]; id: string; label: string; named?: boolean; }
interface DirectoryCheck { status: 'exists' | 'missing' | 'not_directory' | 'denied' | 'unavailable' | 'uncertain'; path?: string; ancestor?: string; missing?: string[]; }
type LaunchApi = (path: 'launch' | 'launch-paths' | 'launch-directory' | 'session-templates', body?: LaunchInput | { cwd: string; machine?: string; create: boolean } | SessionTemplateMutation) => Promise<{ status?: string; tmuxSession?: string; paths?: unknown; path?: string; ancestor?: string; missing?: string[]; templates?: unknown }>;
export function LaunchSession({ enabled, localEnabled = true, localTarget, targets = [], labels = [], spaces = [], defaultWorkspace = DEFAULT_WORKSPACE, templatesSupported = false, onRequest, opened, requestApi }: { enabled: boolean; templatesSupported?: boolean; localEnabled?: boolean; localTarget?: { id?: string; label: string; harnesses?: NativeHarness[] }; targets?: Target[]; labels?: { id: string; name: string; color?: string }[]; spaces?: Workspace[]; defaultWorkspace?: string; onRequest: (id?: string) => void; opened?: string; requestApi: LaunchApi }) {
  const [initial] = useState(() => { try { return parseLaunchDefaults(window.localStorage.getItem(LAUNCH_DEFAULTS_KEY)); } catch { return undefined; } });
  const defaults = useRef<LaunchDefaults | undefined>(initial);
  const [host, setHost] = useState(initial?.machine ?? '');
  const [cwd, setCwd] = useState(initial?.cwd ?? '~');
  const [harness, setHarness] = useState<NativeHarness>();
  const [name, setName] = useState('');
  const [labelId, setLabelId] = useState('');
  const [spaceChoice, setSpaceChoice] = useState<string>();
  const workspaceId = spaceChoice ?? defaultWorkspace;
  const boundWorkspace = workspaceId !== DEFAULT_WORKSPACE ? workspaceId : undefined;
  const [templates, setTemplates] = useState<SessionTemplate[]>([]); const [selectedTemplate, setSelectedTemplate] = useState<SessionTemplate>(); const [templateBusy, setTemplateBusy] = useState(false); const [templatesLoading, setTemplatesLoading] = useState(false); const [templatesLoaded, setTemplatesLoaded] = useState(false); const [templateNotice, setTemplateNotice] = useState(''); const templateVersion = useRef(0); const templatePending = useRef(false); const templateAlive = useRef(true);
  useEffect(() => { templateAlive.current = true; return () => { templateAlive.current = false; templateVersion.current++; }; }, []);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const [launched, setLaunched] = useState(false);
  const request = useRef<LaunchInput | undefined>(undefined);
  const pathEdited = useRef(false);
  const finished = useRef(false);
  const [paths, setPaths] = useState<string[]>([]);
  const [directory, setDirectory] = useState<{ key: string; result: DirectoryCheck }>(); const [checking, setChecking] = useState(false); const directorySequence = useRef(0); const submitting = useRef(false);
  const [open, setOpen] = useState(false);
  const formId = useId();
  const destination = localEnabled && host === localTarget?.id ? '' : host;
  const target = targets.find(target => target.id === destination);
  const available = destination ? !!target : localEnabled;
  const named = destination ? target?.named === true : localEnabled;
  const validName = !name.trim() || sessionName.safeParse(name).success;
  const directoryKey = JSON.stringify([destination, cwd]); const currentDirectory = directory?.key === directoryKey ? directory.result : undefined;
  const validWorkspace = !boundWorkspace || spaces.some(space => space.id === boundWorkspace) && !!(destination || localTarget?.id);
  const choices = (destination ? target : localTarget)?.harnesses ?? [];
  const valid = (!harness || choices.includes(harness)) && validWorkspace && validLaunchDirectory(cwd) && validName && available && (!name.trim() || named) && (!labelId || labels.some(label => label.id === labelId)) && !checking && !['missing', 'not_directory', 'denied', 'uncertain'].includes(currentDirectory?.status ?? '');
  const pinnedMachine = destination || (localEnabled ? localTarget?.id : undefined);
  const canSaveTemplate = !harness && templatesSupported && !!pinnedMachine && validLaunchDirectory(cwd) && !!name.trim() && validName && (!labelId || labels.some(label => label.id === labelId)) && !sending && !templateBusy;
  const loadTemplates = useCallback(async () => {
    if (!templatesSupported || templatePending.current) return;
    const version = ++templateVersion.current; setTemplatesLoading(true);
    try { const result = await requestApi('session-templates'); const rows = sessionTemplates.parse(result.templates); if (version === templateVersion.current && templateAlive.current) { setTemplates(rows); setTemplatesLoaded(true); setTemplateNotice(''); } }
    catch { if (version === templateVersion.current && templateAlive.current) { setTemplatesLoaded(false); setTemplateNotice('Templates could not be loaded. Try reloading templates.'); } }
    finally { if (version === templateVersion.current && templateAlive.current) setTemplatesLoading(false); }
  }, [templatesSupported, requestApi]);
  useEffect(() => { if (templatesSupported) void loadTemplates(); }, [templatesSupported, loadTemplates]);
  async function mutateTemplate(remove = false, fresh = false) {
    if (templatePending.current || sending || remove && !selectedTemplate || !remove && !canSaveTemplate) return;
    templatePending.current = true; templateVersion.current++; setTemplatesLoading(false); setTemplateBusy(true); setTemplateNotice('');
    const base = fresh ? undefined : selectedTemplate;
    const mutation: SessionTemplateMutation = remove ? { action: 'delete', id: selectedTemplate!.id, revision: selectedTemplate!.revision } : { action: 'save', id: base?.id ?? crypto.randomUUID(), revision: base?.revision ?? 0, machine: pinnedMachine!, cwd, name: name.trim(), labelId: labelId || null };
    try { const result = await requestApi('session-templates', mutation); const rows = sessionTemplates.parse(result.templates); if (!templateAlive.current) return; setTemplates(rows); setTemplatesLoaded(true); setSelectedTemplate(remove ? undefined : rows.find(row => row.id === mutation.id)); setTemplateNotice(remove ? 'Template removed. Sessions are unchanged.' : 'Template saved on this coordinator.'); }
    catch (error) { if (templateAlive.current) setTemplateNotice(error instanceof Error ? error.message : 'Template change was not confirmed. Reload templates before retrying.'); }
    finally { templatePending.current = false; if (templateAlive.current) setTemplateBusy(false); }
  }
  async function checkDirectory(create = false): Promise<DirectoryCheck> {
    if (!validLaunchDirectory(cwd) || !available) return { status: 'denied' };
    const sequence = ++directorySequence.current; const key = directoryKey; setChecking(true);
    try {
      const raw = await requestApi('launch-directory', { cwd, ...(destination ? { machine: destination } : {}), create });
      const statuses = ['exists', 'missing', 'not_directory', 'denied', 'unavailable', 'uncertain']; const status = statuses.includes(raw.status ?? '') ? raw.status as DirectoryCheck['status'] : 'unavailable';
      const result: DirectoryCheck = { status, ...(typeof raw.path === 'string' ? { path: raw.path } : {}), ...(typeof raw.ancestor === 'string' ? { ancestor: raw.ancestor } : {}), ...(Array.isArray(raw.missing) && raw.missing.every(item => typeof item === 'string') ? { missing: raw.missing } : {}) };
      if (directorySequence.current === sequence) setDirectory({ key, result }); return result;
    } catch { const result: DirectoryCheck = { status: create ? 'uncertain' : 'unavailable' }; if (directorySequence.current === sequence) setDirectory({ key, result }); return result; }
    finally { if (directorySequence.current === sequence) setChecking(false); }
  }
  function invalidateDirectory() { directorySequence.current++; setChecking(false); setDirectory(undefined); }
  const loadPaths = useCallback(async () => {
    if (destination || !localEnabled) { setPaths([]); return; }
    try { const result = await requestApi('launch-paths'); if (Array.isArray(result.paths)) setPaths(result.paths.filter((value: unknown): value is string => typeof value === 'string' && value.startsWith('/')).slice(0, 10)); } catch { /* launching does not depend on history */ }
  }, [destination, localEnabled, requestApi]);
  function complete(input: LaunchInput) {
    const machine = input.machine ?? localTarget?.id ?? '';
    defaults.current = { machine, cwd: input.cwd, label: input.machine ? targets.find(target => target.id === machine)?.label : localTarget?.label ?? window.location.hostname };
    try { window.localStorage.setItem(LAUNCH_DEFAULTS_KEY, JSON.stringify(defaults.current)); } catch { /* convenience defaults must not block a launch */ }
    finished.current = true; setLaunched(true); setOpen(false);
  }
  useEffect(() => { if (enabled) void loadPaths(); }, [enabled, loadPaths]);
  useEffect(() => { if (opened && request.current?.id === opened) complete(request.current); }, [opened]);
  if (!enabled) return null;
  function show() {
    if (finished.current) { finished.current = false; request.current = undefined; pathEdited.current = false; setLaunched(false); setName(''); setHarness(undefined); setLabelId(''); setSpaceChoice(undefined); setSelectedTemplate(undefined); setNotice(''); }
    void loadPaths(); void loadTemplates(); setOpen(true);
  }
  function choosePath(path: string) { onRequest(); invalidateDirectory(); pathEdited.current = true; setCwd(path); setLaunched(false); }
  const hostLabel = (machine: string) => machine === localTarget?.id ? localTarget.label : targets.find(target => target.id === machine)?.label ?? 'Unavailable host';
  const templateActions = templatesSupported && <div className="launch-template-actions">
    <CommandButton size="sm" disabled={!canSaveTemplate} title={harness ? 'Session templates currently launch Pi only' : !name.trim() ? 'Enter a session name to save a template' : 'Save machine, directory, label and default name on this coordinator'} onMouseDown={event => event.preventDefault()} onClick={() => void mutateTemplate()}>{selectedTemplate ? 'Update template' : 'Save template'}</CommandButton>
    {selectedTemplate && <><CommandButton size="sm" disabled={!canSaveTemplate} onMouseDown={event => event.preventDefault()} onClick={() => void mutateTemplate(false, true)}>Save as new</CommandButton><IconButton icon="delete" size="sm" label="Delete session template" title="Delete this template; sessions are kept" disabled={sending || templateBusy} onClick={() => { if (window.confirm(`Delete template "${selectedTemplate.name}"? Existing sessions are kept.`)) void mutateTemplate(true); }} /></>}
  </div>;
  return <>
    <IconButton icon="new" label="New session" aria-haspopup="dialog" aria-expanded={open} onClick={show} />
    {open && <CommandDialog title="New session" onClose={() => setOpen(false)} footer={<>{templateActions}<CommandButton onClick={() => setOpen(false)}>Cancel</CommandButton><CommandButton type="submit" form={formId} variant="primary" disabled={sending || templateBusy || launched || !valid}>{sending ? 'Starting…' : 'Start in tmux'}</CommandButton></>}>
    <form id={formId} className="launch-session" onSubmit={async event => {
    event.preventDefault();
    if (submitting.current || sending || templateBusy || launched || !valid) return;
    submitting.current = true; setSending(true);
    try {
      if (!currentDirectory) { const checked = await checkDirectory(); if (!['exists', 'unavailable'].includes(checked.status)) return; }
      const title = name.trim();
      if (!request.current || request.current.harness !== harness || request.current.cwd !== cwd || (request.current.machine ?? '') !== destination || (request.current.name ?? '') !== title || (request.current.labelId ?? '') !== labelId || request.current.workspaceId !== boundWorkspace) request.current = { id: crypto.randomUUID(), cwd, ...(harness ? { harness } : {}), ...(destination ? { machine: destination } : {}), ...(title ? { name: title } : {}), ...(labelId ? { labelId } : {}), ...(boundWorkspace ? { workspaceId: boundWorkspace } : {}) };
      const submitted = request.current; onRequest(submitted.id);
      const result = await requestApi('launch', submitted);
      if (result.status === 'launched' || result.status === 'accepted') { complete(submitted); void loadPaths(); }
      else if (result.status === 'rejected_directory') { request.current = undefined; setDirectory({ key: directoryKey, result: { status: 'denied' } }); setNotice('The working directory is missing or inaccessible. Check it before trying again.'); }
      else if (result.status === 'rejected_launcher') { request.current = undefined; setNotice(`Could not launch ${harnessLabel(harness)} on the selected host. Check tmux and the launcher configuration.`); }
      else setNotice(`Launch ${result.status}. Check tmux on the selected host before starting another session.`);
    } catch { setNotice('Launch not confirmed. Check tmux on the selected host. Submitting these settings again checks the same request.'); }
    finally { submitting.current = false; setSending(false); }
  }}><p className="dialog-copy">Starts a new {harness ? `${harnessLabel(harness)} bridge` : 'Pi terminal'} in tmux on the chosen machine.</p>
    {!localEnabled && !targets.length && <p className="dialog-copy">Connect a Pi client with launching enabled to start sessions.</p>}
    {templatesSupported && <div className="launch-field wide"><span id="launch-template-label" className="command-form-label">Session template</span><Select id="launch-template" aria-labelledby="launch-template-label" value={selectedTemplate?.id ?? ''} disabled={sending || templateBusy} onChange={event => {
      const template = templates.find(row => row.id === event.target.value); setSelectedTemplate(template); if (!template) return;
      onRequest(); invalidateDirectory(); pathEdited.current = true; setHost(template.machine); setHarness(undefined); setCwd(template.cwd); setName(template.name); setLabelId(template.labelId ?? ''); setLaunched(false); setNotice(''); setTemplateNotice('');
    }} options={[
      { value: '', label: templatesLoading ? 'Loading templates…' : templates.length ? 'Choose a saved template…' : templatesLoaded ? 'No saved templates' : 'Templates unavailable' },
      ...(selectedTemplate && !templates.some(row => row.id === selectedTemplate.id) ? [{ value: selectedTemplate.id, label: 'Template removed elsewhere', disabled: true }] : []),
      ...templates.map(template => ({ value: template.id, label: template.name, text: template.name, hint: `${hostLabel(template.machine)} · ${template.cwd}` })),
    ]} />{templateNotice && <small role="status">{templateNotice} <CommandButton size="sm" variant="ghost" disabled={templateBusy} onClick={() => void loadTemplates()}>Reload templates</CommandButton></small>}{templatesSupported && !pinnedMachine && <small>Choose an enrolled machine to save a pinned template.</small>}</div>}
    <div className="launch-field"><span id="launch-machine-label" className="command-form-label">Start on</span><Select id="launch-machine" aria-labelledby="launch-machine-label" value={destination} disabled={sending} onChange={event => {
      const machine = event.target.value || localTarget?.id || '';
      onRequest(); invalidateDirectory(); setHost(event.target.value); setHarness(undefined); if (!pathEdited.current) setCwd(defaults.current?.machine === machine ? defaults.current.cwd : '~'); setLaunched(false); setNotice('');
    }} options={[
      { value: '', label: localEnabled ? localTarget?.label ?? window.location.hostname : 'Choose a connected machine…' },
      ...(destination && !target ? [{ value: destination, label: `${defaults.current?.machine === destination ? defaults.current.label ?? 'Last used host' : 'Selected host'} (unavailable)`, disabled: true }] : []),
      ...targets.filter((target, index) => (!localEnabled || target.id !== localTarget?.id) && targets.findIndex(other => other.id === target.id) === index).map(target => ({ value: target.id, label: target.label })),
    ]} />{destination && !available && <small>Reconnect this host or choose another destination.</small>}</div>
    {(choices.length > 0 || harness) && <div className="launch-field"><span id="launch-harness-label" className="command-form-label">Harness</span><Select id="launch-harness" aria-labelledby="launch-harness-label" disabled={sending} value={harness ?? ''} onChange={event => { onRequest(); setHarness(nativeHarness.safeParse(event.target.value).data); setLaunched(false); setNotice(''); }}
      options={[{ value: '', label: 'Pi' }, ...(harness && !choices.includes(harness) ? [{ value: harness, label: 'Unavailable', disabled: true }] : []), ...choices.map(kind => ({ value: kind, label: harnessLabel(kind) }))]} /></div>}
    <div className="launch-field wide"><label htmlFor="launch-cwd" className="command-form-label">Working directory</label><PathField id="launch-cwd" value={cwd} paths={paths} disabled={sending} onChange={value => { onRequest(); invalidateDirectory(); pathEdited.current = true; setCwd(value); setLaunched(false); }} onChoose={choosePath} onBlur={() => { if (validLaunchDirectory(cwd) && available) void checkDirectory(); }} />
    {checking ? <small role="status">Checking the selected host…</small>
      : currentDirectory?.status === 'exists' ? <small role="status">Directory exists on the selected host.</small>
      : currentDirectory?.status === 'missing' ? <div role="status" className="launch-directory-issue"><small>Missing path segments under {currentDirectory.ancestor}: {(currentDirectory.missing ?? []).join(' / ')}</small><CommandButton size="sm" disabled={checking || sending} onMouseDown={event => event.preventDefault()} onClick={() => { if (window.confirm(`Create ${currentDirectory.path ?? cwd} and its missing parent directories on the selected host?`)) void checkDirectory(true); }}>Create missing directories</CommandButton></div>
      : currentDirectory?.status === 'not_directory' ? <small role="status">A path component is not a directory: {currentDirectory.ancestor}</small>
      : currentDirectory?.status === 'denied' ? <small role="status">The directory could not be accessed. Check the path and permissions.</small>
      : currentDirectory?.status === 'unavailable' ? <small role="status">Directory checking is unavailable on this host. Launch can still be attempted.</small>
      : currentDirectory?.status === 'uncertain' ? <div role="status" className="launch-directory-issue"><small>Directory creation could not be confirmed.</small><CommandButton size="sm" disabled={checking} onClick={() => void checkDirectory()}>Check again</CommandButton></div>
      : <small>~ is the selected host's home.</small>}</div>
    <div className="launch-field"><label htmlFor="launch-name" className="command-form-label">Session name (optional)</label><CommandInput id="launch-name" value={name} maxLength={120} disabled={sending} aria-invalid={!validName || undefined} onChange={event => { onRequest(); setName(event.target.value); setLaunched(false); }} />
    {!!name.trim() && !named && <small>This host needs an updated launch agent to accept a name.</small>}</div>
    <div className="launch-field"><span id="launch-label-label" className="command-form-label">Label (optional)</span><Select id="launch-label" aria-labelledby="launch-label-label" value={labelId} disabled={sending} onChange={event => { onRequest(); setLabelId(event.target.value); setLaunched(false); }}
      options={[{ value: '', label: 'No label' }, ...(labelId && !labels.some(label => label.id === labelId) ? [{ value: labelId, label: 'Label no longer available', disabled: true }] : []), ...labels.map(label => ({ value: label.id, text: label.name, label: <><span className="label-swatch" style={label.color ? labelStyle(label.color) : undefined} aria-hidden="true" />{label.name}</> }))]} /></div>
    {spaces.length > 1 && <div className="launch-field"><span id="launch-workspace-label" className="command-form-label">Workspace</span><Select id="launch-workspace" aria-labelledby="launch-workspace-label" value={workspaceId} disabled={sending} onChange={event => { onRequest(); setSpaceChoice(event.target.value); setLaunched(false); }} options={spaces.map(space => ({ value: space.id, label: space.name }))} />{!validWorkspace && <small>Choose an enrolled machine to launch in this workspace.</small>}</div>}
    <p role="status" className="launch-notice">{notice}</p>
  </form></CommandDialog>}
  </>;
}

/** Working directory field with a listbox of recent paths; typing filters the list. */
function PathField({ id, value, paths, disabled, onChange, onChoose, onBlur }: { id: string; value: string; paths: string[]; disabled: boolean; onChange: (value: string) => void; onChoose: (path: string) => void; onBlur: () => void }) {
  const [open, setOpen] = useState(false); const [query, setQuery] = useState<string | null>(null); const [active, setActive] = useState(-1);
  const anchor = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const items = query ? paths.filter(path => path.toLowerCase().includes(query.toLowerCase())) : paths;
  const expanded = open && items.length > 0;
  useAnchored(expanded, anchor, list);
  useEffect(() => { if (expanded && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' }); }, [expanded, active, listId]);
  function choose(path: string) { setOpen(false); setQuery(null); onChoose(path); input.current?.focus(); }
  return <div className="launch-path" ref={anchor}>
    <CommandInput ref={input} id={id} value={value} maxLength={4096} placeholder="~" disabled={disabled} required data-initial-focus autoComplete="off"
      role={paths.length ? 'combobox' : undefined} aria-autocomplete={paths.length ? 'list' : undefined} aria-expanded={paths.length ? expanded : undefined} aria-controls={expanded ? listId : undefined} aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
      onChange={event => { onChange(event.target.value); setQuery(event.target.value); setActive(-1); setOpen(true); }}
      onBlur={() => { setOpen(false); onBlur(); }}
      onKeyDown={event => {
        if (!paths.length) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (!expanded) { setQuery(null); setOpen(true); setActive(0); return; } setActive(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length); }
        else if (event.key === 'Enter' && expanded && active >= 0) { event.preventDefault(); choose(items[active]); }
        else if (event.key === 'Escape' && expanded) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
      }} />
    {paths.length > 0 && <IconButton icon="chevron-down" label="Recent paths" variant="outline" tabIndex={-1} disabled={disabled} aria-expanded={expanded} aria-controls={expanded ? listId : undefined} onMouseDown={event => event.preventDefault()} onClick={() => { setQuery(null); setActive(-1); setOpen(value => !value); input.current?.focus(); }} />}
    {expanded && <div ref={list} id={listId} role="listbox" aria-label="Recent paths" className="command-popover command-listbox launch-path-list">
      {items.map((path, index) => <div role="option" key={path} id={`${listId}-${index}`} aria-selected={path === value} data-active={index === active || undefined}
        onPointerDown={event => event.preventDefault()} onPointerMove={() => setActive(index)} onClick={() => choose(path)}><span className="command-option-label">{path}</span></div>)}
    </div>}
  </div>;
}
