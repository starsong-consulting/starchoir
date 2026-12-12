import { CommandMenu } from './CommandMenu.tsx';
import { ActionIcon } from './ActionIcon.tsx';
import React, { useEffect, useRef, useState } from 'react';
import { CommandButton, CommandDialog, CommandInput, CommandTextarea, DialogCopy, DialogActions } from './CommandControls.tsx';
import { harnessLabel, supportsHarnessHandoff, nativeIdentity, type NativeHarness } from '../../../packages/protocol/src/native-harness.ts';
import { serverNow } from './server-clock.ts';
import { validLaunchDirectory } from './launch-defaults.ts';
import { ModelChooser } from './ModelChooser.tsx';
import { cachedModels, useModelCatalog, type CatalogRequest } from './model-catalog.ts';
import { threadModel } from '../../../packages/protocol/src/threads.ts';

type Harness = 'pi' | NativeHarness;
const label = (kind: Harness) => harnessLabel(kind === 'pi' ? undefined : kind);
interface Session { id: string; localId: string; machine: string; summary: { cwd: string; launchId?: string }; handoffFrom?: string; controllable: boolean; status: string; }
interface PickerProps {
  seamless?: boolean; source: Session; target?: { harnesses?: NativeHarness[] }; disabled: boolean;
  choose: (kind: Harness, opener: HTMLButtonElement, hold?: boolean, model?: string) => void;
  sessions: Session[]; modelLists?: Record<string, string[]>; api: CatalogRequest;
  pinnedModels?: string[]; onPinnedChange?: (models: string[]) => Promise<void>;
}
type ModelOptions = Pick<PickerProps, 'modelLists' | 'pinnedModels' | 'onPinnedChange'>;
function TargetModel({ machine, kind, sessions, modelLists, api, pinnedModels, onPinnedChange, model, setModel, disabled }: ModelOptions & {
  machine: string; kind: Harness; sessions: Session[]; api: CatalogRequest; model: string; setModel: (value: string) => void; disabled: boolean;
}) {
  const [manual, setManual] = useState(false);
  const session = sessions.find(s => s.machine === machine && s.controllable && (nativeIdentity(s.localId)?.harness ?? 'pi') === kind);
  const { catalog, error } = useModelCatalog(session?.id, true, api);
  const models = catalog?.available && catalog.models.length ? catalog.models : cachedModels(machine, kind) ?? modelLists?.[`${machine}/${kind}`];
  return <div className="command-form-field thread-create-model"><span className="command-form-label">Model</span>
    <div className="thread-create-model-row">{models?.length && !manual ? <ModelChooser models={models} model={model || undefined} placeholder="Harness default" disabled={disabled} onSelect={setModel} pinnedModels={pinnedModels} onPinnedChange={onPinnedChange} note={error || undefined} />
      : <CommandInput aria-label="Model" disabled={disabled} placeholder="Harness default or provider/model" value={model} onChange={event => { setManual(true); setModel(event.target.value); }} />}
    </div>
    <div className="thread-create-model-row">
      {!!models?.length && <CommandButton size="sm" variant="ghost" disabled={disabled} onClick={() => setManual(!manual)}>{manual ? 'Choose from list' : 'Enter name'}</CommandButton>}
      {model && <CommandButton size="sm" variant="ghost" disabled={disabled} onClick={() => setModel('')}>Harness default</CommandButton>}
    </div>{model && !threadModel.safeParse(model).success && <small>Use provider/model.</small>}</div>;
}
export function HarnessPicker({ source, target, disabled, choose, seamless, sessions, modelLists, api, pinnedModels, onPinnedChange }: PickerProps) {
  const [kind, setKind] = useState<Harness>();
  const [model, setModel] = useState(''), [hold, setHold] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  function select(kind: Harness, opener: HTMLButtonElement) {
    if (!seamless) return choose(kind, opener);
    trigger.current = opener; setModel(''); setHold(false); setKind(kind);
  }
  const current = nativeIdentity(source.localId)?.harness ?? 'pi';
  const choices: Harness[] = target && validLaunchDirectory(source.summary.cwd) ? ['pi', ...(target.harnesses ?? [])] : [];
  const alternatives = choices.filter(kind => supportsHarnessHandoff(current, kind));
  const name = `Switch harness (current: ${label(current)})`;
  const hint = alternatives.length ? seamless ? 'End the exact source when safely idle' : 'Open a linked conversation; source stays running' : 'No alternative harness on this machine';
  return <><CommandMenu placement="icon" label={name} title={`${name}. ${hint}`} triggerContent={<ActionIcon name="harness" />}
    disabled={disabled || !alternatives.length} align="end" groups={[{ label: 'Switch to', entries: [
      { label: `${label(current)} (current)`, disabled: true, run: () => {} },
      ...alternatives.map(kind => ({ label: label(kind), run: (opener: HTMLButtonElement) => select(kind, opener) })),
    ] }]} />
    {kind && <CommandDialog title={`Switch to ${label(kind)}`} onClose={() => setKind(undefined)} returnFocus={trigger} size="md">
      {current === 'vibe' && <DialogCopy>Only recent shared messages transfer from Vibe. Its full history stays in the original session.</DialogCopy>}
      <div className="thread-create"><TargetModel machine={source.machine} kind={kind} sessions={sessions} modelLists={modelLists} api={api} pinnedModels={pinnedModels} onPinnedChange={onPinnedChange} model={model} setModel={setModel} disabled={disabled} />
        <label><input type="checkbox" checked={hold} onChange={event => setHold(event.target.checked)} /> Wait for my first message before sending context</label>
        <DialogActions><CommandButton onClick={() => setKind(undefined)}>Cancel</CommandButton>
          <CommandButton variant="primary" disabled={disabled || !alternatives.includes(kind) || !!model && !threadModel.safeParse(model).success} onClick={() => { choose(kind, trigger.current!, hold, model || undefined); setKind(undefined); }}>Switch harness</CommandButton></DialogActions>
      </div>
    </CommandDialog>}
  </>;
}

export interface HandoffIntent {
  source: Pick<Session, 'id' | 'machine' | 'localId'>; cwd: string; kind: Harness; destination?: string;
}
interface Receipt { id: string; session: string; created: number }
interface ReviewProps<T extends Session> extends ModelOptions {
  returnFocus: React.RefObject<HTMLElement | null>; intent: HandoffIntent; sessions: T[]; commands: { id: string; session: string; status: string }[];
  available: boolean; disabled: boolean;
  request: CatalogRequest;
  open: (session: T) => void; close: (message?: string) => void;
}
export function HandoffReview<T extends Session>({ intent, sessions, commands, available, disabled, request, open, close, returnFocus, ...options }: ReviewProps<T>) {
  const { source, cwd, kind } = intent;
  const key = `starchoir-handoff:${JSON.stringify([source.id, source.machine, cwd, kind])}`;
  const flight = useRef(false), attempted = useRef(false);
  const [text, setText] = useState(''), [launchId, setLaunchId] = useState('');
  const [model, setModel] = useState(''), [modelRequest, setModelRequest] = useState<{ id: string; session: string; status: string }>();
  const settingModel = useRef(false);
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
    if (model) {
      if (!settingModel.current) {
        settingModel.current = true;
        const id = crypto.randomUUID(), session = target.id, cut = model.indexOf('/');
        setNotice('Setting the destination model.');
        void request('control', { id, session, requestedAt: serverNow(), control: { kind: 'model', provider: model.slice(0, cut), modelId: model.slice(cut + 1) } })
          .then(({ status }) => setModelRequest({ id, session, status }), () => setModelRequest({ id, session, status: 'unconfirmed' }));
        return;
      }
      if (!modelRequest || modelRequest.session !== target.id) return;
      const status = commands.find(row => row.id === modelRequest.id && row.session === target.id)?.status ?? modelRequest.status;
      if (status === 'accepted') return;
      if (status !== 'invoked') { setNotice(`Could not confirm ${model}. No handoff prompt was sent.`); return; }
    }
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
  const sourceKind = nativeIdentity(source.localId)?.harness ?? 'pi';
  const from = label(sourceKind);
  return <CommandDialog title={`Continue in ${label(kind)}`} onClose={dismiss} returnFocus={returnFocus} size="sm">
    <DialogCopy>{`Starchoir starts ${label(kind)} in the same folder and hands it this ${from} conversation's ${sourceKind === 'vibe' ? 'recent shared messages' : 'history'} to read, with the same title, label and project. The ${from} session keeps running.`}</DialogCopy>
    <div className="thread-create"><TargetModel machine={source.machine} kind={kind} sessions={sessions} {...options} api={request} model={model} setModel={setModel} disabled={started || disabled} /></div>
    <label>First instruction (optional)<CommandTextarea data-initial-focus rows={2} maxLength={2000} value={text} readOnly={started} placeholder={`Without one, ${label(kind)} reads the history and waits.`} onChange={e => setText(e.target.value)} /></label>
    {message && <p role="status" className="handoff-status">{message}</p>}
    <DialogActions>
      <CommandButton onClick={dismiss}>{started ? receipt || attempted.current ? 'Close' : 'Stop waiting' : 'Cancel'}</CommandButton>
      {!receipt ? <CommandButton variant="primary" disabled={!available || disabled || waiting || !!model && !threadModel.safeParse(model).success || !!intent.destination && !target} onClick={() => void start()}>{notice ? 'Try again' : `Continue in ${label(kind)}`}</CommandButton>
        : !received && !failed && <CommandButton onClick={() => void check()}>Check again</CommandButton>}
    </DialogActions>
  </CommandDialog>;
}
