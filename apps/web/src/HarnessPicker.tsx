import { CommandMenu } from './CommandMenu.tsx';
import { ActionIcon } from './ActionIcon.tsx';
import React, { useEffect, useRef, useState } from 'react';
import { CommandButton, CommandDialog, CommandTextarea, DialogCopy, DialogActions } from './CommandControls.tsx';
import { harnessLabel, supportsHarnessHandoff, nativeIdentity, type NativeHarness } from '../../../packages/protocol/src/native-harness.ts';
import { serverNow } from './server-clock.ts';
import { validLaunchDirectory } from './launch-defaults.ts';

type Harness = 'pi' | NativeHarness;
const label = (kind: Harness) => harnessLabel(kind === 'pi' ? undefined : kind);
interface Session { id: string; localId: string; machine: string; summary: { cwd: string; launchId?: string }; handoffFrom?: string; controllable: boolean; status: string; }
interface PickerProps { seamless?: boolean; source: Session; target?: { harnesses?: NativeHarness[] }; disabled: boolean; choose: (kind: Harness, opener: HTMLButtonElement) => void; }
export function HarnessPicker({ source, target, disabled, choose, seamless }: PickerProps) {
  const current = nativeIdentity(source.localId)?.harness ?? 'pi';
  const choices: Harness[] = target && validLaunchDirectory(source.summary.cwd) ? ['pi', ...(target.harnesses ?? [])] : [];
  const alternatives = choices.filter(kind => supportsHarnessHandoff(current, kind));
  const name = `Switch harness (current: ${label(current)})`;
  const hint = alternatives.length ? seamless ? 'End the exact source when safely idle' : 'Open a linked conversation; source stays running' : 'No alternative harness on this machine';
  return <CommandMenu placement="icon" label={name} title={`${name}. ${hint}`} triggerContent={<ActionIcon name="harness" />}
    disabled={disabled || !alternatives.length} align="end" groups={[{ label: 'Switch to', entries: [
      { label: `${label(current)} (current)`, disabled: true, run: () => {} },
      ...alternatives.map(kind => ({ label: label(kind), run: (trigger: HTMLButtonElement) => choose(kind, trigger) })),
    ] }]} />;
}

export interface HandoffIntent {
  source: Pick<Session, 'id' | 'machine' | 'localId'>; cwd: string; kind: Harness; destination?: string;
}
interface Receipt { id: string; session: string; created: number }
interface ReviewProps<T extends Session> {
  returnFocus: React.RefObject<HTMLElement | null>; intent: HandoffIntent; sessions: T[]; commands: { id: string; session: string; status: string }[];
  available: boolean; disabled: boolean;
  request: (path: string, body: unknown) => Promise<any>;
  open: (session: T) => void; close: (message?: string) => void;
}
export function HandoffReview<T extends Session>({ intent, sessions, commands, available, disabled, request, open, close, returnFocus }: ReviewProps<T>) {
  const { source, cwd, kind } = intent;
  const key = `starchoir-handoff:${JSON.stringify([source.id, source.machine, cwd, kind])}`;
  const flight = useRef(false), attempted = useRef(false);
  const [text, setText] = useState(''), [launchId, setLaunchId] = useState('');
  const [waiting, setWaiting] = useState(false), [started, setStarted] = useState(false);
  const [notice, setNotice] = useState(''), [receipt, setReceipt] = useState<Receipt>();
  const [result, setResult] = useState('');
  const matches = sessions.filter(row => row.machine === source.machine && row.handoffFrom === source.localId &&
    (nativeIdentity(row.localId)?.harness ?? 'pi') === kind && row.controllable && row.status === 'online' &&
    (intent.destination ? intent.destination === row.id : launchId && row.summary.launchId === launchId));
  const target = matches.length === 1 ? matches[0] : undefined;
  const receiptKey = (target: T) => `starchoir-archive:${JSON.stringify([target.machine, target.localId, source.localId])}`;
  async function start() {
    if (flight.current || disabled || !available) return;
    flight.current = true; setNotice(''); setWaiting(true);
    try {
      if (intent.destination) { setStarted(true); return; }
      const id = window.sessionStorage.getItem(key) || crypto.randomUUID();
      window.sessionStorage.setItem(key, id); setLaunchId(id); setStarted(true);
      const response = await request('launch', { id, machine: source.machine, cwd, handoffFrom: source.id, ...(kind === 'pi' ? {} : { harness: kind }) });
      if (!['accepted', 'invoked', 'launched', 'launching'].includes(response.status)) throw Error();
    } catch { setWaiting(false); setNotice('The new session did not confirm it started. Try again; the same request is reused.'); }
    finally { flight.current = false; }
  }
  useEffect(() => {
    if (!started || !target || disabled || attempted.current) return;
    attempted.current = true; open(target);
    void (async () => {
      const deliveryKey = receiptKey(target);
      try {
        const previous = window.sessionStorage.getItem(deliveryKey);
        const delivery: Receipt = previous ? JSON.parse(previous) : { id: crypto.randomUUID(), session: target.id, created: Date.now() };
        window.sessionStorage.setItem(deliveryKey, JSON.stringify(delivery)); setReceipt(delivery);
        if (!intent.destination && window.sessionStorage.getItem(key) === launchId) window.sessionStorage.removeItem(key);
        if (previous) { setResult('uncertain'); return; } // lookup only; never replay a lost POST
        const response = await request('control', { id: delivery.id, session: target.id, requestedAt: serverNow(delivery.created),
          control: { kind: 'source_archive', source: source.localId, instruction: text.trim() } });
        setResult(response.status);
      } catch (error) { const status = (error as Error).message; setResult(/^rejected_\w+$/.test(status) ? status : 'uncertain'); }
    })();
  });
  const terminal = (s: string) => s === 'invoked' || s.startsWith('rejected_') || s === 'failed' || s === 'not_recorded' || s === 'unconfirmed';
  const status = terminal(result) ? result : commands.find(row => row.id === receipt?.id && row.session === receipt.session)?.status ?? result;
  const received = status === 'invoked', failed = terminal(status) && !received;
  function receiptMessage() {
    if (received) return `${label(kind)} has the conversation history.`;
    if (!nativeIdentity(source.localId) && status.startsWith('rejected_archive')) return 'The linked Pi session file could not be verified. Check its path, identity and permissions on the owning host.';
    if (status === 'rejected_archive') return 'The old conversation could not be found in the session archive. Run ccrider sync on that machine, then try again.';
    if (status === 'rejected_unsupported') return `This ${label(kind)} bridge is too old to read the history. Reload it, then try again.`;
    if (status === 'rejected_pending_archive') return 'An earlier handover is still unconfirmed. Nothing new was sent.';
    if (failed) return `The handover failed (${status.replaceAll('_', ' ')}). Check the new session before trying again.`;
    if (status === 'uncertain' || status === 'unknown') return 'The handover is unconfirmed. Check the new session; nothing will be resent.';
    if (receipt) return `Waiting for ${label(kind)} to confirm.`;
    return notice || (waiting ? `Starting ${label(kind)}…` : '');
  }
  const message = receiptMessage();
  function dismiss() {
    if (target && (received || failed)) window.sessionStorage.removeItem(receiptKey(target));
    close(receipt ? message : undefined);
  }
  useEffect(() => { if (received) dismiss(); });
  async function check() {
    if (!receipt) return;
    try { const r = await request('command-receipts', { commands: [receipt] }); setResult(r.commands.find((c: Receipt) => c.session === receipt.session && c.id === receipt.id)?.status ?? 'unknown'); }
    catch { setResult('uncertain'); }
  }
  const from = label(nativeIdentity(source.localId)?.harness ?? 'pi');
  return <CommandDialog title={`Continue in ${label(kind)}`} onClose={dismiss} returnFocus={returnFocus} size="sm">
    <DialogCopy>{`Starchoir starts ${label(kind)} in the same folder and hands it this ${from} conversation's history to read, with the same title, label and project. The ${from} session keeps running.`}</DialogCopy>
    <label>First instruction (optional)<CommandTextarea data-initial-focus rows={2} maxLength={2000} value={text} readOnly={started} placeholder={`Without one, ${label(kind)} reads the history and waits.`} onChange={e => setText(e.target.value)} /></label>
    {message && <p role="status" className="handoff-status">{message}</p>}
    <DialogActions>
      <CommandButton onClick={dismiss}>{started ? receipt || attempted.current ? 'Close' : 'Stop waiting' : 'Cancel'}</CommandButton>
      {!receipt ? <CommandButton variant="primary" disabled={!available || disabled || waiting || !!intent.destination && !target} onClick={() => void start()}>{notice ? 'Try again' : `Continue in ${label(kind)}`}</CommandButton>
        : !received && !failed && <CommandButton onClick={() => void check()}>Check again</CommandButton>}
    </DialogActions>
  </CommandDialog>;
}
