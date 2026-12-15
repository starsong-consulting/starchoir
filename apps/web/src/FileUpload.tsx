import React from 'react';
import { createPortal } from 'react-dom';
import { ActionIcon } from './ActionIcon.tsx';
import { FileContext, FileLink } from './FileAttachment.tsx';
import { fileApi } from './files.ts';
import { imageTypeFromName, pastedImageFile, readClipboardImages } from './clipboard.ts';
import { buttonOnlyComposer } from './composerKeyboard.ts';
import { droppedFiles, type FileTransfer } from './file-drop.ts';
import { LEGACY_MAX_FILE_BYTES, validUploadName } from '../../../packages/protocol/src/files.ts';
import { LocalFilePreview } from './LocalFilePreview.tsx';
import { LocalFileDialog } from './ImagePreview.tsx';
import { PersistentFilePreview } from './FilePreviewDialog.tsx';
import { newUploads, type UploadAttachment } from './upload-draft.ts';
import { startUpload, type UploadSource } from './background-uploads.ts';
import { resizeUpload } from './resize-upload.ts';
export interface FileUploadHandle { paste: (files: File[]) => void; drop: (data: FileTransfer) => void; discard: (id: string) => void; handoff: (ids: string[]) => Map<string, UploadSource>; }
interface Props {
  session: string; available: boolean; resumable?: boolean; multipart?: boolean; largeFiles?: boolean; attachments?: UploadAttachment[];
  onAdd?: (files: File[]) => UploadAttachment[]; onChange?: (attachment: UploadAttachment) => void; onRemove?: (id: string) => void;
  onAnchor?: (item: UploadAttachment) => void;
  onUploaded?: (path: string, name: string, file: File) => void; onBusyChange?: (busy: boolean) => void;
  unavailableReason?: string; onEnable?: () => Promise<boolean>; ref?: React.Ref<FileUploadHandle>;
  /** The element of this composer that shows the attachment rows. */
  rowsTarget?: string;
}
interface State { phase: 'queued' | 'uploading' | 'paused' | 'failed' | 'ready'; progress: number; error?: string; }
export function FileUpload({ session, available, resumable = false, multipart = false, largeFiles = false, attachments, onAdd, onChange, onRemove, onAnchor, onUploaded, onBusyChange, rowsTarget = 'composer-attachments', unavailableReason = 'Reconnect or reload Pi with content sharing enabled to attach files.', onEnable, ref }: Props) {
  const [own, setOwn] = React.useState<UploadAttachment[]>([]); const items = attachments ?? own;
  const current = React.useRef(items); current.current = items;
  const files = React.useRef(new Map<string, File>()); const hashes = React.useRef(new WeakMap<File, string>()); const resize = React.useRef(new Set<string>());
  const queue = React.useRef<string[]>([]); const active = React.useRef<ReturnType<typeof startUpload> | undefined>(undefined); const draining = React.useRef(false); const generation = React.useRef(0);
  const [states, setStates] = React.useState<Record<string, State>>({}); const [busy, setBusy] = React.useState(false); const [notice, setNotice] = React.useState(''); const [issues, setIssues] = React.useState<string[]>([]); const [enabling, setEnabling] = React.useState(false); const [preview, setPreview] = React.useState<{ file: File; label: string }>();
  const picker = React.useRef<HTMLInputElement>(null); const picking = React.useRef<string | undefined>(undefined); const cancelled = React.useRef(new Set<string>()); const handedOff = React.useRef(new Set<string>()); const id = React.useId();
  const callbacks = React.useRef({ onChange, onRemove, onUploaded, onBusyChange, available }); callbacks.current = { onChange, onRemove, onUploaded, onBusyChange, available };
  function issue(message: string) { setIssues(previous => [...previous.slice(-9), message]); }
  function state(key: string, value: State) { setStates(previous => ({ ...previous, [key]: value })); }
  function patch(key: string, changes: Partial<UploadAttachment>) {
    const prior = current.current.find(item => item.id === key); if (!prior) return;
    const next = { ...prior, ...changes }; current.current = current.current.map(item => item.id === key ? next : item);
    if (callbacks.current.onChange) callbacks.current.onChange(next); else setOwn(current.current);
  }
  function notify(value: boolean) { setBusy(value); callbacks.current.onBusyChange?.(value); }
  async function drain() {
    if (draining.current || !queue.current.length) return;
    const version = generation.current; draining.current = true; notify(true);
    while (generation.current === version && queue.current.length) {
      if (!callbacks.current.available) { for (const key of queue.current) state(key, { phase: 'paused', progress: 0 }); queue.current = []; setNotice(unavailableReason); break; }
      const key = queue.current[0]; let item = current.current.find(item => item.id === key); let file = files.current.get(key);
      if (!item || item.path || !file) { queue.current.shift(); continue; }
      if (resize.current.delete(key) && item.offset === 0 && !item.digest) {
        const original = file; const prepared = await resizeUpload(original);
        if (generation.current !== version) return;
        if (queue.current[0] !== key || files.current.get(key) !== original || handedOff.current.has(key)) continue;
        item = current.current.find(row => row.id === key);
        if (!item || item.path || item.offset !== 0 || item.digest) continue;
        if (prepared !== original) { files.current.set(key, prepared); patch(key, { size: prepared.size, type: prepared.type, lastModified: prepared.lastModified }); file = prepared; item = current.current.find(row => row.id === key)!; }
      }
      queue.current.shift();
      state(key, { phase: 'uploading', progress: item.size ? item.offset / item.size : 0 });
      const job = startUpload(session, item, file, hashes.current.get(file), multipart, (changes, progress) => {
        if (changes.digest) hashes.current.set(file, changes.digest);
        if (changes.digest || changes.offset !== undefined) patch(key, changes);
        if (progress !== undefined) state(key, { phase: 'uploading', progress });
      });
      active.current = job; const { controller } = job;
      try {
        const result = await job.done;
        if (!controller.signal.aborted && generation.current === version && current.current.some(item => item.id === key)) {
          patch(key, result); state(key, { phase: 'ready', progress: 1 }); callbacks.current.onUploaded?.(result.path, file.name, file);
        }
      } catch (error) { if (generation.current === version && !controller.signal.aborted) state(key, { phase: 'failed', progress: item.size ? (current.current.find(row => row.id === key)?.offset ?? 0) / item.size : 0, error: `${item.name}: ${(error as Error).message}` }); }
      finally { if (active.current?.controller === controller) active.current = undefined; }
    }
    if (generation.current !== version) return;
    draining.current = false; notify(false);
  }
  function enqueue(incoming: File[], resume?: string, prepareImages = false) {
    if (!incoming.length) return;
    if (!available) { setNotice(unavailableReason); return; }
    const limit = largeFiles ? Infinity : LEGACY_MAX_FILE_BYTES;
    const valid = incoming.map(file => {
      const type = !file.type && imageTypeFromName(file.name);
      return type ? new File([file], file.name, { type, lastModified: file.lastModified }) : file;
    }).filter(file => { const okay = file.size <= limit && validUploadName(file.name); if (!okay) issue(`${file.name}: ${validUploadName(file.name) ? 'Files must be 20 MiB or smaller for this session.' : 'Unsupported filename.'} This file was not uploaded.`); return okay; });
    if (resume) {
      const item = current.current.find(item => item.id === resume); const file = valid[0];
      if (!item || valid.length !== 1 || !file || file.name !== item.name || file.size !== item.size) { issue('Choose the original file with the same name and size to resume this attachment.'); return; }
      handedOff.current.delete(item.id); files.current.set(item.id, file); queue.current.push(item.id); state(item.id, { phase: 'queued', progress: item.size ? item.offset / item.size : 0 }); void drain(); return;
    }
    const accepted = valid.slice(0, Math.max(0, 100 - current.current.length)); if (accepted.length !== valid.length) issue('The upload queue holds 100 files. Remove attachments before adding more.'); if (!accepted.length) return;
    const added = onAdd ? onAdd(accepted) : newUploads('', current.current, accepted); if (!added.length) return;
    current.current = [...current.current, ...added.filter(item => !current.current.some(row => row.id === item.id))]; if (!onAdd) setOwn(current.current);
    added.forEach((item, index) => { files.current.set(item.id, accepted[index]); if (prepareImages) resize.current.add(item.id); queue.current.push(item.id); state(item.id, { phase: 'queued', progress: 0 }); }); setNotice(''); void drain();
  }
  async function recover(incoming: File[], resume: string) {
    const version = generation.current;
    const file = await resizeUpload(incoming[0]);
    if (version === generation.current) enqueue([file], resume);
  }
  function pause() {
    for (const key of [...queue.current, ...(active.current ? [active.current.id] : [])]) { const item = current.current.find(item => item.id === key); state(key, { phase: 'paused', progress: item?.size ? item.offset / item.size : 0 }); }
    queue.current = []; active.current?.controller.abort(); setNotice('Uploads paused. Resume them here; no message was sent.');
  }
  function discard(item: UploadAttachment) {
    queue.current = queue.current.filter(key => key !== item.id); if (active.current?.id === item.id) active.current.controller.abort(); files.current.delete(item.id);
    const transferred = handedOff.current.delete(item.id);
    if (!transferred && resumable && !item.path && available && !cancelled.current.has(item.uploadId)) { cancelled.current.add(item.uploadId); setTimeout(() => { void fileApi(session, { kind: 'upload_cancel', id: item.uploadId }).catch(() => {}); }, 0); }
  }
  function remove(item: UploadAttachment) { discard(item); current.current = current.current.filter(row => row.id !== item.id); if (onRemove) onRemove(item.id); else setOwn(current.current); }
  function retry(item: UploadAttachment, restart = false) {
    if (!available || queue.current.includes(item.id) || active.current?.id === item.id) return;
    if (restart || !resumable) patch(item.id, { uploadId: crypto.randomUUID(), offset: 0, digest: undefined });
    if (!files.current.has(item.id)) { choose(item.id); return; }
    state(item.id, { phase: 'queued', progress: 0 }); queue.current.push(item.id); setNotice(''); void drain();
  }
  function choose(resume?: string) {
    if (!available) { setNotice(unavailableReason); return; }
    picking.current = resume;
    try { if (typeof picker.current?.showPicker === 'function') picker.current.showPicker(); else picker.current?.click(); }
    catch { try { picker.current?.click(); } catch { setNotice('The file picker could not open. Check browser permissions and try again.'); } }
  }
  React.useImperativeHandle(ref, () => ({ handoff(ids) {
    const chosen = new Set(ids); const result = new Map<string, UploadSource>();
    queue.current = queue.current.filter(id => !chosen.has(id));
    for (const id of chosen) {
      const file = files.current.get(id); const running = active.current?.id === id ? active.current : undefined;
      if (file) result.set(id, { file, digest: hashes.current.get(file), running });
      if (running) {
        // Detach before clearing the draft so cleanup cannot cancel the queue's request.
        active.current = undefined; generation.current++; draining.current = false; notify(false);
      }
      handedOff.current.add(id); files.current.delete(id); state(id, { phase: 'paused', progress: 0 });
    }
    return result;
  }, discard(id) { const item = current.current.find(row => row.id === id); if (item) discard(item); }, paste(incoming) { enqueue(incoming.map(file => pastedImageFile(file)), undefined, true); }, drop(data) { if (!available) { setNotice(unavailableReason); return; } const result = droppedFiles(data); if (result.skipped) issue('Folders or unreadable items were skipped. Drop individual files.'); enqueue(result.files, undefined, true); } }));
  React.useEffect(() => {
    const keep = new Set(items.map(item => item.id)); queue.current = queue.current.filter(key => keep.has(key)); for (const key of files.current.keys()) if (!keep.has(key)) files.current.delete(key);
    if (active.current && !keep.has(active.current.id)) active.current.controller.abort();
  }, [items]);
  React.useEffect(() => () => { generation.current++; queue.current = []; active.current?.controller.abort(); draining.current = false; callbacks.current.onBusyChange?.(false); }, [session]);
  const rows = <><ul className="draft-attachments upload-attachments" aria-label="Upload attachments">{items.map(item => {
    const file = files.current.get(item.id); const value = states[item.id] ?? { phase: item.path ? 'ready' : 'paused', progress: item.size ? item.offset / item.size : 0 }; const label = item.token.slice(1, -1); const num = label.split(' ').at(-1) ?? '1'; const statusId = `${id}-${item.id}-status`;
    const visual = <><LocalFilePreview file={file} /><small title={item.name}>{item.name}</small></>;
    const needsRecovery = !item.path && value.phase !== 'uploading' && value.phase !== 'queued';
    return <li key={item.id} className={`upload-item upload-${value.phase}`} data-placeholder={item.token}>
      <span className="upload-item-head">{onAnchor ? <button type="button" className="upload-anchor-badge" aria-label={`Insert ${label} at cursor`} title={`Insert ${item.token} at cursor`} onClick={() => onAnchor(item)}>#{num}</button> : <span />}<button type="button" className="upload-remove-badge" aria-label={`Remove attachment ${label}`} title={`Remove ${item.name} from this message`} onClick={() => remove(item)}><ActionIcon name="close" /></button></span>
      {file ? <button type="button" className="upload-preview" aria-label={`Preview ${label}: ${item.name}`} aria-describedby={statusId} onClick={() => setPreview({ file, label })}>{visual}</button> : item.path ? <FileContext.Provider value={{ session, available }}><FileLink path={item.path}>{visual}</FileLink></FileContext.Provider> : <span className="upload-preview">{visual}</span>}
      <span id={statusId} className={`upload-item-status${item.path ? ' sr-only' : ''}`}>{item.path ? 'Uploaded' : value.phase === 'uploading' ? `Uploading ${Math.round(value.progress * 100)}%` : value.phase === 'failed' ? value.error : value.phase === 'queued' ? 'Queued' : file ? 'Paused' : 'Choose file'}{value.phase === 'uploading' && <progress aria-label={`Uploading ${item.name}`} value={value.progress} max={1} />}</span>
      {needsRecovery && <span className="upload-item-actions"><button type="button" disabled={!available} aria-label={`${file ? value.phase === 'failed' ? 'Retry upload' : 'Resume upload' : 'Choose file for'} ${label}`} onClick={() => retry(item)}>{file ? value.phase === 'failed' ? 'Retry' : 'Resume' : 'Choose file'}</button>{file && value.phase === 'failed' && <button type="button" disabled={!available} aria-label={`Choose file for ${label}`} onClick={() => choose(item.id)}>Choose file</button>}{value.phase === 'failed' && item.offset > 0 && <button type="button" disabled={!available} aria-label={`Restart upload ${label}`} onClick={() => retry(item, true)}>Start over</button>}</span>}
    </li>;
  })}</ul>{busy ? <button type="button" className="pause-uploads" onClick={pause}>Pause uploads</button> : items.some(item => !item.path && files.current.has(item.id)) && <button type="button" className="pause-uploads" disabled={!available} onClick={() => { for (const item of current.current) if (!item.path && files.current.has(item.id)) retry(item); }}>Resume uploads</button>}</>;
  async function pasteFromClipboard() {
    if (!available) { setNotice(unavailableReason); return; }
    try {
      const incoming = await readClipboardImages();
      if (!incoming.length) { setNotice('No image found on the clipboard.'); return; }
      enqueue(incoming.map(file => pastedImageFile(file)), undefined, true);
    } catch (error) { setNotice((error as Error).message || 'Could not read an image from the clipboard.'); }
  }
  const showMobilePaste = buttonOnlyComposer() && typeof navigator !== 'undefined' && typeof navigator.clipboard?.read === 'function';
  return <span className="file-upload">{showMobilePaste && <button type="button" className="icon-button paste-image-button" aria-label="Paste image" aria-disabled={!available} title={available ? 'Paste an image from the clipboard' : unavailableReason} onClick={() => void pasteFromClipboard()}><ActionIcon name="paste" /></button>}<button type="button" className="icon-button attachment-button" aria-label="Attach file" aria-controls={id} aria-disabled={!available} title={available ? `Attach files, drop files here, or paste images (up to ${largeFiles ? '200' : '20'} MiB each)` : unavailableReason} onClick={() => choose()}><ActionIcon name="attach" /></button><input ref={picker} id={id} aria-label="File to attach" type="file" multiple hidden disabled={!available} onChange={event => { const incoming = Array.from(event.target.files ?? []); event.target.value = ''; const resume = picking.current; picking.current = undefined; const item = resume && current.current.find(row => row.id === resume); if (item && incoming.length === 1 && incoming[0].name === item.name && incoming[0].size !== item.size) void recover(incoming, item.id); else enqueue(incoming, resume); }} />
    {items.length > 0 && createPortal(rows, document.getElementById(rowsTarget) ?? document.body)}
    {(notice || issues.length > 0) && createPortal(<span className="upload-feedback" role="status"><span className="upload-feedback-text">{[notice, ...issues].filter(Boolean).join(' ')}</span><button type="button" className="upload-feedback-dismiss" aria-label="Dismiss file notice" title="Dismiss" onClick={() => { setNotice(''); setIssues([]); }}><ActionIcon name="close" /></button>{!available && onEnable && <button type="button" className="upload-feedback-action" disabled={enabling} onClick={async () => { setEnabling(true); try { setNotice(await onEnable() ? 'Reload requested. Wait for Pi to reconnect, then choose your file.' : 'Reload not confirmed. Check Pi before retrying.'); } catch { setNotice('Reload not confirmed. Check the Pi terminal.'); } finally { setEnabling(false); } }}>Reload idle Pi</button>}</span>, document.body)}
    {preview && <PersistentFilePreview dispose={() => {}}><LocalFileDialog file={preview.file} label={preview.label} close={() => setPreview(undefined)} /></PersistentFilePreview>}
  </span>;
}
