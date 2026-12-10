import React from 'react';
import { CommandButton, CommandDialog, CommandTextarea, DialogActions } from './CommandControls.tsx';

/** A field that sends one message to the Dispatcher. It keeps the text itself, so typing never re-renders the dashboard behind it. */
export function DispatcherAsk({ ask, busy, close }: { ask: (text: string) => Promise<boolean>; busy: boolean; close: () => void }) {
  const [text, setText] = React.useState('');
  return <CommandDialog title="Ask the Dispatcher" size="sm" onClose={close}>
    <form className="dispatcher-ask" onSubmit={event => { event.preventDefault(); const message = text.trim(); if (message && !busy) void ask(message).then(sent => { if (sent) close(); }); }}>
      <CommandTextarea data-initial-focus aria-label="Message to the Dispatcher" rows={4} placeholder="Ask or tell the Dispatcher…" value={text} onChange={event => setText(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
      <DialogActions><small>Cmd/Ctrl+Enter sends</small><CommandButton type="submit" disabled={!text.trim() || busy}>Send</CommandButton></DialogActions>
    </form>
  </CommandDialog>;
}
