import React, { useEffect, useId, useRef, useState } from 'react';
import { ActionIcon } from './ActionIcon.tsx';
import { MAX_PINNED_MODELS, PINNED_MODELS_KEY, parseModelPreferences, readModelPreferences, type ModelPreferences } from './pinned-models.ts';

export function ModelChooser({ model, models, pinnedModels, onPinnedChange, disabled, onSelect, onOpenChange, note, placeholder = 'Choose model…' }: { model?: string; models: string[]; pinnedModels?: string[]; onPinnedChange?: (models: string[]) => Promise<void>; disabled: boolean; onSelect: (model: string) => void; onOpenChange?: (open: boolean) => void; note?: string; placeholder?: string }) {
  const id = useId(); const input = useRef<HTMLInputElement>(null); const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false); const [query, setQuery] = useState(''); const [active, setActive] = useState(0);
  const [prefs, setPrefs] = useState<ModelPreferences>(() => readModelPreferences() ?? { version: 1, tab: 'all', models: [] }); const [notice, setNotice] = useState(''); const [optimisticPins, setOptimisticPins] = useState<string[]>();
  // The coordinator owns the pinned list so every host shares it. Local storage remains a fallback for older coordinators.
  React.useEffect(() => { setOptimisticPins(previous => previous && pinnedModels && JSON.stringify(previous) === JSON.stringify(pinnedModels) ? undefined : previous); }, [pinnedModels]);
  const pinnedSource = optimisticPins ?? pinnedModels ?? prefs.models;
  const pinned = new Set(pinnedSource); const available = [...new Set([...(model ? [model] : []), ...models])].sort(); const availableSet = new Set(available); const pinnedList = pinnedSource.slice();
  const matching = (prefs.tab === 'pinned' ? pinnedList : available).filter(item => query.toLowerCase().trim().split(/\s+/).every(term => item.toLowerCase().includes(term)));
  const choices = matching.slice(0, 200); const index = Math.max(0, Math.min(active, choices.length - 1));
  function save(value: ModelPreferences) {
    setPrefs(value); setNotice('');
    try { window.localStorage.setItem(PINNED_MODELS_KEY, JSON.stringify(value)); } catch { setNotice('Model preferences could not be saved on this device.'); }
  }
  function tab(value: ModelPreferences['tab']) { save({ ...(readModelPreferences() ?? prefs), tab: value }); setActive(0); }
  function pin(item: string) {
    const latest = onPinnedChange ? pinnedList : readModelPreferences()?.models ?? pinnedList;
    const removing = latest.includes(item);
    const next = removing ? latest.filter(value => value !== item) : [...new Set([...latest, item])];
    if (next.length > MAX_PINNED_MODELS) { setNotice(`You can pin up to ${MAX_PINNED_MODELS} models.`); return; }
    if (onPinnedChange) {
      const previous = optimisticPins; setOptimisticPins(next);
      void onPinnedChange(next).catch(() => { setOptimisticPins(previous); setNotice('Pinned models could not be saved. Try again.'); });
    } else save({ ...(readModelPreferences() ?? prefs), tab: prefs.tab, models: next });
    if (removing && prefs.tab === 'pinned') input.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    const changed = (event: StorageEvent) => { if (event.key === PINNED_MODELS_KEY || event.key === null) { setPrefs(parseModelPreferences(event.newValue) ?? { version: 1, tab: 'all', models: [] }); setActive(0); } };
    window.addEventListener('storage', changed); return () => window.removeEventListener('storage', changed);
  }, []);
  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);
  useEffect(() => { setOpen(false); setQuery(''); setActive(0); }, [model, disabled]);
  useEffect(() => { if (open) list.current?.children[index]?.scrollIntoView?.({ block: 'nearest' }); }, [open, index, prefs.tab, query]);
  const choose = (value: string) => { setOpen(false); setQuery(''); if (value !== model) onSelect(value); };
  return <div className="model-chooser" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { setOpen(false); setQuery(''); } }} onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); setQuery(''); input.current?.focus({ preventScroll: true }); return; }
    if (open && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && (event.key === '[' || event.key === ']')) { event.preventDefault(); tab(event.key === '[' ? 'all' : 'pinned'); }
  }}>
    <input ref={input} aria-label="Model" aria-description={model ? `Current model: ${model}` : undefined} role="combobox" aria-expanded={open} aria-controls={`${id}-models-${prefs.tab}`} aria-autocomplete="list" aria-activedescendant={open && choices[index] ? `${id}-${prefs.tab}-${index}` : undefined} value={open ? query : model ?? ''} placeholder={open ? 'Search models…' : placeholder} title={model ?? 'Choose model'} disabled={disabled} autoComplete="off" onFocus={() => { if (!open) { setOpen(true); setQuery(''); setActive(0); } }} onClick={() => setOpen(true)} onChange={event => { setQuery(event.target.value); setOpen(true); setActive(0); }} onKeyDown={event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActive(open ? Math.max(0, Math.min(choices.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))) : 0); }
      else if (event.key === 'Enter' && open) { event.preventDefault(); const item = choices[index]; if (item && availableSet.has(item)) choose(item); }
    }} /><ActionIcon name="chevron-down" />
    {open && <div className="model-menu">
      <div className="model-tabs" role="tablist" aria-label="Model lists" onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault(); const next = event.key === 'Home' ? 'all' : event.key === 'End' ? 'pinned' : prefs.tab === 'all' ? 'pinned' : 'all'; tab(next); event.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus();
      }}>{(['all', 'pinned'] as const).map(value => <button key={value} type="button" role="tab" data-tab={value} id={`${id}-tab-${value}`} aria-selected={prefs.tab === value} aria-controls={`${id}-panel-${value}`} tabIndex={prefs.tab === value ? 0 : -1} onMouseDown={event => event.preventDefault()} onClick={() => tab(value)}>{value === 'all' ? 'All' : 'Pinned'} <span>{value === 'all' ? available.length : pinnedList.length}</span></button>)}</div>
      {note && <small className="model-note" role="status">{note}</small>}{notice && <small className="model-note" role="status">{notice}</small>}
      {(['all', 'pinned'] as const).map(value => <div key={value} role="tabpanel" id={`${id}-panel-${value}`} aria-labelledby={`${id}-tab-${value}`} hidden={prefs.tab !== value}>{prefs.tab === value && <>{choices.length ? <div className="model-results">
        <div ref={list} className="model-options" role="listbox" id={`${id}-models-${value}`} aria-label={value === 'pinned' ? 'Pinned models' : 'Available models'}>{choices.map((item, position) => { const usable = availableSet.has(item); return <button type="button" role="option" tabIndex={-1} id={`${id}-${value}-${position}`} key={item} style={{ gridRow: position + 1 }} aria-selected={item === model} aria-disabled={!usable || undefined} disabled={!usable} title={usable ? undefined : `${item} is unavailable on this host. Unpin it or choose another host.`} className={position === index ? 'active' : ''} onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActive(position)} onClick={() => { if (usable) choose(item); }}><span className="model-option-check">{item === model && <ActionIcon name="check" />}</span><strong>{item.slice(item.indexOf('/') + 1)}</strong><small>{item.slice(0, item.indexOf('/'))}{item === model ? ' · current' : ''}{usable ? '' : ' · unavailable on this host'}</small></button>; })}</div>
        <div className="model-pins" role="group" aria-label="Pin models">{choices.map((item, position) => <button key={item} type="button" className="model-pin" style={{ gridRow: position + 1 }} tabIndex={position === index ? 0 : -1} aria-label={`${pinned.has(item) ? 'Unpin' : 'Pin'} model ${item}`} aria-pressed={pinned.has(item)} title={pinned.has(item) ? 'Unpin model' : 'Pin model'} onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActive(position)} onClick={() => pin(item)}><ActionIcon name="favorite" /></button>)}</div>
      </div> : <p className="model-empty">{prefs.tab === 'pinned' && !pinnedList.length ? 'No pinned models yet. Use the stars in All.' : 'No matching models.'}</p>}{matching.length > choices.length && <small className="model-note">Showing {choices.length} of {matching.length} matches. Refine your search.</small>}</>}</div>)}
    </div>}
  </div>;
}
