import React from 'react';
import { historyPage, slashText, type ActivityEntry, type ContentEntry, type LiveContent, type QuestionRequest } from '../../../packages/protocol/src/index.ts';
import { acpHarness, harnessLabel, nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';
import type { SubagentMeta } from '../../../packages/protocol/src/subagents.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { AgyQuestion } from './AgyQuestion.tsx';
import { Questionnaire } from './App.tsx';
import { dismissToast, tabPanelId, toast } from './CommandControls.tsx';
import { composerPayload, oversize, unpackComposer } from './composer-content.ts';
import { ComposerInput, insertFileReference, uploadUnavailableReason, type ComposerDraft } from './ComposerInput.tsx';
import { projectMentions, rawMentionRange, visibleMentionCaret } from './session-mentions.ts';
import { ComposerStatus, type ActivitySummary } from './ComposerStatus.tsx';
import { CONTENT_FRESH_MS, currentContent, fetchContent, matchesContent, type ContentCache, type ContentSnapshot, type HistoryCache } from './content-cache.ts';
import { DeliveryMode } from './DeliveryMode.tsx';
import { delivery, type DeliveryModes, type DeliveryModeValue } from './delivery-mode.ts';
import { draftAttachments } from './DraftAttachments.tsx';
import { DRAFT_CHANGED_EVENT, draftStorageError, type DraftStore } from './drafts.ts';
import { FileContext, type FileUploadHandle } from './FileAttachment.tsx';
import { inventoryPollDelay } from './inventory-fetch.ts';
import { MessageReaders, ReaderContext } from './message-body.ts';
import { insertMessageReply, parseMessageReply, replyPreviewExcerpt, withReplyContext } from './message-reply.ts';
import { MessageQueue, transcriptEchoes, type SubmittedMessage } from './MessageQueue.tsx';
import { NativeDialog, TerminalUiNotice } from './NativeDialog.tsx';
import { answeredSince, ProviderFailureNotice, recordedFailure } from './ProviderUsage.tsx';
import { ResumeSession } from './ResumeSession.tsx';
import { SecretDialog } from './SecretInput.tsx';
import { serverNow } from './server-clock.ts';
import { SessionHarness } from './SessionHarness.ts';
import { ActivityTimeline, BackgroundTool, Conversation, type PreviousConversation } from './SessionTimeline.tsx';
import { SwitchProgress, switchTarget, type HarnessSwitch } from './HarnessSwitch.tsx';
import { parseThreadCommand } from './SlashCommands.tsx';
import type { QueuedSteering } from './steering.ts';
import { markThreadSeen } from './ThreadStrip.tsx';
import { conversationKey, threadTitle, type ConversationRef, type ThreadSession } from './threads.ts';
import { expandUploads, uploadProblem, type UploadAttachment } from './upload-draft.ts';
import { useComposerSize } from './useComposerSize.ts';
import { attachTranscriptScroll } from './transcript-scroll.ts';
import { useFileDrop } from './useFileDrop.ts';
import { createPortal } from 'react-dom';
import { SessionFiles } from './SharedFiles.tsx';
import { SessionActionsHere, WorkspaceHeaderContext, WorkspaceNotices, WorkspaceViewVisible } from './WorkspaceTiles.tsx';

/** The part of an inventory session the child lane reads. */
export type ThreadPaneSession = ThreadSession & {
  summary: ThreadSession['summary'] & ActivitySummary & { activeTurnId?: string; nativeQueue?: boolean; sessionFile?: string };
  resumable?: boolean; resumeUnavailable?: string;
  commandBytes?: number; turnRedirect?: boolean; uploadResume?: boolean; largeFiles?: boolean; advancedControls?: boolean; slashCommands?: React.ComponentProps<typeof ComposerInput>['session']['slashCommands'];
  runtime?: string; subagents?: SubagentMeta; question?: QuestionRequest; activity?: ActivityEntry[];
  content?: { mode: LiveContent['mode']; connected: boolean; generation: string; rowCount: number; compactRowCount?: number };
  cancelTools?: boolean; backgroundTools?: boolean; files?: boolean; filePreviews?: boolean; folderApproval?: boolean; largeFileReads?: boolean;
};
export type ThreadRequest = (path: string, body?: unknown, signal?: AbortSignal) => Promise<any>;

export function threadHasDraft(drafts: DraftStore | undefined, row: ConversationRef) {
  try { const saved = drafts?.read({ machine: row.machine, localId: row.localId }, 'composer')?.value; return saved?.kind === 'composer' && !!saved.text.trim(); } catch { return false; }
}
/** A predicate for the thread menu's draft badge that follows draft changes in this tab and others. */
export function useThreadDrafts(drafts: DraftStore | undefined) {
  const [, changed] = React.useReducer((count: number) => count + 1, 0);
  React.useEffect(() => {
    window.addEventListener(DRAFT_CHANGED_EVENT, changed); window.addEventListener('storage', changed);
    return () => { window.removeEventListener(DRAFT_CHANGED_EVENT, changed); window.removeEventListener('storage', changed); };
  }, []);
  return (row: ConversationRef) => threadHasDraft(drafts, row);
}

const delivered = (status: unknown): status is 'accepted' | 'invoked' => status === 'accepted' || status === 'invoked';

/** The dashboard's outbox, bound to the thread: its queued and submitted messages, and how a message gets in line. */
export interface ThreadOutbox {
  switching?: HarnessSwitch;
  local: QueuedSteering[]; submitted: SubmittedMessage[];
  /** A queued message is going out. */
  sending: boolean;
  modes: DeliveryModes;
  /** Dashboard commands such as /thread are offered. */
  dashboard: boolean;
  multipart: boolean;
  /** Puts a message in line for the thread and returns why it could not, or ''. */
  queue: (id: string, text: string, mode: DeliveryModeValue, uploads: UploadAttachment[], handoff: (ids: string[]) => ReturnType<FileUploadHandle['handoff']> | undefined) => string;
  /** Interrupts the running turn and sends `text` as its correction. */
  redirect: (id: string, text: string) => boolean;
  /** Takes a queued message out of line; a non-empty `draft` goes to Recovery first. */
  recall: (id: string, draft: string, mode: DeliveryModeValue) => QueuedSteering | undefined;
  edit: (id: string, text: string) => void; resend: (id: string) => void; remove: (id: string) => void;
  /** Runs a harness slash command in the thread. */
  slash: (text: string) => Promise<boolean>;
  /** Opens the new-thread form with the thread as parent; `done` clears the composer once the thread starts. */
  startThread?: (brief: string | undefined, latest: { marker: string; text: string } | undefined, done?: () => void, anchor?: HTMLElement | null) => void;
}
interface ThreadComposerHandle { newThread: (anchor?: HTMLElement) => void; reply: (entry: ContentEntry) => void; reference: (path: string) => string; recall: (id: string) => void }

/** A session's thread family above its composer: the family menu, then the sessions above it, root first, each one a link. */
export interface ComposerFamily { menu?: React.ReactNode; path: { title: string; open: () => void }[] }
export function ComposerPath({ family, title }: { family?: ComposerFamily; title: string }) {
  if (!family || !family.menu && !family.path.length) return null;
  const full = [...family.path.map(item => item.title), title].join(' / ');
  return <div className="composer-path">{family.menu}<nav className="composer-path-trail" aria-label="Thread path" title={full}>
    {family.path.map((item, index) => <React.Fragment key={index}><button type="button" className="composer-path-link" onClick={item.open}>{item.title}</button><span aria-hidden="true">/</span></React.Fragment>)}
    <span className="composer-path-self" aria-current="page">{title}</span>
  </nav></div>;
}
function ThreadComposer({ family, session, title, sessionTab, available, stale, drafts, request, outbox, rows, settingsPending, expanded, setExpanded, input, handle, toolbar, pendingBar, banner }: {
  family?: ComposerFamily;
  session: ThreadPaneSession; title: string; sessionTab: boolean; available: boolean; stale: boolean; drafts?: DraftStore; request: ThreadRequest; outbox: ThreadOutbox;
  /** The thread's transcript rows, for reply excerpts and the new-thread form. */
  rows: ContentEntry[]; settingsPending: boolean;
  expanded: boolean; setExpanded: (update: (value: boolean) => boolean) => void;
  input: React.RefObject<HTMLTextAreaElement | null>; handle: React.RefObject<ThreadComposerHandle | null>;
  toolbar?: (delivery: React.ReactNode) => React.ReactNode; pendingBar?: React.ReactNode;
  /** Notices above the draft: provider failure and resume. */
  banner?: React.ReactNode;
}) {
  const native = nativeIdentity(session.localId), harnessName = harnessLabel(native?.harness);
  const scope = { machine: session.machine, localId: session.localId };
  const [saved] = React.useState(() => { try { const value = drafts?.read(scope, 'composer')?.value; return value?.kind === 'composer' ? value : undefined; } catch { return undefined; } });
  const [draft, setDraft] = React.useState<ComposerDraft>(() => saved ? unpackComposer(saved.text, saved.attachments) : { text: '', attachments: [] });
  const latest = React.useRef(draft); const fileScope = React.useRef(saved?.fileScope);
  const [preferred, setPreferred] = React.useState(() => outbox.modes.read(scope, native && native.harness !== 'claude' ? 'prompt' : 'steer'));
  const modeRef = React.useRef(preferred);
  const feedback = React.useRef<number | undefined>(undefined);
  function setNotice(message: string) { if (feedback.current !== undefined) dismissToast(feedback.current); feedback.current = message ? toast(message, { timeout: 0 }) : undefined; }
  const [draftError, setDraftError] = React.useState(''); const [grown, setGrown] = React.useState(false);
  const alive = React.useRef(true); React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const uploader = React.useRef<FileUploadHandle>(null);
  const field = useComposerSize(draft.text, session.id, expanded, setGrown);
  React.useImperativeHandle(input, () => field.current!, [field]);
  // Every save tells every listener to re-render, so typing writes the draft a moment after the last keystroke.
  // Clears, attachment changes and mode changes go straight through; leaving the field or the page flushes.
  const unsaved = React.useRef<{ next: ComposerDraft; mode: DeliveryModeValue }>(undefined); const saveTimer = React.useRef<number | undefined>(undefined);
  const savedShape = React.useRef({ attachments: latest.current.attachments, mode: modeRef.current });
  function flushDraft() { window.clearTimeout(saveTimer.current); const pending = unsaved.current; unsaved.current = undefined; if (pending) saveNow(pending.next, pending.mode); }
  const flushRef = React.useRef(flushDraft); flushRef.current = flushDraft;
  React.useEffect(() => {
    const flush = () => flushRef.current();
    const hide = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush); document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', hide); flush(); };
  }, []);
  function save(next: ComposerDraft, mode: DeliveryModeValue) {
    const shape = savedShape.current;
    if (!next.text || next.attachments !== shape.attachments || mode !== shape.mode || next.reply !== latestSavedReply.current) { window.clearTimeout(saveTimer.current); unsaved.current = undefined; saveNow(next, mode); return; }
    unsaved.current = { next, mode }; window.clearTimeout(saveTimer.current); saveTimer.current = window.setTimeout(flushDraft, 600);
  }
  const latestSavedReply = React.useRef<string | undefined>(latest.current.reply);
  function saveNow(next: ComposerDraft, mode: DeliveryModeValue) {
    savedShape.current = { attachments: next.attachments, mode }; latestSavedReply.current = next.reply;
    try { drafts?.save(scope, { kind: 'composer', text: composerPayload(next.text, next.attachments, next.reply), mode, fileScope: fileScope.current, ...(next.attachments.length ? { attachments: next.attachments } : {}) }); setDraftError(''); }
    catch (error) { setDraftError(draftStorageError(error, 'input')); }
  }
  function update(text: string, attachments: UploadAttachment[], reply?: string) {
    for (const item of latest.current.attachments) if (!attachments.some(row => row.id === item.id)) uploader.current?.discard(item.id);
    fileScope.current = attachments.length || reply || draftAttachments(text).length ? fileScope.current ?? session.localId : undefined;
    if (!text && !attachments.length) setExpanded(() => false);
    latest.current = { text, attachments, reply }; setDraft(latest.current); save(latest.current, modeRef.current);
  }
  function setMode(next: DeliveryModeValue) { modeRef.current = next; setPreferred(next); outbox.modes.write(scope, next); save(latest.current, next); }
  const focus = () => field.current?.focus({ preventScroll: true });

  const { text, attachments, reply } = draft;
  const mode = acpHarness(native?.harness) ? 'prompt' : preferred;
  const nativeQueue = !!native && session.summary.nativeQueue === true;
  const foreign = !!fileScope.current && fileScope.current !== session.localId;
  const previews = !foreign && available && (session.filePreviews ?? !!session.files);
  const switching = outbox.switching;
  const [switchSending, setSwitchSending] = React.useState(false);
  const switchInput = React.useRef<{ id: string; handoff: string; text: string } | undefined>(undefined);
  const uploads = !switching && !foreign && available && !!session.files && (!native || !!session.uploadResume);
  const fileDrop = useFileDrop(session.id, uploads, data => uploader.current?.drop(data));
  const payload = composerPayload(text, attachments, reply);
  const attachmentIssue = uploadProblem(payload, attachments);
  const pendingUploads = attachments.some(item => !item.path);
  const messageText = pendingUploads || attachmentIssue ? payload : expandUploads(payload, attachments);
  const attachmentNotice = uploadProblem(payload, attachments, true) || oversize(messageText, session);
  const parsedReply = reply ? parseMessageReply(reply) : undefined;
  const replyExcerpt = parsedReply ? replyPreviewExcerpt(rows, parsedReply) : '';
  const slashReady = available && !outbox.sending && session.summary.state === 'idle' && !session.summary.pending && !session.question;
  const slashInput = !native && !reply && !attachments.length && text.startsWith('/');
  const waitingForForm = session.question?.native?.kind === 'form';
  const { localNextTurn, sendMode, ready } = delivery(session, mode, outbox.sending, available);
  // A pending question form does not block typing ahead: the message waits in the queue until the form is answered.
  const canSend = switching ? !switchSending && !settingsPending && !stale && switching.phase !== 'held' && !!text.trim() && !attachments.length && !reply && !attachmentNotice : !foreign && !attachmentNotice && (!slashInput || slashReady) && (!!text.trim() || !!attachments.length) && ready;
  const redirectAvailable = !switching && !!session.turnRedirect && !!session.summary.activeTurnId && session.summary.state === 'working' && !session.question && available;
  const canRedirect = redirectAvailable && canSend && !pendingUploads && !settingsPending && !outbox.sending && !outbox.local.some(row => row.state !== 'queued');

  function startThread(brief: string | undefined, anchor?: HTMLElement | null) {
    if (!outbox.startThread) { setNotice('Thread launching is unavailable on this coordinator.'); return; }
    const current = latest.current;
    if (current.attachments.length) { setNotice('Remove the attachments before using this draft as a thread brief.'); return; }
    const row = [...rows].reverse().map(entry => entry.row).find(row => row.kind === 'message');
    outbox.startThread(brief, row?.kind === 'message' ? { marker: row.entryId ?? row.id, text: row.text } : undefined,
      brief === undefined ? undefined : () => { if (alive.current && latest.current === current) update('', []); }, anchor);
  }
  function submit(redirect = false) {
    const brief = parseThreadCommand(latest.current.text);
    if (brief !== undefined) { startThread(brief, field.current); return; }
    if (!canSend) return;
    if (switching) {
      if (switchInput.current?.text !== text || switchInput.current.handoff !== switching.id) switchInput.current = { id: crypto.randomUUID(), handoff: switching.id, text };
      const body = switchInput.current;
      setSwitchSending(true);
      void request('switch-input', body).then(result => {
        if (result.id !== body.id) throw Error();
        switchInput.current = undefined;
        if (alive.current && latest.current.text === text) update('', []);
      }).catch(() => setNotice('Switch receipt not confirmed. Check the switch inputs before editing. Retry checks the same message ID.')).finally(() => setSwitchSending(false));
      return;
    }
    if (slashInput) {
      const command = session.slashCommands?.find(command => command.name === text.slice(1).split(' ')[0]);
      if (slashText.safeParse(messageText).success && command && (command.source !== 'builtin' || messageText === `/${command.name}`)) {
        void outbox.slash(messageText).then(sent => { if (sent && alive.current && latest.current.text === text && !latest.current.attachments.length && !latest.current.reply) update('', []); });
        return;
      }
    }
    const outgoing = withReplyContext(messageText, replyExcerpt);
    if (oversize(outgoing, session)) { setNotice(oversize(outgoing, session)); return; }
    const id = crypto.randomUUID();
    if (redirect) {
      if (!canRedirect || !window.confirm(`Interrupt this ${harnessName} turn and submit this correction after cancellation is confirmed?`)) return;
      if (outbox.redirect(id, outgoing)) update('', []);
      return;
    }
    const problem = outbox.queue(id, outgoing, sendMode, pendingUploads ? attachments : [], ids => uploader.current?.handoff(ids));
    if (problem) { setNotice(problem); return; }
    update('', []); setNotice('');
  }
  async function abort(interactive: boolean) {
    // Pi also accepts an explicit idle abort. Native bridges require an active turn.
    if (!available || (interactive || native) && session.summary.state === 'idle') return;
    if (!window.confirm('Stop what this thread is doing? Anything it already changed stays changed.')) return;
    try { const result = await request('control', { id: crypto.randomUUID(), session: session.id, requestedAt: serverNow(), control: { kind: 'abort' } }); if (alive.current) setNotice(delivered(result?.status) ? '' : `Abort was not accepted (${String(result?.status ?? 'no status')}).`); }
    catch (error) { if (alive.current) setNotice(error instanceof Error && error.message ? error.message : 'Abort could not be sent.'); }
  }
  React.useImperativeHandle(handle, () => ({
    newThread: anchor => startThread(latest.current.text.trim() || undefined, anchor),
    reply(entry) {
      const current = latest.current;
      if (current.text.startsWith('/') && session.slashCommands?.some(command => command.name === current.text.slice(1).split(/\s/, 1)[0])) { setNotice('Finish or clear the slash command draft before starting a reply.'); return; }
      const insertion = insertMessageReply(entry, '', 0, harnessName);
      if (!insertion) return;
      update(current.text, current.attachments, insertion.text); setNotice(''); focus();
    },
    reference(path) {
      const target = field.current, current = latest.current;
      if (!target || target.disabled || foreign) return 'Open the original conversation to reference this file.';
      if (current.text.startsWith('/')) return 'Finish the slash command draft before adding a reference.';
      const at = rawMentionRange(projectMentions(current.text), target.selectionEnd).end;
      const next = insertFileReference(current.text, at, path), caret = visibleMentionCaret(next.text, next.caret);
      update(next.text, current.attachments, current.reply);
      requestAnimationFrame(() => { if (field.current === target) { target.focus(); target.setSelectionRange(caret, caret); } });
      return '';
    },
    recall(id) {
      const current = latest.current, held = composerPayload(current.text, current.attachments, current.reply);
      const problem = uploadProblem(held, current.attachments);
      if (problem) { setNotice(problem); return; }
      const item = outbox.recall(id, expandUploads(held, current.attachments), modeRef.current);
      if (!item) return;
      setMode(item.mode ?? 'steer');
      const restored = unpackComposer(item.text, item.uploads);
      update(restored.text, restored.attachments, restored.reply); focus();
    },
  }));
  const deliveryControl = !switching && native?.harness !== 'agy' && <DeliveryMode native={native?.harness} promptOnly={!!native && !nativeQueue} value={mode} disabled={!nativeQueue && available && outbox.sending} onChange={setMode} />;
  const expandLabel = expanded ? 'Restore message input size' : 'Expand message input';
  return <div className="composer-area thread-composer-area">
    {switching && <SwitchProgress key={switching.id} handoff={switching} request={request} />}
    {stale && <p className="warning" role="alert">Waiting for a coordinator update. The draft stays on this device.</p>}
    {banner}
    {foreign && <p className="warning" role="status">This draft has references from the previous runtime. Remove them before sending here.</p>}
    {draftError && <p className="warning" role="alert">{draftError}</p>}
    <ComposerPath family={family} title={title} />
    <form className={`composer thread-composer${fileDrop.dragging ? ' file-dragging' : ''}`} {...fileDrop.handlers} onSubmit={event => event.preventDefault()}>
      <ComposerInput session={session} harnessName={harnessName} native={!!native} value={draft} latest={() => latest.current} update={update} notify={setNotice} replyExcerpt={replyExcerpt}
        input={field} uploader={uploader} field={{ 'aria-label': `Message ${sessionTab ? 'session' : 'thread'} ${title}`, placeholder: switching ? `Message ${switchTarget(switching)}…` : 'Message…', disabled: !localNextTurn && available && outbox.sending && mode !== 'steer' }}
        dashboard={outbox.dashboard} slashReady={slashReady} previews={previews} uploads={uploads} multipart={outbox.multipart && !!session.uploadResume} current={() => alive.current} dragging={fileDrop.dragging}
        uploadUnavailable={uploadUnavailableReason(native?.harness, previews, available, session.content?.mode, !available ? 'Reconnect this thread to preview linked files.' : session.content?.mode === 'disabled' ? 'Content sharing is off for this session.' : `No verified preview path to this ${harnessName} host. Start an updated Starchoir bridge on the owning machine.`)}
        enableUploads={!native && available && !session.files && session.content?.mode === 'live' && !!session.advancedControls && session.summary.state === 'idle' && !session.summary.pending && !session.question ? async () => {
          if (!window.confirm('Reload extensions in this idle Pi session to enable file sharing? The terminal stays running.')) return false;
          try { return delivered((await request('control', { id: crypto.randomUUID(), session: session.id, requestedAt: serverNow(), control: { kind: 'reload' } }))?.status); } catch { return false; }
        } : undefined}
        lead={(grown || expanded) && <button type="button" className="composer-expand icon-button" aria-label={expandLabel} title={expandLabel} aria-pressed={expanded} onPointerDown={event => event.preventDefault()} onClick={() => setExpanded(value => !value)}><ActionIcon name={expanded ? 'restore' : 'expand'} /></button>}
        submit={() => submit()} escape={() => void abort(true)}
        actions={<>
          <button type="button" className="abort-button icon-button" data-running={session.summary.state === 'working' || undefined} aria-label="Abort" title="Abort" disabled={!available || !!native && session.summary.state === 'idle'} onClick={() => void abort(false)}><ActionIcon name="stop" /></button>
          {redirectAvailable && <button type="button" className="redirect-button icon-button" disabled={!canRedirect} aria-label="Interrupt and redirect" title="Interrupt and redirect: stop this turn and send the message as a correction" onClick={() => submit(true)}><ActionIcon name="redirect" /></button>}
          <button type="button" className="send-button icon-button" aria-label="Send" title={waitingForForm ? `Queue until the pending ${harnessName} question is answered` : `Send to thread: ${title}`} aria-busy={outbox.sending} disabled={!canSend && parseThreadCommand(text) === undefined} onClick={() => submit()}><ActionIcon name="send" /></button>
        </>}>
        {pendingBar}
      </ComposerInput>
      {attachmentNotice && <p className="attachment-help" role="status">{attachmentNotice}</p>}
      {switching && !switching.switched ? null : toolbar ? toolbar(deliveryControl) : <div className="thread-composer-status"><ComposerStatus summary={session.summary} available={session.controllable} stale={stale} status={session.status} subagents={session.subagents} question={!!session.question} /></div>}
    </form>
  </div>;
}

export interface ThreadPaneProps {
  /** The thread family menu and the sessions above this one, shown above the composer. */ family?: ComposerFamily;
  previous?: PreviousConversation;
  withHistory?: (rows: ContentEntry[], transcript: React.ReactElement) => React.ReactElement;
  /** Workspace view ID, used to focus the lane's composer. */
  id: string;
  session: ThreadPaneSession;
  title?: string;
  sessionTab?: boolean;
  /** Touch handlers of the main lane, so the same swipe opens the sidebar here. */
  swipe?: React.HTMLAttributes<HTMLElement>;
  /** The `SessionPaneHeader` at the top of the lane. */
  header?: React.ReactNode;
  /** The toolbar under the header, around the conversation filters: provider usage for the thread's rows before them, session tools after. */
  usage?: (rows: ContentEntry[] | undefined) => React.ReactNode; tools?: React.ReactNode;
  /** The message field, for callers that focus it. */
  input?: React.RefObject<HTMLTextAreaElement | null>;
  newThreadRef?: React.Ref<(anchor?: HTMLElement) => void>;
  contentCache: ContentCache; historyCache?: HistoryCache; drafts?: DraftStore;
  request: ThreadRequest;
  loadContent?: typeof fetchContent;
  /** The coordinator has not answered for a while; nothing can be sent. */
  stale?: boolean;
  /** When the inventory carrying `session` arrived. */
  inventoryAt: number;
  clockOffset?: number;
  focused?: boolean;
  /** False while the lane is collapsed or covered: it keeps polling but does not count as read. */
  visible?: boolean;
  /** Focus or a pointer press landed inside the lane. */
  onActivate?: () => void;
  /** Starts the stopped thread again; without it, the lane shows how to resume it on its machine. */
  onResume?: (id: string) => Promise<{ status: string; tmuxSession: string }>;
  machineName: string;
  outbox: ThreadOutbox;
  /** The composer settings rendered for this thread around its delivery mode: mode, model, thinking, activity and context window. */
  toolbar?: (delivery: React.ReactNode) => React.ReactNode;
  /** The pending settings notice of this thread. */
  pendingBar?: React.ReactNode;
}

export function ThreadStartupWarning({ model, dismiss }: { model?: string; /** Acknowledges the failure; the coordinator then stops reporting it. */ dismiss?: () => void }) {
  return model ? <p className="warning" role="alert">Could not set the requested model ({model}). The startup brief or handoff was not sent.{dismiss && <> <button type="button" className="warning-dismiss" onClick={dismiss}>Dismiss</button></>}</p> : null;
}

export function ThreadPane({ id, family, session, previous, withHistory = (_, transcript) => transcript, title = threadTitle(session), sessionTab = false, header, usage, tools, input: inputRef, newThreadRef, contentCache, historyCache, drafts, request, loadContent = fetchContent, stale = false, inventoryAt, clockOffset = 0, focused, visible = true, onActivate, onResume, machineName, outbox, swipe, toolbar, pendingBar }: ThreadPaneProps) {
  const uid = React.useId();
  const [startupDismissed, setStartupDismissed] = React.useState(false);
  const paneVisible = React.useContext(WorkspaceViewVisible);
  const chrome = React.useContext(WorkspaceHeaderContext);
  const key = conversationKey(session), harness = nativeIdentity(session.localId)?.harness;
  const available = session.controllable && !stale;
  const meta = session.content, live = meta?.mode === 'live', nativeCapture = !!harness && live;
  const [view, setView] = React.useState<ContentSnapshot>();
  React.useEffect(() => {
    if (!paneVisible) return;
    contentCache.select(session.id);
    let cached: ContentSnapshot | undefined = contentCache.get(session.id);
    if (!matchesContent(cached, meta)) { contentCache.delete(session.id); cached = undefined; }
    // Native rows keep their identity across a socket epoch, so the old transcript stays up while its replacement loads.
    setView(previous => cached ?? (nativeCapture && previous?.session === session.id ? previous : undefined));
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>; let running = false; let refresh = false; let failures = 0;
    const poll = async () => {
      if (running) { refresh = true; return; } running = true;
      try {
        const next = await loadContent(session.id, cached, controller.signal);
        if (!controller.signal.aborted) { failures = 0; cached = next; contentCache.put(next); setView(next); }
      } catch { failures++; }
      finally { running = false; if (!controller.signal.aborted) { const immediate = refresh; refresh = false; timer = setTimeout(poll, immediate ? 0 : inventoryPollDelay(failures, document.visibilityState === 'hidden')); } }
    };
    const wake = () => { if (document.visibilityState === 'hidden') return; clearTimeout(timer); void poll(); };
    window.addEventListener('online', wake); document.addEventListener('visibilitychange', wake); void poll();
    return () => { controller.abort(); clearTimeout(timer); window.removeEventListener('online', wake); document.removeEventListener('visibilitychange', wake); };
  }, [session.id, nativeCapture, meta?.generation, meta?.mode, meta?.connected, contentCache, loadContent, paneVisible]);
  const cachedView = contentCache.peek(session.id);
  const snapshot = view?.session === session.id && matchesContent(view, meta) ? view : matchesContent(cachedView, meta) ? cachedView : undefined;
  const current = React.useMemo(() => currentContent(snapshot, meta, inventoryAt), [snapshot, meta?.connected, inventoryAt]);
  const liveView = current?.mode === 'live' ? current : nativeCapture && view?.session === session.id && view.content?.mode === 'live' ? { ...view.content, connected: false } : undefined;
  const confirmed = available && !!snapshot && Math.abs(Date.now() - snapshot.fetchedAt) <= CONTENT_FRESH_MS && liveView?.rows.length === (meta?.compactRowCount ?? meta?.rowCount);
  const scrollPane = React.useRef<HTMLDivElement>(null);
  const liveTranscript = live && !!liveView;
  React.useLayoutEffect(() => {
    const pane = scrollPane.current;
    if (pane && !liveTranscript) return attachTranscriptScroll(pane, { rows: '.activity li' }).dispose;
  }, [session.id, liveTranscript]);

  React.useEffect(() => { if (paneVisible && visible && document.visibilityState !== 'hidden') markThreadSeen(session); }, [paneVisible, visible, key, session.orderAt]);

  const [expanded, setExpanded] = React.useState(false);
  React.useEffect(() => { setExpanded(false); }, [key]);
  const ownInput = React.useRef<HTMLTextAreaElement>(null), input = inputRef ?? ownInput; const questionRef = React.useRef<HTMLElement>(null);
  const [filters, setFilters] = React.useState<HTMLDivElement | null>(null);

  const composer = React.useRef<ThreadComposerHandle>(null);
  React.useImperativeHandle(newThreadRef, () => anchor => composer.current?.newThread(anchor), []);
  const rows = liveView?.rows;
  // A message that shows up in the transcript, by command ID or text, leaves the queue.
  const queue = React.useMemo(() => {
    const items = outbox.submitted.filter(item => item.session === session.id);
    if (!items.length) return items;
    const echoes = transcriptEchoes(rows ?? [], items);
    return items.filter(item => !echoes.has(item.id));
  }, [rows, outbox.submitted, session.id]);
  const replyRows = React.useMemo(() => [...(liveView && historyCache?.get(`${session.id}/${liveView.generation}`)?.rows) || [], ...(rows ?? [])], [rows, liveView?.generation, historyCache, session.id]);

  const control = (value: Record<string, unknown>) => void request('control', { id: crypto.randomUUID(), session: session.id, requestedAt: serverNow(), control: value }).catch(() => {});
  const readers = React.useMemo(() => new MessageReaders(), [session.id]);
  const previews = session.filePreviews ?? !!session.files;
  const controlRef = React.useRef(control); controlRef.current = control;
  // A stable value: a new function here would re-render every tool row of the transcript on each update.
  const backgroundTool = React.useMemo(() => session.backgroundTools && available ? (tool: string) => controlRef.current({ kind: 'background_tool', tool }) : undefined, [session.backgroundTools, available]);
  const files = React.useMemo(() => ({ session: session.id, available: available && previews, unavailableReason: available ? undefined : 'Reconnect this thread to preview linked files.', folderApproval: !!session.folderApproval, sessionGrant: harness === 'agy', largeFileReads: !!session.largeFileReads, reference: (path: string) => composer.current?.reference(path) ?? 'Open the original conversation to reference this file.' }), [session.id, available, previews, session.folderApproval, session.largeFileReads, harness]);
  const sharedFiles = <SessionFiles access={files} content={liveView} online={available} request={request} />;
  const question = session.question;
  const answer = (response: unknown) => request('question-answer', { session: session.id, response });

  return <SessionHarness.Provider value={harness}><section className={`workspace lane thread-lane has-session${expanded ? ' composer-expanded' : ''}`} id={tabPanelId(id, session.id)} aria-label={`${sessionTab ? 'Session' : 'Thread'} pane: ${title}`} tabIndex={-1} data-focused={focused || undefined} {...swipe}
    onFocusCapture={onActivate} onPointerDownCapture={onActivate} onKeyDown={event => {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.altKey || !event.shiftKey || event.key !== 'Enter' || !input.current) return;
      event.preventDefault(); input.current.focus({ preventScroll: true });
    }}>
    {header}
    {chrome && createPortal(sharedFiles, chrome)}
    <section className="conversation-dock" aria-label={sessionTab ? 'Conversation context' : 'Thread context'}><div className="conversation-controls">{(!outbox.switching || outbox.switching.switched === 1) && usage?.(rows)}<div className="conversation-filters" ref={setFilters} />{(!outbox.switching || outbox.switching.switched === 1) && <>{tools}{!chrome && sharedFiles}<SessionActionsHere /></>}</div></section>
    <div className="media-mini-slot" aria-hidden="true" />
    <WorkspaceNotices />
    <div className="session-scroll" ref={scrollPane}><div className="session-body"><section className="activity-section" aria-labelledby={`${uid}-activity`}><h2 id={`${uid}-activity`} className="sr-only">{sessionTab ? 'Session' : 'Thread'}: {title}</h2>
      {live
        ? liveView ? <BackgroundTool.Provider value={backgroundTool}><ReaderContext.Provider value={readers}><FileContext.Provider value={files}>
          {withHistory(liveView.rows, <Conversation previous={previous} key={harness ? session.id : `${session.id}/${liveView.generation}`} content={liveView} confirmed={confirmed} sessionId={session.id} clockOffset={clockOffset} historyCache={historyCache}
            onReply={entry => composer.current?.reply(entry)} controlsTarget={filters}
            cancelTools={session.cancelTools && available ? tool => { if (window.confirm('Cancel all tools running in this turn and continue with queued messages? Changes already made remain.')) control({ kind: 'cancel_tools', tool }); } : undefined}
            loadHistory={async (before, signal) => historyPage.parse((await request('history', { session: session.id, before, compact: true }, signal)).page)} />)}
        </FileContext.Provider></ReaderContext.Provider></BackgroundTool.Provider> : <p className="activity-empty">Loading thread content...</p>
        : session.activity?.length ? <ActivityTimeline key={session.runtime} rows={session.activity} confirmed={available} clockOffset={clockOffset} /> : null}
    </section>
    {session.summary.needsAttention && <aside className="native-dialog" role="status"><strong>Needs attention</strong><p>The agent flagged this thread. The flag clears when you reply or dismiss it.</p><button type="button" disabled={!available || !session.advancedControls} onClick={() => control({ kind: 'clear_attention' })}>Dismiss</button></aside>}
    {session.summary.terminalUi && !question?.native && <TerminalUiNotice prompt={session.summary.terminalUi} available={available} />}
    {/* Questions and forms can show linked images and files, like the transcript. */}
    <FileContext.Provider value={files}>
    {question && <><button className="question-jump" type="button" onClick={() => questionRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })}>{harness && question.native && question.native.kind !== 'form' ? 'Review pending approval ↓' : 'Answer pending question ↓'}</button>
      {question.secret ? <SecretDialog key={`${key}/${question.id}`} session={session.id} request={question} available={available} questionRef={questionRef} cancel={answer} />
        : question.native?.kind === 'form' ? <AgyQuestion key={`${key}/${question.id}`} session={session.id} request={question} available={available} questionRef={questionRef} answer={answer} />
        : question.native ? <NativeDialog key={`${key}/${question.id}`} session={session.id} request={question} available={available} questionRef={questionRef} answer={answer} />
        : <Questionnaire key={`${key}/${question.id}`} request={question} session={session.id} available={available} questionRef={questionRef} draftScope={{ machine: session.machine, localId: session.localId }} drafts={drafts} />}</>}
    </FileContext.Provider>
    <MessageQueue local={outbox.local} submitted={queue} edit={outbox.edit} recall={id => composer.current?.recall(id)} resend={outbox.resend} remove={outbox.remove} />
    </div></div>
    <ThreadComposer key={key} family={family} session={session} title={title} sessionTab={sessionTab} available={available} stale={stale} drafts={drafts} request={request} outbox={outbox} rows={replyRows} settingsPending={!!pendingBar} expanded={expanded} setExpanded={setExpanded} input={input} handle={composer} toolbar={toolbar} pendingBar={pendingBar}
      banner={<><ThreadStartupWarning model={startupDismissed ? undefined : session.thread?.startupModelError} dismiss={() => void request('threads', { action: 'dismiss_startup', session: session.id }).then(() => setStartupDismissed(true), () => {})} /><ProviderFailureNotice failure={answeredSince(session.summary.providerIssue, rows) ? undefined : session.summary.providerIssue} confirmed={available} usageBelow={!harness} errorText={recordedFailure(session.summary.providerIssue, rows)} />
        {!session.controllable && <ResumeSession key={session.id} cwd={session.summary.cwd} localId={session.localId} sessionFile={session.summary.sessionFile} machine={machineName} unavailable={session.resumeUnavailable} onResume={onResume} />}</>} />
  </section></SessionHarness.Provider>;
}
