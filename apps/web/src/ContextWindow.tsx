import React, { useState } from 'react';
import type { Summary } from '../../../packages/protocol/src/index.ts';
import { ContextUsage } from './ContextUsage.tsx';
import { CommandButton, Field, Select } from './CommandControls.tsx';

export function ContextWindow({ summary, confirmed, disabled, harness, onModel, onBudget }: {
  summary: Summary; confirmed: boolean; disabled: boolean; harness: string;
  onModel(model: string): void; onBudget(model: string, tokens: number | null): void;
}) {
  const { context, contextSettings: settings, model } = summary;
  const [previous, setPrevious] = useState<string>();
  const meter = <ContextUsage usage={context} confirmed={confirmed} />;
  return <details className="context-window" onKeyDown={event => {
    if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); event.stopPropagation(); }
  }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) event.currentTarget.open = false; }}>
    <summary aria-label="Context window details">{meter}</summary>
    <section aria-label="Context window"><strong>{model ?? harness}</strong>
      <div>Last reported window: {context ? `${context.contextWindow.toLocaleString()} tokens` : 'unknown'}</div>
      {settings?.kind === 'resume' && model ? <>
        <Field label="Budget for this thread"><Select aria-label="Context budget" disabled={disabled} value={String(settings.requested ?? '')} onChange={e => onBudget(model, e.target.value ? Number(e.target.value) : null)}
          options={[{ value: '', label: 'Use Codex default (no override)' }, ...[settings.standard, settings.maximum].map(n => ({ value: String(n), label: `${n.toLocaleString()} tokens` }))]} /></Field>
        <p>Applies on next resume. Codex reports the effective window on use; it can reserve part of the budget.</p>
        {settings.submitted !== null && <p>Submitted on this resume: {settings.submitted.toLocaleString()}. Reset and resume before switching models.</p>}
      </> : settings?.kind === 'pi' && model ? <>
        <Field label="Pi context budget"><Select aria-label="Context budget" disabled={disabled || summary.state !== 'idle' || summary.pending} value={String(settings.requested ?? '')} onChange={e => onBudget(model, e.target.value ? Number(e.target.value) : null)}
          options={[
            { value: '', label: 'Auto' },
            { value: String(settings.standard), label: `Standard (${settings.standard.toLocaleString()} tokens)` },
            { value: String(settings.maximum), label: `Maximum (${settings.maximum.toLocaleString()} tokens)` },
          ]} /></Field>
        <p>{summary.state !== 'idle' || summary.pending ? 'Change the budget when this session is idle. ' : ''}Auto uses Pi's default. Pi reserves room for compaction. The Codex catalog lists the maximum; the provider may enforce a smaller limit.</p>
      </> : <p>{harness} did not report a selectable context budget for this model.</p>}
      {(settings?.kind === 'models' || settings?.kind === 'pi') && settings.choices.length > 0 && <>
        <Field label="Switch model for this conversation"><Select aria-label="Models by context window" disabled={disabled} value="" placeholder="Choose a provider model…" onChange={e => { setPrevious(model); onModel(e.target.value); }}
          options={settings.choices.map(choice => ({ value: choice.model, label: choice.model, hint: `${choice.capacity.toLocaleString()} tokens` }))} /></Field>
        {previous && previous !== model && settings.choices.some(c => c.model === previous) && <CommandButton size="sm" disabled={disabled} onClick={() => onModel(previous)}>Restore {previous}</CommandButton>}
      </>}
    </section>
  </details>;
}
