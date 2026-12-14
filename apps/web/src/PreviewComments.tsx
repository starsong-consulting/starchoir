import React from 'react';
import { CommandButton, IconButton } from './CommandControls.tsx';

type Comments = Map<string, string>;
type Batch = { open: boolean; comments: Comments };
type Target = { key: string; name: string; send: (comments: Comments) => string };
const Context = React.createContext<{
  target: (session: string) => Target | undefined;
  batches: Map<string, Batch>;
  update: (key: string, batch: Batch) => void;
} | null>(null);

// Keep edits outside individual previews: stepping through files replaces the window's contents.
export function PreviewComments({ target, children }: React.PropsWithChildren<{ target: (session: string) => Target | undefined }>) {
  const [batches, setBatches] = React.useState(new Map<string, Batch>());
  function update(key: string, batch: Batch) {
    setBatches(previous => {
      const next = new Map(previous);
      if (batch.open || batch.comments.size) next.set(key, batch); else next.delete(key);
      return next;
    });
  }
  return <Context.Provider value={{ target, batches, update }}>{children}</Context.Provider>;
}

export function usePreviewComments(session?: string, path?: string) {
  const context = React.useContext(Context);
  const target = session && context?.target(session);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const [error, setError] = React.useState('');
  const [review, setReview] = React.useState(false);
  if (!context || !target || !path) return;
  const { key, name, send } = target;
  const { open, comments } = context.batches.get(key) ?? { open: false, comments: new Map<string, string>() };
  const entries = [...comments].filter(([, text]) => text.trim());
  const count = entries.length;
  const others = [...comments].filter(([file]) => file !== path);
  const update = (open: boolean, next = comments) => { setError(''); context.update(key, { open, comments: next }); };
  const edit = (file: string, text: string) => {
    const next = new Map(comments);
    if (text) next.set(file, text); else next.delete(file);
    update(true, next);
  };
  const submit = () => {
    if (!count) return;
    const problem = send(new Map(entries));
    if (problem) { setError(problem); return; }
    update(false, new Map()); setReview(false);
  };
  return {
    button: <IconButton icon="reply" size="sm" label="Reply" title="Comment on this file" count={count || undefined} aria-expanded={open} onClick={() => {
      update(!open); if (!open) requestAnimationFrame(() => field.current?.focus());
    }} />,
    editor: open && <div className="preview-comments" role="group" aria-label="File comments" onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); update(false); }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); if (!event.repeat) submit(); }
    }}>
      <textarea ref={field} aria-label={`Comment on ${path}`} placeholder={`Comment on ${path.split('/').at(-1)}…`} rows={2} value={comments.get(path) ?? ''} onChange={event => edit(path, event.target.value)} />
      {review && others.length > 0 && <div className="preview-comment-review">{others.map(([file, text]) => <label key={file}><span title={file}>{file}</span><textarea rows={2} value={text} onChange={event => edit(file, event.target.value)} /></label>)}</div>}
      {error && <span role="alert">{error}</span>}
      <div className="preview-comment-actions">
        <small title={`Send to ${name}`}>To: {name}</small>
        {others.length > 0 && <CommandButton size="sm" variant="ghost" aria-expanded={review} onClick={() => setReview(!review)}>{review ? 'Hide others' : 'Review others'}</CommandButton>}
        <CommandButton size="sm" variant="primary" disabled={!count} title="Send all comments for this session (Ctrl/Cmd+Enter)" onClick={submit}>Send {count || ''} {count === 1 ? 'comment' : 'comments'}</CommandButton>
      </div>
    </div>,
  };
}
