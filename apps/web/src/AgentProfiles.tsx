import React, { useEffect, useState } from 'react';
import { compileProfile, compileRepoProfile, effectiveProfile, profileLibrary, workerRole, type ProfileLibrary, type RepoProfilesReport, type RepoSnapshot, type WorkerRole } from '../../../packages/protocol/src/agent-profiles.ts';
import { threadHarness, threadThinking } from '../../../packages/protocol/src/threads.ts';
import { harnessLabel, nativeHarness } from '../../../packages/protocol/src/native-harness.ts';
import { Callout, CommandButton, CommandCheck } from './CommandControls.tsx';

type State = { revision: number; library: ProfileLibrary; assignments: Record<string, string | null>; worker?: WorkerRole; connected: boolean; model?: string; repoProfiles?: RepoProfilesReport; snapshot?: RepoSnapshot; repositoryWorker?: boolean };
const scopeNames: Record<string, string> = { session: 'This session', project: 'This project', workspace: 'This workspace', global: 'All sessions' };
const modes = { solo: 'Solo', ask: 'Ask before delegating', adaptive: 'Adaptive', orchestrator: 'Orchestrator' };

function AddItem({ label, names, add }: { label: string; names: string[]; add(name: string): void }) {
  const [name, setName] = useState<string>();
  if (name === undefined) return <CommandButton onClick={() => setName('')}>{label}</CommandButton>;
  const taken = names.includes(name.trim());
  return <form className="profile-add" onSubmit={event => { event.preventDefault(); if (!name.trim() || taken) return; add(name.trim()); setName(undefined); }}>
    <label>{label}<input autoFocus maxLength={64} value={name} onChange={event => setName(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); setName(undefined); } }} /></label>
    <CommandButton type="submit" disabled={!name.trim() || taken}>Create</CommandButton><CommandButton variant="ghost" onClick={() => setName(undefined)}>Cancel</CommandButton>
    {taken && <small role="alert">That name is already in use.</small>}
  </form>;
}

export function AgentProfiles({ session, title, api }: { session?: string; title?: string; api(path: string, body?: unknown): Promise<State> }) {
  const [data, set] = useState<State>();
  const [draft, setDraft] = useState<ProfileLibrary>();
  const [scope, setScope] = useState(session ? 'session' : 'global');
  const [choice, choose] = useState<string | null>();
  const [editing, edit] = useState(0), [block, setBlock] = useState(0);
  const [message, notify] = useState(''), [busy, saving] = useState(false);
  useEffect(() => {
    let mounted = true;
    api('agent-profiles' + (session ? `?session=${encodeURIComponent(session)}` : '')).then(result => { if (mounted) set(result); }, () => { if (mounted) notify('Could not load profiles. Administrator access is required.'); });
    return () => { mounted = false; };
  }, [session, api]);
  if (!data) return <p role="status">{message || 'Loading profiles…'}</p>;
  const { worker, model } = data, library = draft ?? data.library;
  const assignments = choice === undefined ? data.assignments : { ...data.assignments, [scope]: choice };
  const { profiles, sets, routes } = library;
  const p = profiles[editing], instruction = sets[block];
  const update = (mutate: (copy: ProfileLibrary) => void) => {
    const copy = structuredClone(library); mutate(copy); setDraft(copy); notify('');
  };
  const checked = profileLibrary.safeParse(library);
  const source = Object.keys(assignments).reverse().find(key => assignments[key] !== null);
  const selected = worker ? routes[worker].profile : data.repositoryWorker && data.snapshot ? `repository:${data.snapshot.key}` : source && assignments[source];
  const profile = profiles.find(item => item.name === selected);
  const repo = data.repoProfiles?.status === 'ok' ? data.repoProfiles.profiles : [];
  const chosenRepo = repo.find(item => `repository:${item.key}` === selected);
  const snapshot = !data.repositoryWorker && chosenRepo && assignments[scope] !== data.assignments[scope] ? { ...chosenRepo, source: 'repository' as const } : data.snapshot;
  const preview = selected?.startsWith('repository:') && snapshot ? effectiveProfile(compileRepoProfile(snapshot), model) : checked.success && profile ? effectiveProfile(compileProfile(checked.data, profile.name, worker), model) : undefined;
  const effective = snapshot && selected?.startsWith('repository:') ? `${snapshot.label} (repository)` : preview?.solo && profile?.mode !== 'solo' ? routes.implementation.profile : selected;
  const assignmentChanged = assignments[scope] !== data.assignments[scope];
  const dirty = assignmentChanged || !!draft;
  const option = (name: string) => <option key={name} value={name}>{name}</option>;
  function reset() { choose(undefined); setDraft(undefined); edit(0); setBlock(0); notify(''); }
  return <section className="dialog-stack agent-profiles"><h3>Agent profiles</h3>
    <div className="profile-target"><strong>{title || 'Instance defaults'}</strong>{model && <span>{model}</span>}</div>
    <fieldset disabled={busy}>
      <div className="profile-grid">
        <label>Apply to<select value={scope} disabled={assignmentChanged} onChange={e => { setScope(e.target.value); choose(undefined); notify(''); }}>{Object.keys(assignments).reverse().map(key => <option key={key} value={key}>{scopeNames[key]}</option>)}</select></label>
        <label>Active profile<select value={assignments[scope] ?? '-'} onChange={e => { choose(e.target.value === '-' ? null : e.target.value); notify(''); }}>
          <option value="-">{scope === 'global' ? 'Default (off)' : 'Inherit'}</option><option value="">Off</option>{scope === 'session' && (repo.length > 0 || data.snapshot) && <optgroup label="Repository">{repo.map(item => <option key={item.key} value={`repository:${item.key}`}>{item.label} (repository)</option>)}{data.snapshot && !repo.some(item => item.key === data.snapshot!.key) && <option disabled value={`repository:${data.snapshot.key}`}>{data.snapshot.label} (saved snapshot)</option>}</optgroup>}<optgroup label="Shared library">{profiles.map(item => option(item.name))}</optgroup>
        </select></label>
      </div>
      <small>{assignmentChanged ? 'Save or discard this assignment before changing scope.' : 'Session settings override project, workspace and global settings, in that order.'}</small>
      <details className="profile-preview"><summary>Effective instructions <span>{effective || 'Off'}{worker ? ` · ${worker}` : data.repositoryWorker ? ' · repository worker' : source ? ` · ${source}` : ''}</span></summary>
        {effective !== selected && <p>This model uses the implementation profile instead of lead instructions.</p>}
        <pre>{!checked.success ? 'Correct the library settings to preview instructions.' : preview?.text || 'No profile active.'}</pre>
      </details>
      {data.repoProfiles?.status === 'invalid' && <Callout tone="warn">Invalid repository profiles: {data.repoProfiles.error}</Callout>}
      {scope === 'session' && repo.length > 0 && <div><h4>Repository profiles</h4>{repo.map(item => <p key={item.key}><strong>{item.label}</strong> ({item.key})<br />{item.description}</p>)}<small>Defined in .starchoir/profiles.json. Assignments use a saved snapshot.</small></div>}
      {session && !data.connected && <Callout tone="warn">Reload this agent with profile support to apply instructions.</Callout>}
    </fieldset>
    <fieldset disabled={busy} className="profile-library">
      <div><h4>Shared profile library</h4><small>Edits here affect every session using these settings. Keep secrets out of instructions.</small></div>
      <details><summary>Profiles <span>{profiles.length}</span></summary>
        <div className="profile-picker"><label>Edit profile<select value={editing} onChange={e => edit(Number(e.target.value))}>{profiles.map((item, i) => <option key={item.name} value={i}>{item.name}</option>)}</select></label>
          <AddItem label="Duplicate profile" names={profiles.map(item => item.name)} add={name => { edit(profiles.length); update(lib => lib.profiles.push({ ...p, name })); }} />
        </div>
        <div className="profile-grid"><label>Delegation<select value={p.mode} onChange={e => update(lib => { lib.profiles[editing].mode = e.target.value as typeof p.mode; })}>{Object.entries(modes).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          {p.mode !== 'solo' && <label>Parallel workers<input type="number" min={1} max={16} value={p.parallel} onChange={e => update(lib => { lib.profiles[editing].parallel = Number(e.target.value); })} /></label>}
        </div>
        <label>Profile instructions<textarea rows={5} value={p.instructions} onChange={e => update(lib => { lib.profiles[editing].instructions = e.target.value; })} /></label>
        <div className="profile-toggles">{sets.map(s => <label key={s.name}><CommandCheck checked={p.sets.includes(s.name)} onChange={e => update(lib => { lib.profiles[editing].sets = e.target.checked ? [...p.sets, s.name] : p.sets.filter(n => n !== s.name); })} />{s.name}</label>)}</div>
      </details>
      <details><summary>Instruction sets <span>{sets.length}</span></summary>
        <div className="profile-picker">{instruction && <label>Edit instruction set<select value={block} onChange={e => setBlock(Number(e.target.value))}>{sets.map((s, i) => <option key={s.name} value={i}>{s.name}</option>)}</select></label>}
          <AddItem label="New instruction set" names={sets.map(item => item.name)} add={name => { setBlock(sets.length); update(lib => lib.sets.push({ name, instructions: '' })); }} />
        </div>
        {instruction && <label>Shared instructions<textarea rows={5} value={instruction.instructions} onChange={e => update(lib => { lib.sets[block].instructions = e.target.value; })} /></label>}
      </details>
      <details><summary>Model roles <span>{workerRole.options.length}</span></summary>
        {workerRole.options.map(role => <div key={role} className="profile-role"><h4>{role}</h4><div className="profile-grid">
          <label>Solo profile<select value={routes[role].profile} onChange={e => update(lib => { lib.routes[role].profile = e.target.value; })}>{profiles.filter(item => item.mode === 'solo').map(item => option(item.name))}</select></label>
          <label>Harness<select value={routes[role].harness} onChange={e => update(lib => { lib.routes[role].harness = threadHarness.parse(e.target.value); })}>{(['pi', ...nativeHarness.options] as const).map(id => <option key={id} value={id}>{harnessLabel(id === 'pi' ? undefined : id)}</option>)}</select></label>
          <label>Provider/model<input value={routes[role].model} onChange={e => update(lib => { lib.routes[role].model = e.target.value; })} /></label>
          <label>Thinking<select value={routes[role].thinking ?? ''} onChange={e => update(lib => { lib.routes[role].thinking = e.target.value ? threadThinking.parse(e.target.value) : undefined; })}><option value="">Default</option>{threadThinking.options.map(option)}</select></label>
        </div></div>)}
        <label>Compact models<textarea rows={3} value={library.compactModels.join('\n')} onChange={e => update(lib => { lib.compactModels = e.target.value ? e.target.value.split('\n') : []; })} /></label>
        <small>These models use the implementation profile instead of lead instructions. Enter one provider/model per line.</small>
      </details>
    </fieldset>
    <div className="profile-save">
      {!checked.success ? <small role="alert">{checked.error.issues[0]?.path.join(' / ')}: {checked.error.issues[0]?.message}</small> : <small role="status">{message || (draft ? 'Unsaved shared library changes' : assignmentChanged ? `Unsaved assignment: ${scopeNames[scope]}` : '')}</small>}
      {dirty && <CommandButton variant="ghost" disabled={busy} onClick={reset}>Discard</CommandButton>}
      <CommandButton variant="primary" disabled={!dirty || busy || !checked.success} onClick={async () => {
        saving(true);
        try { set(await api('agent-profiles', { session, scope, selected: assignments[scope], library, revision: data.revision })); choose(undefined); setDraft(undefined); notify('Saved. Applies on the next turn.'); }
        catch { notify('Not saved. Check the settings or reopen to load newer changes.'); } finally { saving(false); }
      }}>{busy ? 'Saving…' : 'Save profiles'}</CommandButton>
    </div>
  </section>;
}
