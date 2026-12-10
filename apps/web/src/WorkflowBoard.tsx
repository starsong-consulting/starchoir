import React from 'react';
import { ActionIcon } from './ActionIcon.tsx';
import { CommandButton, CommandDialog, CommandInput, Callout, DialogCopy } from './CommandControls.tsx';

export function brettoBoardUrl(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    if (url.origin !== 'https://bretto.org' || url.username || url.password || url.search || url.hash || !/^\/[A-Za-z0-9_-]+\/boards\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) return;
    return `https://bretto.org${url.pathname.replace(/\/$/, '')}`;
  } catch { return; }
}

export function WorkflowBoard({ machine, localId }: { machine: string; localId: string }) {
  const storageKey = `starchoir/bretto/${encodeURIComponent(machine)}/${encodeURIComponent(localId)}`;
  const [open, setOpen] = React.useState(false); const [url, setUrl] = React.useState(() => { try { return brettoBoardUrl(localStorage.getItem(storageKey) ?? '') ?? ''; } catch { return ''; } });
  const [draft, setDraft] = React.useState(url); const [error, setError] = React.useState(''); const trigger = React.useRef<HTMLButtonElement>(null);
  function save(event: React.FormEvent) { event.preventDefault(); const value = brettoBoardUrl(draft); if (!value) { setError('Enter a board URL from https://bretto.org.'); return; } try { localStorage.setItem(storageKey, value); } catch { setError('Unable to save this board in this browser.'); return; } setUrl(value); setDraft(value); setError(''); }
  function remove() { try { localStorage.removeItem(storageKey); } catch { setError('Unable to remove the saved board.'); return; } setUrl(''); setDraft(''); setError(''); }
  return <><button ref={trigger} type="button" className="sheet-action" aria-haspopup="dialog" aria-expanded={open} title="Open this conversation’s Bretto workflow" onClick={() => setOpen(true)}><ActionIcon name="workflow" /><span>Workflow</span></button>
    {open && <CommandDialog title="Workflow board" size="lg" className="workflow-dialog" returnFocus={trigger} onClose={() => setOpen(false)}>
      <form className="workflow-form" onSubmit={save}><label>Bretto board URL<CommandInput type="url" value={draft} onChange={event => setDraft(event.target.value)} placeholder="https://bretto.org/workspace/boards/board" /></label><CommandButton type="submit" variant="primary">Save board</CommandButton>{url && <CommandButton onClick={remove}>Remove</CommandButton>}</form>
      {error && <Callout tone="danger">{error}</Callout>}
      {url ? <><DialogCopy>Sign in to Bretto to view this board. If your browser blocks embedded sign-in, <a href={url} target="_blank" rel="noopener noreferrer">open it in Bretto</a>.</DialogCopy><iframe title="Bretto workflow board" src={`${url}?embed=1`} sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-storage-access-by-user-activation" referrerPolicy="no-referrer" /></> : <DialogCopy>Paste a Bretto board URL to associate it with this conversation.</DialogCopy>}
    </CommandDialog>}</>;
}
