import React from 'react';
import { CommandButton, CommandDialog, CommandInput, CommandTextarea, DialogActions, Field, Segmented, Select } from './CommandControls.tsx';
import { harnessLabel, supportsHarnessHandoff, type NativeHarness } from '../../../packages/protocol/src/native-harness.ts';
import { defaultThreadTitle, threadCreate, type ThreadCreate } from '../../../packages/protocol/src/threads.ts';
import { THINKING_LEVELS, type ThinkingLevel } from '../../../packages/protocol/src/thinking.ts';
import type { ThreadSource } from './thread-actions.tsx';
import { ModelChooser } from './ModelChooser.tsx';
import { useModelCatalog, type CatalogRequest } from './model-catalog.ts';

export type ThreadHarness = 'pi' | NativeHarness;
/** The session a thread starts under. branchSessions: it can fork through the branch control. */
export interface ThreadParent { session: string; harness: ThreadHarness; model?: string; branchSessions: boolean }
/**
 * What opens the form. source: the message "Thread from here" was used on. Without one the thread starts
 * from the latest message; latest then places the marker and supplies the default title. anchor: the trigger
 * that opened the form.
 */
export interface ThreadCreateRequest { source?: ThreadSource; latest?: { marker: string; text: string }; brief?: string; anchor?: HTMLElement | null }
interface FormProps {
  parent: ThreadParent; request: ThreadCreateRequest;
  /** Harnesses the parent's launch target can start. The parent's own harness is always offered. */
  harnesses?: ThreadHarness[];
  /** Model lists by harness from session summaries, used until the full catalog arrives. */
  models?: Partial<Record<ThreadHarness, string[]>>;
  /** Per harness, the session on the parent's machine whose full model catalog the chooser loads. */
  catalogSessions?: Partial<Record<ThreadHarness, string>>;
  thinkingLevels?: (harness: ThreadHarness, model: string) => readonly ThinkingLevel[] | undefined;
  api: CatalogRequest;
  pinnedModels?: string[]; onPinnedChange?: (models: string[]) => Promise<void>;
  /** Starts the thread. A rejection leaves the form open with the failure notice. */
  submit: (request: ThreadCreate) => Promise<unknown>;
  onClose: () => void;
}
const label = (kind: ThreadHarness) => harnessLabel(kind === 'pi' ? undefined : kind);
const FORK_HINT = 'This session cannot fork here. Start from a brief instead.';
export const THREAD_START_FAILED = 'Could not start the thread. Nothing was changed in this session.';

/** The request the form sends, or undefined while it is incomplete. */
export function threadRequest(parent: ThreadParent, request: ThreadCreateRequest, values: { id: string; title: string; mode: 'fork' | 'brief'; brief: string; harness: ThreadHarness; model: string; thinking?: ThinkingLevel }): ThreadCreate | undefined {
  const { source, latest } = request; const brief = values.brief.trim();
  const fork = values.mode === 'fork' && forkAvailable(parent, request, values.harness);
  const title = values.title.trim() || defaultThreadTitle(fork ? (source ?? latest)?.text || brief : brief);
  const marker = (source ?? latest)?.marker;
  const model = values.model || (values.thinking && values.harness === parent.harness ? parent.model : undefined);
  const parsed = threadCreate.safeParse({
    id: values.id, session: parent.session, mode: fork ? 'fork' : 'brief', ...(title ? { title } : {}),
    ...(fork && source?.target ? { at: source.target } : {}), ...(marker ? { marker } : {}), ...(brief ? { brief } : {}),
    ...(values.harness !== parent.harness ? { harness: values.harness } : {}), ...(model ? { model } : {}), ...(values.thinking ? { thinking: values.thinking } : {}),
  });
  return parsed.success ? parsed.data : undefined;
}
/** A fork in the parent's harness needs branch support and, for a chosen message, its tree entry. Another harness takes it over through the harness handoff. */
export function forkAvailable(parent: ThreadParent, request: ThreadCreateRequest, harness: ThreadHarness) {
  return harness === parent.harness ? parent.branchSessions && (!request.source || !!request.source.target) : supportsHarnessHandoff(parent.harness, harness);
}

function ThreadForm({ parent, request, harnesses = [], models, catalogSessions, thinkingLevels, api, pinnedModels, onPinnedChange, submit, onClose }: FormProps) {
  const id = React.useRef(''); id.current ||= crypto.randomUUID();
  const briefField = React.useRef<HTMLTextAreaElement>(null), modeField = React.useRef<HTMLDivElement>(null);
  const [title, setTitle] = React.useState(''), [brief, setBrief] = React.useState(request.brief ?? '');
  const [harness, setHarness] = React.useState(parent.harness), [model, setModel] = React.useState('');
  const [choice, setChoice] = React.useState<'fork' | 'brief'>(request.brief !== undefined ? 'brief' : 'fork');
  const [sending, setSending] = React.useState(false), [failed, setFailed] = React.useState(false);
  const canFork = forkAvailable(parent, request, harness), mode = canFork ? choice : 'brief';
  const choices = [...new Set([parent.harness, ...harnesses])];
  const [modelOpen, setModelOpen] = React.useState(false), catalogSession = catalogSessions?.[harness];
  const { catalog, error: catalogError } = useModelCatalog(catalogSession, modelOpen, api);
  const list = catalog?.available ? catalog.models : models?.[harness] ?? [];
  const modelDefault = harness === parent.harness ? 'Same as parent' : 'Harness default';
  const [thinking, setThinking] = React.useState<ThinkingLevel | ''>('');
  const levels = thinkingLevels?.(harness, model || (harness === parent.harness ? parent.model ?? '' : '')) ?? (harness === 'pi' ? THINKING_LEVELS.filter(level => level !== 'max') : []);
  const ready = threadRequest(parent, request, { id: id.current, title, mode, brief, harness, model, thinking: thinking && levels.includes(thinking) ? thinking : undefined });
  function chooseModel(value: string) { setModel(value); setThinking(''); }
  // Segmented has no per-option disabled state; the unavailable fork option is marked here and refused in onChange.
  React.useEffect(() => { const fork = modeField.current?.querySelector('[role=radio]'); if (canFork) fork?.removeAttribute('aria-disabled'); else fork?.setAttribute('aria-disabled', 'true'); }, [canFork]);
  async function create() {
    if (!ready || sending) return;
    setSending(true); setFailed(false);
    try { await submit(ready); onClose(); }
    catch { id.current = crypto.randomUUID(); setSending(false); setFailed(true); }
  }
  return <form className="thread-create" onSubmit={event => { event.preventDefault(); void create(); }} onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void create(); } }}>
    <Field label="Title"><CommandInput data-initial-focus maxLength={120} placeholder="Untitled thread" value={title} disabled={sending} onChange={event => setTitle(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing) { event.preventDefault(); briefField.current?.focus(); } }} /></Field>
    <div className="command-form-field"><span className="command-form-label">Start from</span>
      <div ref={modeField}><Segmented label="Start from" value={mode} disabled={sending} onChange={value => { if (value === 'brief' || canFork) setChoice(value); }}
        options={[{ value: 'fork', label: canFork && harness !== parent.harness ? `Fork into ${label(harness)} with the whole conversation` : request.source ? 'Fork from this message' : 'Fork from latest message', title: canFork ? undefined : FORK_HINT }, { value: 'brief', label: 'New thread with brief' }]} /></div>
      {!canFork && <small>{FORK_HINT}</small>}
    </div>
    <Field label={mode === 'fork' ? 'First message (optional)' : 'Brief'}><CommandTextarea ref={briefField} rows={3} required={mode === 'brief'} value={brief} disabled={sending} placeholder={mode === 'fork' ? 'The thread waits for input without one.' : 'What should this thread work on?'} onChange={event => setBrief(event.target.value)} /></Field>
    {(choices.length > 1 || !!list.length || !!catalogSession || !!levels.length) && <div className="thread-create-target">
      {choices.length > 1 && <div className="command-form-field"><span id={`${id.current}-harness`} className="command-form-label">Harness</span><Select aria-labelledby={`${id.current}-harness`} value={harness} disabled={sending} onChange={event => { setHarness(event.target.value as ThreadHarness); chooseModel(''); }}
        options={choices.map(kind => ({ value: kind, label: kind === parent.harness ? `${label(kind)} (same as parent)` : label(kind) }))} /></div>}
      {(!!list.length || !!catalogSession) && <div className="command-form-field thread-create-model"><span className="command-form-label">Model</span>
        <div className="thread-create-model-row"><ModelChooser key={harness} model={model || undefined} models={list} pinnedModels={pinnedModels} onPinnedChange={onPinnedChange} disabled={sending} placeholder={modelDefault}
          note={catalogError || (catalog?.available && !catalog.complete ? 'Loading full model list…' : undefined)} onOpenChange={setModelOpen} onSelect={chooseModel} />
          {model && <CommandButton size="sm" variant="ghost" disabled={sending} onClick={() => chooseModel('')}>{modelDefault}</CommandButton>}</div></div>}
      {!!levels.length && <Field label="Thinking"><Select aria-label="Thinking" value={thinking} disabled={sending} options={[{ value: '', label: 'Use default' }, ...levels.map(level => ({ value: level, label: level }))]} onChange={event => setThinking(event.target.value as ThinkingLevel | '')} /></Field>}
    </div>}
    {failed && <p role="alert" className="thread-create-notice">{THREAD_START_FAILED}</p>}
    <DialogActions><CommandButton disabled={sending} onClick={onClose}>Cancel</CommandButton><CommandButton type="submit" variant="primary" disabled={!ready || sending}>Create thread</CommandButton></DialogActions>
  </form>;
}

/** The "New thread" form, always a modal dialog. */
export function ThreadCreateDialog(props: FormProps) {
  const trigger = React.useMemo(() => ({ current: props.request.anchor ?? null }), [props.request.anchor]);
  return <CommandDialog title="New thread" size="md" returnFocus={trigger} onClose={props.onClose}><ThreadForm {...props} /></CommandDialog>;
}
