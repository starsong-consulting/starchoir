import React from 'react';
import type { z } from 'zod';
import type { slashDescriptor } from '../../../packages/protocol/src/index.ts';
import { harnessLabel, type NativeHarness } from '../../../packages/protocol/src/native-harness.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { clipboardImages } from './clipboard.ts';
import { pastedUploads } from './composer-content.ts';
import { buttonOnlyComposer } from './composerKeyboard.ts';
import { DraftAttachments } from './DraftAttachments.tsx';
import { FileUpload, type FileUploadHandle } from './FileAttachment.tsx';
import { formatReplyTimestamp, parseMessageReply } from './message-reply.ts';
import { clipboardMarkdown, quotePaste } from './rich-paste.ts';
import { SlashCommands, type SlashCommandsHandle } from './SlashCommands.tsx';
import { useSessionMentionInput } from './SessionMentionInput.tsx';
import { projectMentions, rawMentionRange, visibleMentionCaret } from './session-mentions.ts';
import { insertUploads, newUploads, removeUploadAnchors, type UploadAttachment } from './upload-draft.ts';
import { useWorkflowCommands, WorkflowRunner } from './WorkflowPicker.tsx';

export interface ComposerDraft { text: string; attachments: UploadAttachment[]; reply?: string }

/** A markdown link to `path` inserted at `at`, spaced from the text around it. */
export function insertFileReference(draft: string, at: number, path: string) {
  const label = (path.split(/[\\/]/).filter(Boolean).at(-1) ?? 'File').replace(/[\\[\]]/g, '\\$&');
  const link = `[${label}](<${path.replace(/[%<>#?\r\n]/g, encodeURIComponent)}>)`;
  const insert = (at && !/\s/.test(draft[at - 1]) ? ' ' : '') + link + ' ';
  return { text: draft.slice(0, at) + insert + draft.slice(at), caret: at + insert.length };
}

/** Why files cannot be attached in this session; `agyNote` explains Antigravity, whose bridge only previews. */
export function uploadUnavailableReason(harness: NativeHarness | undefined, previews: boolean, available: boolean, contentMode?: string, agyNote?: string) {
  const name = harnessLabel(harness);
  return harness && previews ? `Linked files can be previewed. Uploads are unavailable for this ${name} session.` : harness === 'agy' ? agyNote : harness ? `File sharing is not supported by the ${name} bridge.`
    : !available ? 'This Pi session is not connected. Reconnect it before attaching files.' : contentMode === 'disabled' ? 'Content sharing is off in this Pi session. Enable it locally before attaching files.'
    : 'This Pi session has not enabled file sharing. Reload its extension while idle; if sharing remains unavailable, check the agent storage permissions.';
}

/**
 * The input part of a composer: reply reference, draft attachments, slash and workflow suggestions, the message field and file uploads.
 * Each lane renders it for its own session and keeps the draft; `latest` reads the draft as last written, ahead of the next render.
 */
export function ComposerInput({ session, harnessName, native, value, latest, update, notify, replyExcerpt, input, uploader, field, dashboard, slashReady, previews, uploads, uploadUnavailable, enableUploads, multipart, onUploadBusy, current = () => true, dragging, lead, actions, children, submit, escape }: {
  session: { id: string; uploadResume?: boolean; largeFiles?: boolean; slashCommands?: z.infer<typeof slashDescriptor>[] };
  harnessName: string; native: boolean;
  value: ComposerDraft; latest: () => ComposerDraft;
  update: (text: string, attachments: UploadAttachment[], reply?: string) => void;
  notify: (message: string) => void;
  replyExcerpt: string;
  input: React.RefObject<HTMLTextAreaElement | null>; uploader: React.RefObject<FileUploadHandle | null>;
  field: { id?: string; 'aria-label'?: string; placeholder: string; disabled?: boolean };
  /** Dashboard commands such as /thread are offered. */
  dashboard: boolean;
  /** Harness slash commands can run now. */
  slashReady: boolean;
  /** Linked files in the draft can be previewed. */
  previews: boolean;
  uploads: boolean; uploadUnavailable?: string; enableUploads?: () => Promise<boolean>; multipart: boolean; onUploadBusy?: (busy: boolean) => void;
  /** False once the lane shows another session, so a finishing upload does not write into its draft. */
  current?: () => boolean;
  dragging: boolean;
  /** Controls before the message field, such as the expand button. */
  lead?: React.ReactNode;
  /** Buttons after the upload button: abort, redirect and send. */
  actions: React.ReactNode;
  /** Notices between the suggestions and the message field. */
  children?: React.ReactNode;
  submit: () => void; escape: () => void;
}) {
  const { text, attachments, reply } = value;
  const setText = (next: string) => { const draft = latest(); update(next, draft.attachments, draft.reply); };
  const mentions = useSessionMentionInput(input, text, setText, field.disabled);
  const focus = () => input.current?.focus({ preventScroll: true });
  const plainPaste = React.useRef(false);
  const uid = React.useId(), rowsTarget = field.id ? 'composer-attachments' : `${uid}-attachments`;
  const slash = React.useRef<SlashCommandsHandle>(null);
  const workflows = useWorkflowCommands(session.id, text.startsWith('/'));
  const [workflowRun, setWorkflowRun] = React.useState<{ session: string; id: string }>();
  const parsedReply = reply ? parseMessageReply(reply) : undefined;
  const replyTime = parsedReply ? formatReplyTimestamp(parsedReply.timestamp) : '';
  const insertWorkflow = (next: string) => { const draft = latest().text; setText(draft.trim() ? `${draft.trimEnd()}\n\n${next}` : next); focus(); };
  const choose = (next: string) => {
    const item = next.startsWith('/wf:') ? workflows.items.find(entry => `wf:${entry.name}` === next.slice(1)) : undefined;
    if (item) { setText(''); setWorkflowRun({ session: session.id, id: item.id }); return; }
    setText(next); focus();
  };
  const slashText = reply || attachments.length ? '' : text;
  const nativeSuggestion = native && slashText.startsWith('/') && (dashboard && 'thread'.startsWith(slashText.slice(1)) || workflows.commands.some(command => command.name.startsWith(slashText.slice(1))));
  return <>
    {dragging && <div className="file-drop-hint" role="status">{uploads ? `Drop files to attach · up to ${session.largeFiles ? '200' : '20'} MiB each` : 'File uploads unavailable for this session'}</div>}
    {parsedReply && <div className="composer-reply" title={parsedReply.timestamp}><ActionIcon name="reply" /><span>Replying to <strong>{parsedReply.sender}</strong>{replyTime && <time dateTime={parsedReply.timestamp}> · {replyTime}</time>}{replyExcerpt && <> · <span className="composer-reply-excerpt">{replyExcerpt}</span></>}</span><button type="button" className="message-icon" aria-label="Remove reply reference" title="Remove reply reference" onClick={() => { const draft = latest(); update(draft.text, draft.attachments); focus(); }}><ActionIcon name="close" /></button></div>}
    <div id={rowsTarget}><DraftAttachments key={session.id} session={session.id} available={previews} text={text} change={setText} /></div>
    {workflowRun?.session === session.id && <WorkflowRunner key={workflowRun.id} id={workflowRun.id} close={() => setWorkflowRun(undefined)} insert={insertWorkflow} />}
    {native && slashText.startsWith('/') && !nativeSuggestion && !/^\/thread(?:\s|$)/.test(slashText) ? <small>{harnessName} does not expose slash commands here. Send treats this as prompt text.</small>
      : <SlashCommands dashboard={dashboard} ref={slash} key={`slash/${session.id}`} commands={native ? workflows.commands : [...(session.slashCommands ?? []), ...workflows.commands]} ready={native || slashReady} text={slashText} choose={choose} />}
    {mentions.suggestions}
    {children}
    <div className="composer-input-row">{field.id && <label className="sr-only" htmlFor={field.id}>Message</label>}<div className="composer-input-field">{lead}{mentions.decoration}<textarea ref={input} {...mentions.fieldProps} rows={1} id={field.id} aria-label={field['aria-label']} enterKeyHint={buttonOnlyComposer() ? 'enter' : 'send'} placeholder={field.placeholder} value={mentions.projection.text} onCopy={event => mentions.copy(event)} onCut={event => mentions.copy(event, true)} onBeforeInput={event => {
      const images = clipboardImages((event.nativeEvent as InputEvent).dataTransfer);
      if (images.length) { event.preventDefault(); uploader.current?.paste(images); }
    }} onBlur={() => { plainPaste.current = false; mentions.blur(); }} onKeyUp={() => { plainPaste.current = false; }} onPaste={event => {
      const literal = plainPaste.current; plainPaste.current = false;
      const images = clipboardImages(event.clipboardData);
      if (images.length) { event.preventDefault(); uploader.current?.paste(images); return; }
      const existing = latest().attachments;
      const pasted = uploads ? pastedUploads(event.clipboardData?.getData?.('text/plain') ?? '', existing) : [];
      if (!pasted.length) {
        const target = event.currentTarget;
        if (literal) return;
        const rich = clipboardMarkdown(event.clipboardData?.getData?.('text/html') ?? '', target.ownerDocument);
        const markdown = quotePaste(target.value, target.selectionStart, rich ?? event.clipboardData.getData('text/plain')) ?? rich;
        if (!markdown) return;
        event.preventDefault();
        const start = target.selectionStart, end = target.selectionEnd;
        if (mentions.projection.spans.length) { mentions.replace(start, end, markdown); return; }
        const next = target.value.slice(0, start) + markdown + target.value.slice(end);
        if (!target.ownerDocument.execCommand?.('insertText', false, markdown)) {
          target.setRangeText(markdown, start, end, 'end');
          setText(next);
        }
        return;
      }
      event.preventDefault();
      const next = [...existing, ...pasted.filter(item => !existing.some(row => row.id === item.id))];
      if (next.length > 100) { notify('Remove some attachments before attaching more.'); return; }
      update(latest().text, next, latest().reply);
    }} onKeyDown={event => {
      plainPaste.current = event.shiftKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v';
      if (mentions.keyDown(event) || slash.current?.keyDown(event)) { event.preventDefault(); event.stopPropagation(); return; }
      if (event.key === 'Escape') { event.preventDefault(); escape(); return; }
      // Cmd/Ctrl+Enter sends even where plain Enter inserts a newline.
      const modified = event.metaKey || event.ctrlKey;
      if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || !modified && buttonOnlyComposer()) return;
      event.preventDefault();
      submit();
    }} disabled={field.disabled} /></div><div className="composer-actions"><FileUpload onBusyChange={onUploadBusy} rowsTarget={rowsTarget} ref={uploader} key={session.id} session={session.id} resumable={!!session.uploadResume} multipart={multipart} largeFiles={!!session.largeFiles} attachments={attachments} onAnchor={item => {
      const target = input.current; if (!target || target.disabled) return;
      const raw = latest().text, at = rawMentionRange(projectMentions(raw), target.selectionEnd).end;
      const insertion = insertUploads(raw, [item], at, at);
      const trailing = insertion.caret === insertion.text.length ? ' ' : '';
      const next = insertion.text + trailing, caret = visibleMentionCaret(next, insertion.caret + trailing.length);
      setText(next); target.focus(); queueMicrotask(() => { if (input.current === target) target.setSelectionRange(caret, caret); });
    }} onAdd={files => {
      const draft = latest();
      const added = newUploads(draft.text, draft.attachments, files);
      const next = [...draft.attachments, ...added];
      // With text already in the draft, the marker goes where the caret is, so "see this: <paste>" keeps its reference.
      const target = input.current;
      if (!draft.text.trim() || !target) { update(draft.text, next, draft.reply); return added; }
      const range = rawMentionRange(projectMentions(draft.text), target.selectionStart, target.selectionEnd);
      const insertion = insertUploads(draft.text, added, range.start, range.end), caret = visibleMentionCaret(insertion.text, insertion.caret);
      update(insertion.text, next, draft.reply);
      requestAnimationFrame(() => { if (input.current === target && document.activeElement === target) target.setSelectionRange(caret, caret); });
      return added;
    }} onChange={item => { const draft = latest(); if (current() && draft.attachments.some(row => row.id === item.id)) update(draft.text, draft.attachments.map(row => row.id === item.id ? item : row), draft.reply); }}
      onRemove={id => { const draft = latest(), item = draft.attachments.find(row => row.id === id); if (item) update(removeUploadAnchors(draft.text, item.token), draft.attachments.filter(row => row.id !== id), draft.reply); }}
      available={uploads} unavailableReason={uploadUnavailable} onEnable={enableUploads} />{actions}</div></div>
  </>;
}
