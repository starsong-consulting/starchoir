import React, { useState } from 'react';
import { ActionIcon, type ActionIconName } from './ActionIcon.tsx';
import { harnessLabel, nativeIdentity, type NativeHarness } from '../../../packages/protocol/src/native-harness.ts';
import type { ThreadInfo } from '../../../packages/protocol/src/threads.ts';
import { sessionIdentity } from './session-link.ts';
import { conversationKey, type ConversationRef } from './threads.ts';
import type { PreviousConversation } from './SessionTimeline.tsx';

export interface HarnessSwitch { id: string; logical: string; source: string; destination: string | null; phase: string; switched: number; reason: string; pending: number; hold?: number; harness?: NativeHarness | 'pi'; model?: string | null }
interface Row extends ConversationRef { id: string; status?: string; question?: unknown; thread?: ThreadInfo; lastSeen?: number; handoffFrom?: string }

/** Resolve history against the full inventory: the sidebar intentionally hides the old runtimes. */
export function previousConversation(row: Row | undefined, inventory: Row[], switches: HarnessSwitch[], request: (path: string, body: unknown, signal: AbortSignal) => Promise<any>): PreviousConversation | undefined {
  if (!row?.handoffFrom) return;
  const byId = new Map(inventory.map(r => [r.id, r]));
  const sources = new Map<string, Row>();
  for (const link of switches) {
    const destination = link.destination && byId.get(link.destination), source = byId.get(link.source);
    if (link.switched && destination && source && destination.machine === row.machine) sources.set(destination.localId, source);
  }
  const chain: Row[] = [];
  const seen = new Set([row.localId]);
  let current = row;
  let seamless = false;
  while (current.handoffFrom && !seen.has(current.handoffFrom)) {
    const link = sources.get(current.localId);
    if (!link && chain.length) break;
    const source = link ?? inventory.find(r => r.machine === current.machine && r.localId === current.handoffFrom);
    if (!source) break;
    chain.push(source); seen.add(source.localId); current = source;
    if (!link) break;
    seamless = true;
  }
  if (!chain.length) return;
  return { seamless, label: harnessLabel(nativeIdentity(chain[0].localId)?.harness), async load(cursor, signal) {
    const index = cursor?.index ?? 0, before = cursor?.before;
    const page = await request('previous-conversation', { session: chain[index].id, ...(before ? { before } : {}) }, signal);
    return { rows: page.rows ?? [], cursor: page.cursor ? { index, before: page.cursor } : chain[index + 1] ? { index: index + 1 } : undefined };
  } };
}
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
    if (s.phase === 'held' && !s.switched || byId.get(s.source)?.question) return s.source;
    return s.destination && (s.switched || byId.get(s.destination)?.question) ? s.destination : s.source;
  };
  // Reconnects change the runtime, not the logical route. Hide older offline copies of a retired conversation too.
  const shownByRoot = new Map([...current].map(([logical, s]) => [logical, shown(s)]));
  const conversations = new Map<string, string>();
  for (const [id, root] of roots) {
    const row = byId.get(id);
    if (row) conversations.set(conversationKey(row), root);
  }
  for (const row of sessions) {
    if (roots.has(row.id)) continue;
    const root = conversations.get(conversationKey(row));
    if (!root) continue;
    const active = byId.get(shownByRoot.get(root)!);
    if (active && conversationKey(active) === conversationKey(row) && current.get(root)?.switched &&
        (row.status === 'online' && active.status !== 'online' || row.status === active.status && (row.lastSeen ?? 0) > (active.lastSeen ?? 0))) {
      hidden.add(active.id); shownByRoot.set(root, row.id); roots.set(row.id, root);
    } else if (row.status !== 'online') { hidden.add(row.id); roots.set(row.id, root); }
  }
  for (const id of shownByRoot.values()) hidden.delete(id);
  const logicalFor = (id: string) => roots.get(id) ?? id;
  const resolve = (id: string) => shownByRoot.get(logicalFor(id)) ?? id;
  const aliases = new Map<string, ConversationRef>();
  for (const [id, logical] of roots) {
    const from = byId.get(id) ?? sessionIdentity(id), to = byId.get(shownByRoot.get(logical)!);
    // A later runtime of the source conversation, resumed after the switch, is its own live conversation again.
    if (from && sessions.some(row => row.status === 'online' && !roots.has(row.id) && conversationKey(row) === conversationKey(from))) continue;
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
export const switchTarget = (s: HarnessSwitch) => s.harness ? harnessLabel(s.harness === 'pi' ? undefined : s.harness) : harnessOf(s.destination) || 'the new harness';
type Input = { id: string; text: string; status: string };
const inputStatus = (status: string): { label: string; icon: ActionIconName; warn?: boolean } =>
  status === 'invoked' ? { label: 'Delivered', icon: 'check' } : status === 'queued' ? { label: 'Queued', icon: 'task-pending' }
  : status === 'accepted' || status === 'carried' ? { label: 'Sending', icon: 'send' } : { label: status.replaceAll('_', ' '), icon: 'warning', warn: true };

/** Progress of a harness switch with the prompts queued for the new session; refreshes while the switch runs. */
export function SwitchProgress({ handoff: s, request }: { handoff: HarnessSwitch; request: (path: string, body: unknown) => Promise<any> }) {
  const [items, setItems] = useState<Input[]>(), [error, setError] = useState(''), [confirmStop, setConfirmStop] = useState(false);
  const [changing, setChanging] = useState(false);
  const load = React.useCallback(async (action = 'switch-inputs') => {
    const change = action !== 'switch-inputs';
    if (change) setChanging(true);
    try { setItems((await request(action, { id: s.id })).inputs); setError(''); }
    catch { setError('Could not confirm the switch status. Check again.'); }
    finally { if (change) { setChanging(false); window.dispatchEvent(new window.Event('online')); } }
  }, [request, s.id]);
  React.useEffect(() => { if (s.pending) void load(); else setItems([]); }, [load, s.phase, s.pending]);
  const step = STEP_OF[s.phase] ?? 0, held = s.phase === 'held', stopped = s.phase === 'stopped';
  const expiredModel = held && !s.switched && s.reason === 'Model: rejected_expired';
  const detail = expiredModel ? 'The model change expired. Retry it on the same session without starting another one.' : s.phase === 'draining' && !s.pending ? 'Checking that the old session is done.' : s.reason || (held ? 'Waiting for the old session to finish its current work.' : '');
  const destination = switchTarget(s);
  const ready = s.phase === 'complete' && !!s.hold;
  const waiting = ready || s.phase === 'waiting' && !!s.hold && !s.pending;
  return <section className="switch-progress" aria-label="Harness switch" data-phase={s.phase} data-waiting={waiting || undefined}>
    <header><ActionIcon name="harness" /><strong>{stopped ? 'Switch stopped' : ready ? `${destination} is ready` : `Switching from ${harnessOf(s.source)} to ${destination}`}{!stopped && s.model && <small>{s.model}</small>}</strong>
      {expiredModel && <button type="button" className="switch-finish" disabled={changing} onClick={() => void load('switch-retry-model')}>Retry model change</button>}
      {ready && <button className="switch-finish" disabled={changing} onClick={() => void load('switch-finish')} type="button">Send history now</button>}
      {!ready && !stopped && (confirmStop
        ? <span className="switch-confirm" role="group" aria-label="Confirm"><small>Stop? Commands already sent can't be taken back.</small><button type="button" onClick={() => { setConfirmStop(false); void load('switch-stop'); }}>Stop switch</button><button type="button" onClick={() => setConfirmStop(false)}>Cancel</button></span>
        : <button type="button" className="switch-stop" onClick={() => setConfirmStop(true)}>Stop</button>)}
    </header>
    {!stopped && !waiting && <ol className="switch-steps">{STEPS.map((entry, index) => <li key={entry.phase} data-state={index < step ? 'done' : index === step ? 'active' : 'todo'}><ActionIcon name={index < step ? 'check' : index === step ? 'task-active' : 'task-pending'} /><span>{entry.label}</span></li>)}</ol>}
    {ready && <p className="switch-detail" role="status">Switched from {harnessOf(s.source)}. Your first message will include the conversation history.</p>}
    {!ready && (detail || stopped) && <p className="switch-detail" role="status">{stopped ? s.reason || 'Check the inputs below before reusing any text.' : detail}</p>}
    {items && items.length > 0 && <ol className="switch-inputs" aria-label="Prompts for the new session">{items.map(item => { const view = inputStatus(item.status); return <li key={item.id} data-tone={view.warn ? 'warn' : undefined}>
      <span className="queue-meta"><ActionIcon name={view.icon} /><span>Prompt · {view.label}</span></span>
      {item.text ? <p className="queue-text">{item.text}</p> : null}
    </li>; })}</ol>}
    {!stopped && !waiting && !held && <small className="switch-note">New messages wait for {destination} and go out as prompts, in order.</small>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
