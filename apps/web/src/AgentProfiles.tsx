import React, { useEffect, useState } from 'react';
import { compileProfile, effectiveProfile, profileLibrary, workerRole, type ProfileLibrary, type WorkerRole } from '../../../packages/protocol/src/agent-profiles.ts';
import { threadHarness, threadThinking } from '../../../packages/protocol/src/threads.ts';
import { nativeHarness } from '../../../packages/protocol/src/native-harness.ts';
import { CommandButton } from './CommandControls.tsx';

type State = { revision: number; library: ProfileLibrary; assignments: Record<string, string | null>; worker?: WorkerRole; connected: boolean; model?: string };
export function AgentProfiles({ session, title, api }: { session?: string; title?: string; api(path: string, body?: unknown): Promise<State> }) {
  const [data, set] = useState<State>();
  const [scope, setScope] = useState(session ? 'session' : 'global');
  const [choice, choose] = useState<string | null>();
  const [editing, edit] = useState(0), [block, setBlock] = useState(0);
  const [message, notify] = useState(''), [busy, saving] = useState(false);
  useEffect(() => {
    let mounted = true;
    api('agent-profiles' + (session ? `?session=${encodeURIComponent(session)}` : '')).then(result => { if (mounted) set(result); }, () => { if (mounted) notify('Could not load profiles. Administrator access is required.'); });
    return () => { mounted = false; };
  }, [session, api]);
  if (!data) return <p>{message || 'Loading profiles…'}</p>;
  const { library, worker, model } = data;
  const assignments = choice === undefined ? data.assignments : { ...data.assignments, [scope]: choice };
  const { profiles, sets, routes } = library;
  const p = profiles[editing], instruction = sets[block];
  const update = (mutate: (copy: ProfileLibrary) => void) => {
    const copy = structuredClone(library); mutate(copy); set({ ...data, library: copy }); notify('');
  };
  const checked = profileLibrary.safeParse(library);
  const selected = worker ? routes[worker].profile : Object.values(assignments).reverse().find(v => v !== null);
  const preview = checked.success && selected && profiles.some(item => item.name === selected) ? effectiveProfile(compileProfile(checked.data, selected, worker), model) : undefined;
  const option = (name: string) => <option key={name} value={name}>{name}</option>;
  const add = (kind: 'profiles' | 'sets') => {
    const name = window.prompt(kind === 'profiles' ? 'Name for the profile copy' : 'New instruction set name')?.trim();
    if (!name || library[kind].some(item => item.name === name)) return;
    if (kind === 'profiles') { edit(profiles.length); update(lib => lib.profiles.push({ ...p, name })); }
    else { setBlock(sets.length); update(lib => lib.sets.push({ name, instructions: '' })); }
  };
  return <section className="dialog-stack agent-profiles"><h3>Agent profiles</h3>
    <p>{title || 'Instance defaults'}{model && ` · ${model}`}</p>
    <fieldset disabled={busy}>
      <label>Apply to<select value={scope} onChange={e => { setScope(e.target.value); choose(undefined); notify(''); }}>{Object.keys(assignments).map(option)}</select></label>
      <label>Active profile<select value={assignments[scope] ?? '-'} onChange={e => {
        choose(e.target.value === '-' ? null : e.target.value); notify('');
      }}><option value="-">Inherit</option><option value="">Off</option>{profiles.map(item => option(item.name))}</select></label>
      <small>Session overrides project, workspace and global. Save before changing scope. Worker assignments always use their role.</small>
      {session && !data.connected && <small>This agent must reconnect with profile support before it can receive instructions.</small>}
      <details><summary>Effective instructions{worker ? ` · ${worker}` : ''}</summary><pre>{preview?.text || 'No profile active.'}</pre></details>
      <h4>Shared profile library</h4>
      <small>Edits affect all sessions using these profiles next turn. Do not include secrets.</small>
      <label>Edit profile<select value={editing} onChange={e => edit(Number(e.target.value))}>{profiles.map((item, i) => <option key={item.name} value={i}>{item.name}</option>)}</select></label>
      <CommandButton onClick={() => add('profiles')}>Duplicate profile</CommandButton>
      <label>Delegation<select value={p.mode} onChange={e => update(lib => { lib.profiles[editing].mode = e.target.value as typeof p.mode; })}>{['solo', 'ask', 'adaptive', 'orchestrator'].map(option)}</select></label>
      {p.mode !== 'solo' && <label>Parallel workers<input type="number" min={1} max={16} value={p.parallel} onChange={e => update(lib => { lib.profiles[editing].parallel = Number(e.target.value); })} /></label>}
      <label>Profile instructions<textarea rows={4} value={p.instructions} onChange={e => update(lib => { lib.profiles[editing].instructions = e.target.value; })} /></label>
      {sets.map(s => <label key={s.name} className="profile-toggle"><input type="checkbox" checked={p.sets.includes(s.name)} onChange={e => update(lib => { lib.profiles[editing].sets = e.target.checked ? [...p.sets, s.name] : p.sets.filter(n => n !== s.name); })} />{s.name}</label>)}
      <details><summary>Instruction sets</summary><label>Edit instruction set<select value={block} onChange={e => setBlock(Number(e.target.value))}>{sets.map((s, i) => <option key={s.name} value={i}>{s.name}</option>)}</select></label>
        {instruction && <textarea aria-label="Shared instructions" rows={4} value={instruction.instructions} onChange={e => update(lib => { lib.sets[block].instructions = e.target.value; })} />}
        <CommandButton onClick={() => add('sets')}>New instruction set</CommandButton></details>
      <details><summary>Model roles</summary>
        {workerRole.options.map(role => <section key={role}><h4>{role}</h4>
          <label>Solo profile<select value={routes[role].profile} onChange={e => update(lib => { lib.routes[role].profile = e.target.value; })}>{profiles.filter(item => item.mode === 'solo').map(item => option(item.name))}</select></label>
          <label>Harness<select value={routes[role].harness} onChange={e => update(lib => { lib.routes[role].harness = threadHarness.parse(e.target.value); })}>{['pi', ...nativeHarness.options].map(option)}</select></label>
          <label>Provider/model<input value={routes[role].model} onChange={e => update(lib => { lib.routes[role].model = e.target.value; })} /></label>
          <label>Thinking<select value={routes[role].thinking ?? ''} onChange={e => update(lib => { lib.routes[role].thinking = e.target.value ? threadThinking.parse(e.target.value) : undefined; })}><option value="">Default</option>{threadThinking.options.map(option)}</select></label>
        </section>)}
        <label>Use the implementation profile instead of lead instructions on these models (one per line)<textarea rows={3} value={library.compactModels.join('\n')} onChange={e => update(lib => { lib.compactModels = e.target.value ? e.target.value.split('\n') : []; })} /></label>
      </details>
    </fieldset>
    {!checked.success && <small role="alert">{checked.error.issues[0]?.message}</small>}
    <CommandButton disabled={busy || !checked.success} onClick={async () => {
      saving(true);
      try { set(await api('agent-profiles', { session, scope, selected: assignments[scope], library, revision: data.revision })); choose(undefined); notify('Saved. Applies on the next turn.'); }
      catch { notify('Not saved. Check the settings or reopen to load newer changes.'); } finally { saving(false); }
    }}>Save profiles</CommandButton>{message && <small role="status">{message}</small>}
  </section>;
}
