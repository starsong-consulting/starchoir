import React from 'react';
import { CommandButton, CommandDialog } from './CommandControls.tsx';
import { FileContext } from './FileAttachment.tsx';
import { RichTextarea } from './RichTextarea.tsx';

type Files = React.ContextType<typeof FileContext>;

/**
 * A composer that sends one message to the Dispatcher. It keeps the text itself, so typing never re-renders the dashboard behind it.
 * `files` is the running Dispatcher's upload target; before it runs, attaching explains why it is unavailable.
 */
export function DispatcherAsk({ ask, busy, close, files, initialText = '' }: { ask: (text: string) => Promise<boolean>; busy: boolean; close: () => void; files: Files; initialText?: string }) {
  const [text, setText] = React.useState(initialText);
  const submit = () => { const message = text.trim(); if (message && !busy) void ask(message).then(sent => { if (sent) close(); }); };
  return <CommandDialog title="Ask the Dispatcher" size="md" onClose={close}>
    <form className="dispatcher-ask" onSubmit={event => { event.preventDefault(); submit(); }}>
      <FileContext.Provider value={files}>
        <RichTextarea autoFocus aria-label="Message to the Dispatcher" placeholder="Ask or tell the Dispatcher… (Cmd/Ctrl+Enter sends)" value={text} onChange={setText} onSubmit={submit}
          actions={<CommandButton type="submit" variant="primary" size="sm" disabled={!text.trim() || busy}>Send</CommandButton>} />
      </FileContext.Provider>
    </form>
  </CommandDialog>;
}
