import React from 'react';
import { Callout, CommandButton, CommandCheck, CommandDialog, CommandInput, DialogActions, Field, Select } from './CommandControls.tsx';
import { getWorkflow, listWorkflows } from './workflows.ts';
import { renderWorkflow, workflowHeader, type Workflow, type WorkflowSummary } from '../../../packages/protocol/src/workflows.ts';

/** Composer slash entries: typing /wf: lists the session's workflows. Loads the list when the draft starts with a slash. */
export function useWorkflowCommands(session: string, active: boolean) {
  const [items, setItems] = React.useState<WorkflowSummary[]>([]);
  React.useEffect(() => {
    if (!active) return; let live = true;
    listWorkflows(session).then(list => { if (live) setItems(list.filter(item => item.enabled && !item.shadowed)); }, () => {});
    return () => { live = false; };
  }, [session, active]);
  return React.useMemo(() => ({ items, commands: items.map(item => ({ name: `wf:${item.name}`, description: item.description.slice(0, 96), source: 'prompt' as const })) }), [items]);
}

/** Opens one workflow: one without parameters is inserted directly, otherwise its parameter form is shown. */
export function WorkflowRunner({ id, close, insert }: { id: string; close: () => void; insert: (text: string) => void }) {
  const [workflow, setWorkflow] = React.useState<Workflow>(); const [error, setError] = React.useState('');
  React.useEffect(() => {
    let live = true;
    getWorkflow(id).then(item => {
      if (!live) return;
      if (!item.parameters.length) { close(); insert(`${workflowHeader(item)}\n\n${renderWorkflow(item.body, [], {}).text}`); } else setWorkflow(item);
    }, reason => { if (live) setError(reason instanceof Error ? reason.message : 'The workflow could not be loaded.'); });
    return () => { live = false; };
  }, [id]);
  if (!workflow && !error) return null;
  return <CommandDialog title={workflow ? `Workflow ${workflow.name}` : 'Workflow'} size="md" className="workflow-picker" onClose={close}>
    {error && <Callout tone="danger">{error}</Callout>}
    {workflow && <WorkflowForm workflow={workflow} back={close} insert={text => { close(); insert(text); }} />}
  </CommandDialog>;
}

function WorkflowForm({ workflow, back, insert }: { workflow: Workflow; back: () => void; insert: (text: string) => void }) {
  const [values, setValues] = React.useState<Record<string, string>>(() => Object.fromEntries(workflow.parameters.map(item => [item.name, item.default ?? (item.type === 'boolean' ? 'false' : '')])));
  const result = renderWorkflow(workflow.body, workflow.parameters, values);
  const blocked = result.missing.length > 0 || result.errors.length > 0;
  const set = (name: string, value: string) => setValues(previous => ({ ...previous, [name]: value }));
  return <form className="dialog-stack workflow-form" onSubmit={event => { event.preventDefault(); if (!blocked) insert(`${workflowHeader(workflow)}\n\n${result.text}`); }}>
    <p className="dialog-copy">{workflow.description}</p>
    {workflow.parameters.map((item, index) => <Field key={item.name} label={`${item.name}${item.required ? ' (required)' : ''}`} hint={item.description}>
      {item.type === 'enum' ? <Select aria-label={item.name} value={values[item.name] ?? ''} placeholder="Choose" options={[...(item.required ? [] : [{ value: '', label: 'None' }]), ...(item.values ?? []).map(value => ({ value, label: value }))]} onChange={event => set(item.name, event.target.value)} />
        : item.type === 'boolean' ? <span className="workflow-check"><CommandCheck aria-label={item.name} checked={values[item.name] === 'true'} onChange={event => set(item.name, event.target.checked ? 'true' : 'false')} />{values[item.name] === 'true' ? 'Yes' : 'No'}</span>
        : <CommandInput value={values[item.name] ?? ''} required={item.required} maxLength={2000} spellCheck={item.type !== 'path'} data-kind={item.type} placeholder={item.type === 'path' ? '/path/or/~/path' : ''} onChange={event => set(item.name, event.target.value)} {...(index === 0 ? { 'data-initial-focus': true } : {})} />}
    </Field>)}
    {result.errors.length > 0 && <Callout tone="warn">{result.errors.join(' ')}</Callout>}
    <Field label="Preview"><pre className="workflow-preview">{workflowHeader(workflow)}{'\n\n'}{result.text}</pre></Field>
    <DialogActions><CommandButton variant="ghost" onClick={back}>Back</CommandButton><CommandButton type="submit" variant="primary" disabled={blocked} title={result.missing.length ? `Fill in ${result.missing.join(', ')}` : undefined}>Insert into message</CommandButton></DialogActions>
  </form>;
}
