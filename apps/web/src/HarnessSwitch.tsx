import React, { useState } from 'react';
import { ActionIcon, type ActionIconName } from './ActionIcon.tsx';
import { harnessLabel, nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';
import type { ThreadInfo } from '../../../packages/protocol/src/threads.ts';
import { sessionIdentity } from './session-link.ts';
import { conversationKey, type ConversationRef } from './threads.ts';

export interface HarnessSwitch { id: string; logical: string; source: string; destination: string | null; phase: string; switched: number; reason: string; pending: number }
interface Row extends ConversationRef { id: string; question?: unknown; thread?: ThreadInfo }
const unchanged = (id: string) => id;
export function switchView<T extends Row>(sessions: T[], switches: HarnessSwitch[]) {
  if (!switches.length) return { sessions, resolve: unchanged, logicalFor: unchanged, handoffFor: (_id: string) => undefined, aliases: new Map<string, ConversationRef>() };
  const hidden = new Set<string>(), roots = new Map<string,string>(), current = new Map<string,HarnessSwitch>();
  const byId = new Map(sessions.map(row => [row.id, row]));
  for (const s of switches) {
    if (s.phase === 'stopped' && !s.switched) continue;
    current.set(s.logical,s); roots.set(s.logical,s.logical); roots.set(s.source,s.logical);
    if (s.destination) { roots.set(s.destination,s.logical); hidden.add(s.destination); }
    hidden.add(s.source);
  }
  const shown = (s: HarnessSwitch) => {
    // An approval belongs to its runtime, including while a pointer invocation is pending.
    if (s.phase === 'held' || byId.get(s.source)?.question) return s.source;
    return s.destination && (s.switched || byId.get(s.destination)?.question) ? s.destination : s.source;
  };
  const shownByRoot = new Map([...current].map(([logical, s]) => [logical, shown(s)]));
  for (const id of shownByRoot.values()) hidden.delete(id);
  const logicalFor = (id: string) => roots.get(id) ?? id;
  const resolve = (id: string) => shownByRoot.get(logicalFor(id)) ?? id;
  const aliases = new Map<string, ConversationRef>();
  for (const [id, logical] of roots) {
    const from = byId.get(id) ?? sessionIdentity(id), to = byId.get(shownByRoot.get(logical)!);
    if (from && to && conversationKey(from) !== conversationKey(to)) aliases.set(conversationKey(from), { machine: to.machine, localId: to.localId });
  }
  const visible: T[] = [];
  for (const row of sessions) {
    if (hidden.has(row.id)) continue;
    const s = current.get(logicalFor(row.id)), successor = s?.destination ? byId.get(s.destination)?.thread : undefined;
    // Registration transfers the thread before the switch displays its successor. Keep the visible source in its family.
    const info = s?.source === row.id && row.thread?.archived && successor && !successor.archived ? successor : row.thread;
    const parent = info?.parent && aliases.get(conversationKey(info.parent));
    visible.push(parent && info ? { ...row, thread: { ...info, parent } } : info !== row.thread ? { ...row, thread: info } : row);
  }
  return { sessions: visible, handoffFor: (id: string) => current.get(logicalFor(id)), resolve, logicalFor, aliases };
}
const STEPS = [
  { phase: 'waiting', label: 'Starting' }, { phase: 'archive', label: 'Handing over history' },
  { phase: 'draining', label: 'Delivering queued prompts' }, { phase: 'retiring', label: 'Retiring the old session' },
];
const STEP_OF: Record<string, number> = { waiting: 0, held: 0, archive: 1, draining: 2, retiring: 3, ending: 3, complete: 4 };
const harnessOf = (session: string | null) => session ? harnessLabel(nativeIdentity(session.slice(session.lastIndexOf('/') + 1))?.harness) : '';
type Input = { id: string; text: string; status: string };
const inputStatus = (status: string): { label: string; icon: ActionIconName; warn?: boolean } =>
  status === 'invoked' ? { label: 'Delivered', icon: 'check' } : status === 'queued' ? { label: 'Queued', icon: 'task-pending' }
  : status === 'accepted' ? { label: 'Sending', icon: 'send' } : { label: status.replaceAll('_', ' '), icon: 'warning', warn: true };

/** Progress of a harness switch with the prompts queued for the new session; refreshes while the switch runs. */
export function SwitchProgress({ handoff: s, request }: { handoff: HarnessSwitch; request: (path: string, body: unknown) => Promise<any> }) {
  const [items, setItems] = useState<Input[]>(), [error, setError] = useState(''), [confirmStop, setConfirmStop] = useState(false);
  const load = React.useCallback(async (stop = false) => {
    try { setItems((await request(stop ? 'switch-stop' : 'switch-inputs', { id: s.id })).inputs); setError(''); }
    catch { setError('Could not confirm the switch status. Check again.'); }
  }, [request, s.id]);
  React.useEffect(() => { void load(); }, [load, s.phase, s.pending]);
  const step = STEP_OF[s.phase] ?? 0, held = s.phase === 'held', stopped = s.phase === 'stopped';
  const detail = s.phase === 'draining' && !s.pending ? 'Checking that the old session is done.' : s.reason || (held ? 'Waiting for the old session to finish its current work.' : '');
  const destination = harnessOf(s.destination) || 'the new harness';
  return <section className="switch-progress" aria-label="Harness switch" data-phase={s.phase}>
    <header><ActionIcon name="harness" /><strong>{stopped ? 'Switch stopped' : `Switching from ${harnessOf(s.source)} to ${destination}`}</strong>
      {!stopped && (confirmStop
        ? <span className="switch-confirm" role="group" aria-label="Confirm"><small>Stop? Commands already sent can't be taken back.</small><button type="button" onClick={() => { setConfirmStop(false); void load(true); }}>Stop switch</button><button type="button" onClick={() => setConfirmStop(false)}>Cancel</button></span>
        : <button type="button" className="switch-stop" onClick={() => setConfirmStop(true)}>Stop</button>)}
    </header>
    {!stopped && <ol className="switch-steps">{STEPS.map((entry, index) => <li key={entry.phase} data-state={index < step ? 'done' : index === step ? 'active' : 'todo'}><ActionIcon name={index < step ? 'check' : index === step ? 'task-active' : 'task-pending'} /><span>{entry.label}</span></li>)}</ol>}
    {(detail || stopped) && <p className="switch-detail" role="status">{stopped ? s.reason || 'Check the inputs below before reusing any text.' : detail}</p>}
    {items && items.length > 0 && <ol className="switch-inputs" aria-label="Prompts for the new session">{items.map(item => { const view = inputStatus(item.status); return <li key={item.id} data-tone={view.warn ? 'warn' : undefined}>
      <span className="queue-meta"><ActionIcon name={view.icon} /><span>Prompt · {view.label}</span></span>
      {item.text ? <p className="queue-text">{item.text}</p> : null}
    </li>; })}</ol>}
    {!stopped && <small className="switch-note">New messages wait for {destination} and go out as prompts, in order.</small>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
