import React from 'react';
import { CommandButton, CommandDialog, CommandInput } from './CommandControls.tsx';

export function RenameSession({ title, save, close }: { title: string; save: (name: string) => Promise<void>; close: () => void }) {
  const [value, setValue] = React.useState(title);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const name = value.trim();
  return <CommandDialog title="Rename session" onClose={() => { if (!busy) close(); }}>
    <form className="rename-session" onSubmit={async event => {
      event.preventDefault();
      if (busy || !name) return;
      if (name === title) { close(); return; }
      setBusy(true); setError('');
      try { await save(name); close(); }
      catch (reason) { setBusy(false); setError((reason as Error).message || 'Could not save the session name.'); }
    }}>
      <CommandInput data-initial-focus aria-label="Session name" autoComplete="off" enterKeyHint="done" maxLength={120} value={value} readOnly={busy} onFocus={event => event.currentTarget.select()} onChange={event => setValue(event.target.value)} />
      {error && <p role="alert">{error}</p>}
      <div className="command-bar"><CommandButton disabled={busy} onClick={close}>Cancel</CommandButton><CommandButton type="submit" variant="primary" disabled={busy || !name}>{busy ? 'Saving…' : 'Save'}</CommandButton></div>
    </form>
  </CommandDialog>;
}
