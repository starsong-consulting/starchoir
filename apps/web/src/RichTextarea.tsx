import React from 'react';
import { FileContext } from './FileAttachment.tsx';
import { clipboardImages } from './clipboard.ts';
import { uploadFile } from './files.ts';
import { clipboardMarkdown, quotePaste } from './rich-paste.ts';
import { useSessionMentionInput } from './SessionMentionInput.tsx';
import { IconButton } from './CommandControls.tsx';
import { SafeMarkdown } from './SafeMarkdown.tsx';

const IMAGE = /\.(?:png|jpe?g|gif|webp|svg|avif|bmp)$/i;

/**
 * A text field for answers and notes with the composer's input features: session mentions, Markdown from rich
 * pastes, files pasted, dropped or attached as uploaded links, and a Markdown preview. `value` is the raw text,
 * mentions included.
 */
export function RichTextarea({ value, onChange, disabled, placeholder, 'aria-label': label, id, onSubmit, actions, autoFocus, required, fieldRef, onFocus, rows }: {
  value: string; onChange: (value: string) => void; disabled?: boolean; placeholder?: string; 'aria-label'?: string; id?: string;
  /** Cmd/Ctrl+Enter calls it, as in the session composer. */
  onSubmit?: () => void;
  /** Buttons after attach and preview, such as Send. */
  actions?: React.ReactNode;
  autoFocus?: boolean; required?: boolean; fieldRef?: React.Ref<HTMLTextAreaElement>;
  onFocus?: (field: HTMLTextAreaElement) => void; rows?: number;
}) {
  const input = React.useRef<HTMLTextAreaElement>(null);
  const files = React.useContext(FileContext);
  const mentions = useSessionMentionInput(input, value, onChange, disabled, true);
  const latest = React.useRef(value); latest.current = value;
  const picker = React.useRef<HTMLInputElement>(null);
  const [preview, setPreview] = React.useState(false);
  const [uploading, setUploading] = React.useState(0);
  const [problem, setProblem] = React.useState('');
  const canUpload = !!files?.available && !disabled;

  function insert(text: string) {
    const field = input.current, at = field?.selectionEnd ?? mentions.projection.text.length, start = field?.selectionStart ?? at;
    if (mentions.projection.spans.length) { mentions.replace(start, at, text); return; }
    const current = latest.current;
    onChange(current.slice(0, start) + text + current.slice(at));
  }
  async function upload(list: File[]) {
    if (!list.length) return;
    if (!files?.available) { setProblem(files?.unavailableReason ?? 'File sharing is not available for this session.'); return; }
    setProblem('');
    for (const file of list) {
      setUploading(count => count + 1);
      try {
        const result = await uploadFile(files.session, file, () => {});
        const name = result.name ?? file.name;
        insert(`${IMAGE.test(name) ? '!' : ''}[${name.replace(/[[\]]/g, '')}](<${result.path}>) `);
      } catch (error) { setProblem(error instanceof Error ? error.message : 'Upload failed.'); }
      finally { setUploading(count => count - 1); }
    }
  }

  React.useImperativeHandle(fieldRef, () => input.current!, []);
  return <div className="rich-textarea" data-preview={preview || undefined}>
    {mentions.suggestions}
    <div className="rich-textarea-box">
    <div className="rich-textarea-field">{mentions.decoration}
      <textarea ref={input} {...mentions.fieldProps} onFocus={event => { mentions.fieldProps.onFocus(event); onFocus?.(event.currentTarget); }} rows={rows} id={id} aria-label={label} placeholder={placeholder} disabled={disabled} required={required} data-initial-focus={autoFocus || undefined} value={mentions.projection.text}
        onCopy={event => mentions.copy(event)} onCut={event => mentions.copy(event, true)} onBlur={() => mentions.blur()}
        onKeyDown={event => {
          if (mentions.keyDown(event)) { event.preventDefault(); event.stopPropagation(); return; }
          if (onSubmit && event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); onSubmit(); }
        }}
        onPaste={event => {
          const images = clipboardImages(event.clipboardData);
          if (images.length && canUpload) { event.preventDefault(); void upload(images); return; }
          const target = event.currentTarget;
          const rich = clipboardMarkdown(event.clipboardData?.getData?.('text/html') ?? '', target.ownerDocument);
          const markdown = quotePaste(target.value, target.selectionStart, rich ?? event.clipboardData.getData('text/plain')) ?? rich;
          if (!markdown) return;
          event.preventDefault(); insert(markdown);
        }}
        onDragOver={event => { if (canUpload && event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
        onDrop={event => { if (!canUpload || !event.dataTransfer.files.length) return; event.preventDefault(); void upload([...event.dataTransfer.files]); }} />
    </div>
    <div className="rich-textarea-tools">
      {uploading > 0 && <small role="status">Uploading {uploading}…</small>}
      {problem && <small className="rich-textarea-problem" role="alert">{problem}</small>}
      <span className="rich-textarea-actions">
      {files && <><IconButton icon="attach" size="sm" label="Attach files" disabled={!canUpload || uploading > 0} title={canUpload ? 'Attach files' : files.unavailableReason ?? 'File sharing is not available for this session.'} onClick={() => picker.current?.click()} />
        <input ref={picker} type="file" multiple hidden onChange={event => { const list = [...(event.currentTarget.files ?? [])]; event.currentTarget.value = ''; void upload(list); }} /></>}
      <IconButton icon="markdown" size="sm" label="Preview Markdown" pressed={preview} disabled={!value.trim()} onClick={() => setPreview(open => !open)} />
      {actions}
      </span>
    </div>
    </div>
    {preview && value.trim() && <div className="rich-textarea-preview"><SafeMarkdown text={value} /></div>}
  </div>;
}
