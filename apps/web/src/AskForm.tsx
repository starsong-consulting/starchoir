import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { RichTextarea } from './RichTextarea.tsx';
import type { QuestionRequest, QuestionResponse } from '../../../packages/protocol/src/index.ts';
import { formErrors, initialValues, isChoice, isMulti, newRow, SUBMIT_ACTION, type FormColumn, type FormField, type FormRow, type FormSpec, type FormValues, type TableRowValue } from '../../../packages/protocol/src/forms.ts';
import { InlineMarkdown, SafeMarkdown } from './SafeMarkdown.tsx';
import { CommandButton, CommandCheck, CommandInput, Count, IconButton, Segmented, Select } from './CommandControls.tsx';
import { DraftStore, draftStorageError, type ConversationScope } from './drafts.ts';

type Scalar = FormColumn | FormField;
type Change = (value: unknown) => void;
const INPUT_TYPES: Record<string, string> = { text: 'text', email: 'email', url: 'url', date: 'date', time: 'time', datetime: 'datetime-local', number: 'number' };
const optionLabel = (option: { value: string; label?: string }) => option.label || option.value;
const fieldLabel = (field: { label?: string; name?: string }) => field.label || field.name || '';
/** Errors shown before a submit attempt: format problems in fields the user has left. */
const NO_ACTION = '';

/** One scalar control. compact renders table cells: segmented radios and labels as accessible names only. */
function Control({ field, value, change, id, disabled, compact, label }: { field: Scalar; value: unknown; change: Change; id: string; disabled: boolean; compact?: boolean; label: string }) {
  const options = field.options ?? [];
  switch (field.type) {
    case 'textarea': return <div className="ask-form-textarea">
      <RichTextarea id={id} aria-label={compact ? label : undefined} disabled={disabled} placeholder={field.placeholder} value={String(value ?? '')} onChange={change} />
    </div>;
    case 'checkbox': case 'toggle': return <label className="ask-form-check" data-toggle={field.type === 'toggle' || undefined}>
      <CommandCheck id={id} role={field.type === 'toggle' ? 'switch' : undefined} disabled={disabled} checked={value === true} onChange={event => change(event.target.checked)} /><span>{label}</span>
    </label>;
    case 'range': return <div className="ask-form-range">
      <input id={id} type="range" aria-label={compact ? label : undefined} disabled={disabled} min={field.min ?? 0} max={field.max ?? 100} step={field.step ?? 1} value={typeof value === 'number' ? value : (field.min ?? 0)} onChange={event => change(Number(event.target.value))} />
      <output htmlFor={id}>{typeof value === 'number' ? value : 'Not set'}</output>
    </div>;
    case 'select': return <Select id={id} aria-label={label} size={compact ? 'sm' : 'md'} disabled={disabled} placeholder="Choose…" value={typeof value === 'string' ? value : ''} onChange={event => change(event.target.value === '' ? null : event.target.value)}
      options={[...(field.required ? [] : [{ value: '', label: 'None' }]), ...options.map(option => ({ value: option.value, label: optionLabel(option), hint: option.description }))]} />;
    case 'radio': {
      const current = typeof value === 'string' ? value : null;
      // Choosing the selected option again clears it.
      const pick = (next: string) => change(next === current ? null : next);
      if (compact || (options.length <= 4 && options.every(option => !option.description))) return <Segmented label={label} size={compact ? 'sm' : 'md'} disabled={disabled} value={current ?? '\u0000'} options={options.map(option => ({ value: option.value, label: optionLabel(option), title: option.description }))} onChange={pick} />;
      return <div className="question-options" role="radiogroup" aria-label={label}>{options.map(option => <label className="question-option" key={option.value}>
        <input type="radio" name={id} disabled={disabled} checked={current === option.value} onChange={() => change(option.value)} onClick={() => { if (current === option.value) change(null); }} />
        <span><strong><InlineMarkdown text={optionLabel(option)} /></strong>{option.description && <small><InlineMarkdown text={option.description} /></small>}</span></label>)}</div>;
    }
    case 'multiselect': case 'checkboxes': {
      const chosen = Array.isArray(value) ? value as string[] : [];
      return <div className={compact ? 'ask-form-multi' : 'question-options'} role="group" aria-label={label}>{options.map(option => <label className={compact ? 'ask-form-check' : 'question-option'} key={option.value}>
        <input type="checkbox" disabled={disabled} checked={chosen.includes(option.value)} onChange={event => change(event.target.checked ? [...chosen, option.value] : chosen.filter(v => v !== option.value))} />
        <span>{compact ? <InlineMarkdown text={optionLabel(option)} /> : <><strong><InlineMarkdown text={optionLabel(option)} /></strong>{option.description && <small><InlineMarkdown text={option.description} /></small>}</>}</span></label>)}</div>;
    }
    default: return <CommandInput id={id} type={INPUT_TYPES[field.type] ?? 'text'} aria-label={compact ? label : undefined} disabled={disabled} placeholder={field.placeholder}
      min={field.type === 'number' ? field.min : undefined} max={field.type === 'number' ? field.max : undefined} step={field.type === 'number' ? field.step ?? 'any' : undefined}
      value={value === null || value === undefined ? '' : String(value)}
      onChange={event => change(field.type === 'number' ? (event.target.value === '' ? null : Number(event.target.value)) : event.target.value)} />;
  }
}

function FieldBlock({ field, value, change, error, disabled, leave }: { field: FormField; value: unknown; change: Change; error?: string; disabled: boolean; leave: () => void }) {
  const id = useId(), label = fieldLabel(field), inline = field.type === 'checkbox' || field.type === 'toggle';
  return <div className="ask-form-field" data-invalid={!!error || undefined} onBlur={leave}>
    {!inline && <label className="ask-form-label" htmlFor={id}>{label}{field.required && <span className="ask-form-required" aria-label="required"> *</span>}</label>}
    <Control field={field} value={value} change={change} id={id} disabled={disabled} label={label} />
    {field.help && <div className="ask-form-help"><SafeMarkdown text={field.help} /></div>}
    {error && <p className="ask-form-error" role="alert">{label}: {error}</p>}
  </div>;
}

type RowProps = { columns: FormColumn[]; row: TableRowValue; fixed?: FormRow; index: number; selected: boolean; errors: [string, string][]; disabled: boolean;
  update: (id: string, column: string, value: unknown) => void; select: (id: string, on: boolean) => void; remove?: (id: string) => void };
const TableRow = React.memo(function TableRow({ columns, row, fixed, index, selected, errors, disabled, update, select, remove }: RowProps) {
  const id = useId();
  const shown = columns.filter(column => column.readOnly && fixed);
  const titleColumn = shown[0];
  const title = titleColumn ? String(fixed?.cells?.[titleColumn.name] ?? '') || row.id : `Row ${index + 1}`;
  const editable = columns.filter(column => !column.readOnly || !fixed);
  const notes = editable.filter(column => column.type === 'textarea');
  const inline = editable.filter(column => column.type !== 'textarea');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // A note with text stays open until the user closes it.
  const noteOpen = (column: FormColumn) => open[column.name] ?? String(row[column.name] ?? '').trim() !== '';
  const [detail, setDetail] = useState(false);
  const decided = inline.some(column => isChoice(column.type) && (isMulti(column.type) ? (row[column.name] as unknown[] | undefined)?.length : row[column.name] !== null && row[column.name] !== undefined));
  return <li className="ask-form-row" data-decided={decided || undefined} data-selected={selected || undefined} data-invalid={errors.length > 0 || undefined}>
    <div className="ask-form-row-main">
      <CommandCheck aria-label={`Select ${title}`} disabled={disabled} checked={selected} onChange={event => select(row.id, event.target.checked)} />
      <div className="ask-form-row-text">
        <strong className="ask-form-row-title"><InlineMarkdown text={title} /></strong>
        {shown.length > 1 && <dl className="ask-form-cells">{shown.slice(1).map(column => fixed?.cells?.[column.name] !== undefined && fixed.cells[column.name] !== '' && <div key={column.name}><dt>{fieldLabel(column)}</dt><dd><InlineMarkdown text={String(fixed.cells[column.name])} /></dd></div>)}</dl>}
      </div>
      <div className="ask-form-row-controls">
        {inline.map(column => <div className="ask-form-cell" key={column.name} data-type={column.type}>
          {column.type !== 'checkbox' && column.type !== 'toggle' && column.type !== 'radio' && column.type !== 'select' && <label className="ask-form-cell-label" htmlFor={`${id}-${column.name}`}>{fieldLabel(column)}</label>}
          <Control field={column} value={row[column.name]} change={value => update(row.id, column.name, value)} id={`${id}-${column.name}`} disabled={disabled} compact label={`${fieldLabel(column)} for ${title}`} />
        </div>)}
        {notes.map(column => <IconButton key={column.name} icon="rename" size="sm" label={`Toggle ${fieldLabel(column)} for ${title}`} title={fieldLabel(column)} pressed={noteOpen(column)} data-filled={String(row[column.name] ?? '').trim() !== '' || undefined} disabled={disabled} onClick={() => setOpen(state => ({ ...state, [column.name]: !noteOpen(column) }))} />)}
        {fixed?.detail && <IconButton icon="details" size="sm" label={`Details for ${title}`} pressed={detail} aria-expanded={detail} onClick={() => setDetail(value => !value)} />}
        {remove && <IconButton icon="delete" size="sm" label={`Remove ${title}`} disabled={disabled} onClick={() => remove(row.id)} />}
      </div>
    </div>
    {/* Details render only while open, so long tables stay light. */}
    {detail && fixed?.detail && <div className="ask-form-detail"><SafeMarkdown text={fixed.detail} /></div>}
    {notes.map(column => noteOpen(column) && <div className="ask-form-note" key={column.name}>
      <Control field={column} value={row[column.name]} change={value => update(row.id, column.name, value)} id={`${id}-${column.name}`} disabled={disabled} compact label={`${fieldLabel(column)} for ${title}`} />
    </div>)}
    {errors.map(([column, problem]) => <p className="ask-form-error" role="alert" key={column}>{title}, {fieldLabel(columns.find(c => c.name === column) ?? { name: column })}: {problem}</p>)}
  </li>;
});

function TableBlock({ field, rows, change, errors, disabled }: { field: FormField; rows: TableRowValue[]; change: (update: (rows: TableRowValue[]) => TableRowValue[]) => void; errors: Record<string, string>; disabled: boolean }) {
  const columns = field.columns!, name = field.name!;
  const given = useMemo(() => new Map((field.rows ?? []).map(row => [row.id, row])), [field.rows]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const bulk = columns.filter(column => !column.readOnly && (column.type === 'radio' || column.type === 'select' || column.type === 'checkbox' || column.type === 'toggle'));
  const update = useCallback((id: string, column: string, value: unknown) => change(rows => rows.map(row => row.id === id ? { ...row, [column]: value } : row)), [change]);
  const select = useCallback((id: string, on: boolean) => setSelected(state => { const next = new Set(state); if (on) next.add(id); else next.delete(id); return next; }), []);
  const remove = useCallback((id: string) => { change(rows => rows.filter(row => row.id !== id)); setSelected(state => { const next = new Set(state); next.delete(id); return next; }); }, [change]);
  const add = () => change(rows => { let n = rows.length + 1; while (rows.some(row => row.id === `new-${n}`) || given.has(`new-${n}`)) n++; return [...rows, newRow(columns, `new-${n}`)]; });
  const rowErrors = useMemo(() => {
    const byRow = new Map<string, [string, string][]>();
    for (const [key, problem] of Object.entries(errors)) {
      if (!key.startsWith(`${name}:`)) continue;
      const rest = key.slice(name.length + 1), cut = rest.lastIndexOf(':');
      const id = rest.slice(0, cut); byRow.set(id, [...(byRow.get(id) ?? []), [rest.slice(cut + 1), problem]]);
    }
    return byRow;
  }, [errors, name]);
  const none: [string, string][] = useMemo(() => [], []);
  const allSelected = rows.length > 0 && rows.every(row => selected.has(row.id));
  return <div className="ask-form-table" data-invalid={!!errors[name] || undefined}>
    <div className="ask-form-table-head">
      <span className="ask-form-label"><InlineMarkdown text={fieldLabel(field)} />{field.required && <span className="ask-form-required" aria-label="required"> *</span>}</span>
      {field.help && <div className="ask-form-help"><SafeMarkdown text={field.help} /></div>}
    </div>
    <div className="ask-form-toolbar" role="toolbar" aria-label={`${fieldLabel(field)} tools`}>
      <label className="ask-form-check"><CommandCheck aria-label="Select all rows" disabled={disabled || !rows.length} checked={allSelected} onChange={event => setSelected(event.target.checked ? new Set(rows.map(row => row.id)) : new Set())} /><span>{selected.size ? `${selected.size} selected` : `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`}</span></label>
      {bulk.map(column => <BulkSetter key={column.name} column={column} rows={rows} selected={selected} disabled={disabled} apply={(targets, value) => change(rows => rows.map(row => targets(row) ? { ...row, [column.name]: value } : row))} />)}
    </div>
    <ol className="ask-form-rows">{rows.map((row, index) => <TableRow key={row.id} columns={columns} row={row} fixed={given.get(row.id)} index={index} selected={selected.has(row.id)} errors={rowErrors.get(row.id) ?? none} disabled={disabled} update={update} select={select} remove={field.allowRemove ? remove : undefined} />)}</ol>
    {field.allowAdd && <CommandButton size="sm" disabled={disabled} onClick={add}>Add row</CommandButton>}
    {errors[name] && <p className="ask-form-error" role="alert">{fieldLabel(field)}: {errors[name]}</p>}
  </div>;
}

/** Counts per choice for one column, and setting it for unset, selected or all rows. */
function BulkSetter({ column, rows, selected, disabled, apply }: { column: FormColumn; rows: TableRowValue[]; selected: Set<string>; disabled: boolean; apply: (targets: (row: TableRowValue) => boolean, value: unknown) => void }) {
  const boolean = column.type === 'checkbox' || column.type === 'toggle';
  const choices = boolean ? [{ value: 'true', label: 'Checked' }, { value: 'false', label: 'Unchecked' }] : (column.options ?? []).map(option => ({ value: option.value, label: optionLabel(option) }));
  const [value, setValue] = useState(choices[0]?.value ?? '');
  const [target, setTarget] = useState<'unset' | 'selected' | 'all'>(boolean ? 'all' : 'unset');
  const counts = choices.map(choice => ({ ...choice, count: rows.filter(row => boolean ? String(row[column.name] === true) === choice.value : row[column.name] === choice.value).length }));
  const unset = boolean ? 0 : rows.filter(row => row[column.name] === null || row[column.name] === undefined).length;
  const label = fieldLabel(column);
  const run = () => {
    const next = boolean ? value === 'true' : value;
    apply(target === 'all' ? () => true : target === 'selected' ? row => selected.has(row.id) : row => row[column.name] === null || row[column.name] === undefined, next);
  };
  return <div className="ask-form-bulk" role="group" aria-label={`Set ${label}`}>
    <span className="ask-form-counts" aria-label={`${label} counts`}>{counts.map(choice => <span key={choice.value}>{choice.label} <Count>{choice.count}</Count></span>)}{!boolean && <span>Unset <Count tone={unset ? 'accent' : 'neutral'}>{unset}</Count></span>}</span>
    <span className="ask-form-bulk-controls">
      <Select size="sm" aria-label={`${label} value to set`} value={value} disabled={disabled} options={choices} onChange={event => setValue(event.target.value)} />
      <Select size="sm" aria-label={`Rows to set ${label} for`} value={target} disabled={disabled} onChange={event => setTarget(event.target.value as typeof target)}
        options={[...(boolean ? [] : [{ value: 'unset', label: `Unset rows (${unset})` }]), { value: 'selected', label: `Selected rows (${selected.size})` }, { value: 'all', label: `All rows (${rows.length})` }]} />
      <CommandButton size="sm" disabled={disabled || (target === 'selected' && !selected.size)} onClick={run}>Set {label}</CommandButton>
    </span>
  </div>;
}

export function AskForm({ request, session, available, questionRef, draftScope, drafts: provided, answer }: {
  request: QuestionRequest & { form: FormSpec }; session: string; available: boolean; questionRef: React.RefObject<HTMLElement | null>;
  draftScope?: ConversationScope; drafts?: DraftStore; answer: (response: QuestionResponse) => Promise<unknown>;
}) {
  const form = request.form, scope = draftScope ?? { machine: 'questionnaire', localId: session };
  const [drafts] = useState(() => { try { return provided ?? new DraftStore(window.localStorage); } catch { return undefined; } });
  const [restored] = useState(() => { try { const value = drafts?.read(scope, 'form', request.id)?.value; return value?.kind === 'form' ? value : undefined; } catch { return undefined; } });
  const [values, setValues] = useState<FormValues>(() => ({ ...initialValues(form), ...restored?.values }));
  const [delivery, setDelivery] = useState(restored?.delivery ?? 'draft');
  const [saveError, setSaveError] = useState('');
  const [attempt, setAttempt] = useState<string>();
  const [left, setLeft] = useState<Set<string>>(() => new Set());
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(false);
  const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const persist = (next: FormValues, state = delivery) => {
    try { if (!drafts) throw new Error('Storage unavailable'); drafts.save(scope, { kind: 'form', id: request.id, values: next, delivery: state }); setSaveError(''); return true; }
    catch (error) { setSaveError(draftStorageError(error)); return false; }
  };
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } persist(values); }, [values]); // eslint-disable-line react-hooks/exhaustive-deps
  const errors = useMemo(() => {
    if (attempt !== undefined) return formErrors(form, values, attempt);
    const found = formErrors(form, values, NO_ACTION);
    return Object.fromEntries(Object.entries(found).filter(([key]) => left.has(key.split(':')[0])));
  }, [form, values, attempt, left]);
  const held = delivery !== 'draft', locked = !available || sending || held;
  const setField = useCallback((name: string, value: unknown) => setValues(state => ({ ...state, [name]: value })), []);
  const tableChange = useMemo(() => new Map<string, (update: (rows: TableRowValue[]) => TableRowValue[]) => void>(), []);
  const changeTable = (name: string) => {
    if (!tableChange.has(name)) tableChange.set(name, update => setValues(state => ({ ...state, [name]: update(state[name] as TableRowValue[]) })));
    return tableChange.get(name)!;
  };
  async function send(action: string | null) {
    if (locked) return;
    if (action !== null) {
      setAttempt(action);
      const problems = Object.keys(formErrors(form, values, action)).length;
      if (problems) { setStatus(`${problems} ${problems === 1 ? 'field needs' : 'fields need'} attention.`); return; }
    }
    const response: QuestionResponse = action === null ? { id: request.id, cancelled: true, answers: [] } : { id: request.id, cancelled: false, answers: [], form: { action, values } };
    if (!persist(values, 'uncertain')) return;
    setDelivery('uncertain'); setSending(true); setStatus('Sending…');
    try {
      await answer(response); if (!alive.current) return;
      persist(values, 'acknowledged'); setDelivery('acknowledged'); setStatus(action === null ? 'Declined. Waiting for the agent.' : 'Sent. Waiting for the agent.');
    } catch (error) {
      if (!alive.current) return;
      // A 400 means the coordinator refused the values; nothing reached the agent.
      if ((error as { status?: number }).status === 400) { persist(values, 'draft'); setDelivery('draft'); setStatus(`Not sent: ${(error as Error).message}`); }
      else setStatus('Could not confirm delivery. Check the session before submitting again.');
    } finally { if (alive.current) setSending(false); }
  }
  const actions = [{ name: SUBMIT_ACTION, label: form.submitLabel || 'Submit', primary: true }, ...(form.actions ?? []).map(a => ({ name: a.name, label: a.label || a.name, primary: false }))];
  return <section className="questionnaire ask-form" ref={questionRef} aria-labelledby={`ask-form-${request.id}`}>
    <h2 id={`ask-form-${request.id}`}><InlineMarkdown text={form.title} /></h2>
    {form.intro && <div className="ask-form-intro"><SafeMarkdown text={form.intro} /></div>}
    <form className="ask-form-fields" noValidate onSubmit={event => { event.preventDefault(); void send(SUBMIT_ACTION); }}>
      {form.fields.map((field, index) => {
        if (field.type === 'section') return <div className="ask-form-section" key={index}>{field.label && <h3><InlineMarkdown text={field.label} /></h3>}{field.help && <SafeMarkdown text={field.help} />}</div>;
        if (field.type === 'markdown') return <div className="ask-form-markdown" key={index}>{field.label && <h3><InlineMarkdown text={field.label} /></h3>}{field.content && <SafeMarkdown text={field.content} />}</div>;
        if (field.type === 'table') return <TableBlock key={field.name} field={field} rows={values[field.name!] as TableRowValue[]} change={changeTable(field.name!)} errors={errors} disabled={locked} />;
        return <FieldBlock key={field.name} field={field} value={values[field.name!]} change={value => setField(field.name!, value)} error={errors[field.name!]} disabled={locked} leave={() => setLeft(state => state.has(field.name!) ? state : new Set(state).add(field.name!))} />;
      })}
      <div className="question-actions ask-form-actions">
        {actions.map(action => <CommandButton key={action.name} type={action.primary ? 'submit' : 'button'} variant={action.primary ? 'primary' : 'secondary'} disabled={locked} onClick={action.primary ? undefined : () => void send(action.name)}>{action.label}</CommandButton>)}
        <CommandButton variant="ghost" disabled={locked} onClick={() => void send(null)}>Decline</CommandButton>
      </div>
    </form>
    {saveError && <div className="warning" role="alert"><p>{saveError}</p><CommandButton size="sm" onClick={() => persist(values)}>Retry saving</CommandButton></div>}
    {delivery === 'uncertain' && !sending && <p className="warning">The answer may already have arrived. Nothing is resent automatically. <CommandButton size="sm" onClick={() => { if (persist(values, 'draft')) { setDelivery('draft'); setStatus(''); } }}>Allow a new submission</CommandButton></p>}
    <p role="status" className="notice">{status || (!available ? 'Disconnected. Reconnect to answer this form.' : '')}</p>
  </section>;
}
