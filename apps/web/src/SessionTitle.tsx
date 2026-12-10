import React from 'react';
import { ActionIcon } from './ActionIcon.tsx';
import { WorkspaceTabbedHeader } from './WorkspaceTiles.tsx';
export function SessionTitle({ title, disabled, busy, rename }: { title: string; disabled: boolean; busy: boolean; rename: (name: string) => Promise<boolean> }) {
  const compact = React.useContext(WorkspaceTabbedHeader);
  const [editing, setEditing] = React.useState(false); const [choice, setChoice] = React.useState(title); const [pending, setPending] = React.useState(false);
  const field = React.useRef<HTMLInputElement>(null); const trigger = React.useRef<HTMLButtonElement>(null); const saving = React.useRef(false); const cancelled = React.useRef(false); const restore = React.useRef(false); const alive = React.useRef(true);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  React.useLayoutEffect(() => { if (editing) { field.current?.focus({ preventScroll: true }); field.current?.select(); } else if (restore.current) { restore.current = false; trigger.current?.focus({ preventScroll: true }); } }, [editing]);
  async function save(focus: boolean) {
    if (saving.current || cancelled.current || disabled || busy) return;
    const name = choice.trim();
    if (!name || name === title) { restore.current = focus; setEditing(false); return; }
    saving.current = true; setPending(true);
    try { const saved = await rename(name); if (saved && alive.current) { restore.current = focus && (document.activeElement === field.current || document.activeElement === document.body); setEditing(false); } }
    finally { saving.current = false; if (alive.current) setPending(false); }
  }
  if (!editing) return <button ref={trigger} type="button" className="nav-session-name" data-compact={compact || undefined} aria-label="Rename session" title={`Rename session: ${title}`} disabled={disabled || busy} onClick={() => { cancelled.current = false; setChoice(title); setEditing(true); }}>{compact ? <ActionIcon name="rename" /> : title}</button>;
  return <form className="inline-session-name" aria-label="Rename session" onSubmit={event => { event.preventDefault(); void save(true); }}><input ref={field} aria-label="Session name" title="Enter to save; Escape to cancel" autoComplete="off" enterKeyHint="done" maxLength={120} value={choice} readOnly={disabled || busy || pending} aria-busy={pending} onChange={event => setChoice(event.target.value)} onBlur={() => { void save(false); }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); void save(true); } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (saving.current) return; cancelled.current = true; restore.current = true; setEditing(false); } }} /></form>;
}
