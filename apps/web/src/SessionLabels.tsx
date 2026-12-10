import React, { useEffect, useId, useRef, useState } from 'react';
import { ActionIcon } from './ActionIcon.tsx';
import { Callout, CommandButton, CommandDialog, CommandInput, DialogCopy, Select } from './CommandControls.tsx';
import { LABEL_COLORS, type LabelMutation, type SessionLabel } from '../../../packages/protocol/src/labels.ts';
import { labelHex, labelStyle, labelVars } from './session-labels.ts';
type Mutate = (mutation: LabelMutation) => Promise<void>;
type LabelDraft = Pick<SessionLabel, 'id' | 'name' | 'color'>;
export function LabelSwatch({ label, decorative = false }: { label?: SessionLabel; decorative?: boolean }) {
  if (!label) return null;
  return <span className={`label-swatch ${label.color.startsWith('#') ? 'label-custom' : `label-color-${label.color}`}`} style={labelStyle(label.color)} role={decorative ? undefined : 'img'} title={`Label: ${label.name}`} aria-label={decorative ? undefined : `Label: ${label.name}`} aria-hidden={decorative || undefined} />;
}
/** The label chip used wherever a session's label shows: sidebar rows, pane headers and the label picker. */
export function LabelPill({ label }: { label: Pick<SessionLabel, 'name' | 'color'> }) {
  return <small className="label-pill" title={label.name} style={labelVars(label.color)}>{label.name}</small>;
}
export interface SessionLabelProps { session: string; current?: SessionLabel; labels: SessionLabel[]; disabled: boolean; mutate: Mutate }
/** Opens the label picker for one session; `chip` is the clickable label chip shown when the session has a label. */
export function useSessionLabelPicker({ session, current, labels, disabled, mutate }: SessionLabelProps) {
  const [opener, setOpener] = useState<{ element: HTMLElement | null }>();
  const open = (element?: HTMLElement | null) => setOpener({ element: element ?? document.activeElement as HTMLElement | null });
  const chip = current && <button type="button" className="label-pill-button" aria-label={`Label: ${current.name}. Change label`} title={`Label: ${current.name}. Click to change`} disabled={disabled} onClick={event => open(event.currentTarget)}><LabelPill label={current} /></button>;
  const dialog = opener && <LabelOverlay session={session} current={current} labels={labels} mutate={mutate} previous={opener.element} close={() => setOpener(undefined)} />;
  return { open, chip, dialog };
}
function LabelOverlay({ session, current, labels, mutate, previous, close }: { session: string; current?: SessionLabel; labels: SessionLabel[]; mutate: Mutate; previous: HTMLElement | null; close: () => void }) {
  const [managing, setManaging] = useState(false); const [draft, setDraft] = useState<LabelDraft>(() => ({ id: crypto.randomUUID(), name: '', color: 'teal' }));
  const opener = useRef(previous);
  useEffect(() => () => { if (previous?.isConnected) previous.focus({ preventScroll: true }); }, [previous]);
  return managing ? <LabelManager current={current} labels={labels} mutate={mutate} opener={opener} close={() => setManaging(false)} /> : <LabelPicker session={session} current={current} labels={labels} mutate={mutate} opener={opener} draft={draft} setDraft={setDraft} close={close} manage={() => setManaging(true)} />;
}
/** CommandDialog chrome; Escape is handled on the document so an open color palette closes before the dialog. */
function LabelModal({ title, size = 'sm', className = '', close, escape = close, opener, headerActions, footer, children }: { title: string; size?: 'sm' | 'md'; className?: string; close: () => void; escape?: () => void; opener: React.RefObject<HTMLElement | null>; headerActions?: React.ReactNode; footer?: React.ReactNode; children: React.ReactNode }) {
  const body = useRef<HTMLDivElement>(null); const dismiss = useRef(escape); dismiss.current = escape;
  useEffect(() => {
    const element = body.current!; const focus = element.querySelector<HTMLElement>('.label-choices [aria-pressed="true"]') ?? element.querySelector<HTMLElement>('[role=combobox]') ?? element.querySelector<HTMLElement>('button');
    focus?.focus({ preventScroll: true });
    const keydown = (event: KeyboardEvent) => { if (event.key === 'Escape' && !(event.target as HTMLElement | null)?.closest?.('[role=combobox][aria-expanded=true]')) { event.preventDefault(); event.stopPropagation(); dismiss.current(); } };
    document.addEventListener('keydown', keydown, true); return () => document.removeEventListener('keydown', keydown, true);
  }, []);
  return <CommandDialog title={title} size={size} className={`session-label-dialog ${className}`} onClose={close} returnFocus={opener} headerActions={headerActions} footer={footer}><div ref={body} className="label-dialog-body">{children}</div></CommandDialog>;
}
function useLabelMutation(mutate: Mutate) {
  const alive = useRef(true); const pending = useRef(false); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function run(mutation: LabelMutation, done: () => void) {
    if (pending.current) return; pending.current = true; setBusy(true); setError('');
    try { await mutate(mutation); if (alive.current) done(); }
    catch (error) { if (alive.current) setError(error instanceof Error ? error.message : 'Could not confirm this change. Check the labels before trying again.'); }
    finally { pending.current = false; if (alive.current) setBusy(false); }
  }
  return { busy, error, run };
}
function ColorPalette({ color, change, id, disabled }: { color: SessionLabel['color']; change: (color: SessionLabel['color']) => void; id: string; disabled: boolean }) {
  return <fieldset className="label-palette" disabled={disabled}><legend>Color</legend><div className="label-colors">{LABEL_COLORS.map(value => <button key={value} type="button" className={`label-color-choice label-color-${value}`} style={labelStyle(value)} aria-label={value[0].toUpperCase() + value.slice(1)} aria-pressed={color === value} onClick={() => change(value)}>{color === value && <ActionIcon name="check" />}</button>)}</div><label className="label-custom-color" htmlFor={`${id}-color`}>Custom<input type="color" aria-label="Custom color" id={`${id}-color`} value={labelHex(color)} onChange={event => change(event.target.value.toLowerCase())} /><output>{labelHex(color)}</output></label></fieldset>;
}
function LabelPicker({ session, current, labels, mutate, opener, draft, setDraft, close, manage }: { session: string; current?: SessionLabel; labels: SessionLabel[]; mutate: Mutate; opener: React.RefObject<HTMLElement | null>; draft: LabelDraft; setDraft: (draft: LabelDraft) => void; close: () => void; manage: () => void }) {
  const { busy, error, run } = useLabelMutation(mutate); const id = useId(); const { id: newId, name, color } = draft; const [colorsOpen, setColorsOpen] = useState(false); const colorButton = useRef<HTMLButtonElement>(null);
  const choices = useRef<(HTMLButtonElement | null)[]>([]); const typeahead = useRef({ text: '', at: 0 });
  function hideColors() { setColorsOpen(false); colorButton.current?.focus({ preventScroll: true }); }
  const choiceName = (index: number) => index === 0 ? 'Unlabeled' : labels[index - 1].name;
  function focusChoice(index: number) { choices.current[Math.max(0, Math.min(labels.length, index))]?.focus({ preventScroll: true }); }
  function choiceKeys(event: React.KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    const total = labels.length + 1; const current = choices.current.findIndex(button => button === document.activeElement);
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
    if (step) { event.preventDefault(); focusChoice((Math.max(0, current) + step + total) % total); return; }
    if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); focusChoice(event.key === 'Home' ? 0 : total - 1); return; }
    if (event.key.length !== 1) return;
    const now = Date.now(); const previous = typeahead.current; const text = (now - previous.at > 800 ? '' : previous.text) + event.key.toLowerCase();
    typeahead.current = { text, at: now };
    const start = current < 0 ? 0 : current + 1;
    for (let offset = 0; offset < total; offset++) { const index = (start + offset) % total; if (choiceName(index).toLowerCase().startsWith(text)) { event.preventDefault(); focusChoice(index); return; } }
  }
  return <LabelModal title="Session label" size="md" className="session-label-picker" opener={opener} close={close} escape={colorsOpen ? hideColors : close}
    headerActions={<CommandButton variant="ghost" size="sm" disabled={busy || !labels.length} onClick={manage}>Manage labels</CommandButton>}>
    <div className="label-choices" role="group" aria-label="Choose label" onKeyDown={choiceKeys}><button ref={element => { choices.current[0] = element; }} type="button" disabled={busy} aria-pressed={!current} onClick={() => void run({ action: 'assign', session, label: null }, close)}><span className="label-unlabeled">Unlabeled</span></button>{labels.map((label, index) => <button ref={element => { choices.current[index + 1] = element; }} key={label.id} type="button" disabled={busy} aria-label={label.name} aria-pressed={current?.id === label.id} title={label.name} onClick={() => void run({ action: 'assign', session, label: label.id }, close)}><LabelPill label={label} /></button>)}</div>
    <small className="label-choices-hint">Type to jump to a label, or use the arrow keys.</small>
    <form className="label-create-form" aria-label="Create label" onSubmit={event => { event.preventDefault(); if (name.trim()) void run({ action: 'save', id: newId, name: name.trim(), color, revision: 0, session }, close); }}>
      <button ref={colorButton} type="button" className="label-color-dropdown" aria-label="New label color" title={`New label color: ${color}`} aria-expanded={colorsOpen} aria-controls={`${id}-colors`} disabled={busy} onClick={() => setColorsOpen(value => !value)}><span className="label-color-preview" style={labelStyle(color)} aria-hidden="true" /><ActionIcon name="chevron-down" /></button><CommandInput aria-label="New label name" placeholder="New label" autoComplete="off" maxLength={48} value={name} disabled={busy} onChange={event => setDraft({ ...draft, name: event.target.value })} /><CommandButton type="submit" variant="primary" aria-label="Create and apply" disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Add'}</CommandButton>
      {colorsOpen && <div id={`${id}-colors`} className="label-create-colors"><ColorPalette color={color} id={id} disabled={busy} change={value => { setDraft({ ...draft, color: value }); if (!value.startsWith('#')) hideColors(); }} /></div>}
    </form>
    {error && <Callout tone="danger">{error}</Callout>}
  </LabelModal>;
}
function LabelManager({ current, labels, mutate, opener, close }: { current?: SessionLabel; labels: SessionLabel[]; mutate: Mutate; opener: React.RefObject<HTMLElement | null>; close: () => void }) {
  const [base, setBase] = useState<SessionLabel | undefined>(current ?? labels[0]); const [choice, setChoice] = useState<SessionLabel | undefined>(base); const { busy, error, run } = useLabelMutation(mutate); const id = useId(); const missing = base && !labels.some(label => label.id === base.id);
  const formId = `${id}-form`;
  return <LabelModal title="Manage labels" opener={opener} close={close} footer={<>
    <CommandButton variant="danger" disabled={busy || !base || !!missing} onClick={() => { if (base && window.confirm(`Delete label "${base.name}" from all conversations? Sessions and messages are kept.`)) void run({ action: 'delete', id: base.id, revision: base.revision }, close); }}>Delete label</CommandButton>
    <CommandButton type="submit" form={formId} variant="primary" disabled={busy || !choice?.name.trim() || !!missing}>{busy ? 'Saving…' : 'Save changes'}</CommandButton>
  </>}>
    <form id={formId} className="label-manage-form" onSubmit={event => { event.preventDefault(); if (base && choice && choice.name.trim() && !missing) void run({ action: 'save', id: base.id, name: choice.name.trim(), color: choice.color, revision: base.revision }, close); }}>
      <label htmlFor={`${id}-label`}>Label to edit</label><Select id={`${id}-label`} disabled={busy} value={base?.id ?? ''} onChange={event => { const next = labels.find(label => label.id === event.target.value); setBase(next); setChoice(next); }}
        options={[...(missing ? [{ value: base.id, label: 'Removed label' }] : []), ...labels.map(label => ({ value: label.id, text: label.name, label: <LabelPill label={label} /> }))]} />
      {missing && <Callout tone="warn">This label was removed elsewhere. Choose another label.</Callout>}
      {choice && <><label htmlFor={`${id}-name`}>Label name</label><CommandInput id={`${id}-name`} autoComplete="off" maxLength={48} value={choice.name} disabled={busy || !!missing} required onChange={event => setChoice({ ...choice, name: event.target.value })} /><ColorPalette color={choice.color} id={id} disabled={busy || !!missing} change={color => setChoice({ ...choice, color })} /><DialogCopy>Name and color changes apply everywhere this label is used.</DialogCopy></>}
      {error && <Callout tone="danger">{error}</Callout>}
    </form>
  </LabelModal>;
}
