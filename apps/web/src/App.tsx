import { AgyQuestion } from './AgyQuestion.tsx';
import { RichTextarea } from './RichTextarea.tsx';
import { QuestionFieldToggle } from './QuestionFieldToggle.tsx';
import { AskForm } from './AskForm.tsx';
import { ListTodo, Terminal, UsersRound } from 'lucide-react';
import { CommandButton, CommandCheck, CommandDialog, CommandInput, Count, DialogCopy, IconButton, StatusDot, tabPanelId, toast } from './CommandControls.tsx';
import { SessionBadges } from './SessionBadges.tsx';
import { ThreadResumeOffers, type ThreadResumeOffer } from './ThreadResumeOffers.tsx';
import { FamilyEnds, type FamilyEnd } from './FamilyEnds.tsx';
import { MessageReaders, ReaderContext, fullMessageText } from './message-body.ts';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { fetchInventory, inventoryPollDelay } from './inventory-fetch.ts';
import { readDataSaver, writeDataSaver } from './data-saver.ts';
import { SessionLink, SessionRouter, sessionPath, threadParam } from './router.tsx';
import type { ThreadInfo, ThreadCreate } from '../../../packages/protocol/src/threads.ts';
import { conversationKey, threadFamilies, threadTitle } from './threads.ts';
import { canMoveUnder, familyTree, familyHolds, familyLatest, familyPinned, familyRows, movePin, rootPins, threadHidden, threadNeedsAttention, unpinFamily, type FamilyRow, type ThreadBranch } from './thread-sidebar.ts';
import { readFamilyModes, writeFamilyModes, type FamilyMode } from './thread-sidebar.ts';
import { focusFilter, focusLink, readWindowFocus, writeWindowFocus, type WindowFocus } from './window-focus.ts';
import { DetachDropBar, SplitPaneMark, ThreadDots, ThreadGroup, ThreadPrefix, sessionDragProps } from './ThreadSidebar.tsx';
import { MoveUnderDialog, moveThread } from './MoveUnderDialog.tsx';
import { ThreadAnnouncer } from './ThreadAnnouncer.tsx';
import { ThreadMenu, threadStateName, useThreadSeen } from './ThreadStrip.tsx';
import { RenameSession } from './SessionTitle.tsx';
import { ORGANIZE_GROUP, SessionPaneHeader } from './SessionPaneHeader.tsx';
import { ComposerPath, ThreadPane, ThreadStartupWarning, useThreadDrafts, type ThreadOutbox } from './ThreadPane.tsx';
import { ThreadCreateDialog, type ThreadCreateRequest, type ThreadHarness } from './ThreadCreate.tsx';
import { ThreadActionsContext, type ThreadActions, type ThreadMarker, type ThreadStart } from './thread-actions.tsx';
import { readOpenThread, writeOpenThread } from './lanes.ts';
import { SessionActionsHere, sessionDestinations, WorkspaceNotices, type PaneOrganization, type SessionDestination, type WorkspaceArrangement, type WorkspaceCloseRequest, type WorkspaceFocusRequest, type WorkspaceView } from './WorkspaceTiles.tsx';
import { tiles, type Placement } from './workspace-layout.ts';
import { readTabWorkspace, writeTabWorkspace } from './workspace-memory.ts';
import { RestoredPreview } from './RestoredPreview.tsx';
import { previousConversation as previousFor, switchView, SwitchProgress, switchTarget, type HarnessSwitch } from './HarnessSwitch.tsx';
import { HarnessPicker, HandoffReview, type HandoffIntent } from './HarnessPicker.tsx';
import { LaunchSession } from './LaunchSession.tsx';
import { MachineFilter } from './MachineFilter.tsx';
import { AgentProfiles } from './AgentProfiles.tsx';
import { readVoiceLink, VoiceApproval, VoiceSettings } from './Voice.tsx';
import { decodeSessionFilters, matchesSessionFilters, readSessionFilters, sessionConnection, SESSION_FILTERS_KEY, type SessionFilters } from './session-filters.ts';
import { LabelPill, LabelSwatch, type SessionLabelProps } from './SessionLabels.tsx';
import { labelGroups, readSidebarView, readCollapsedLabels, reconcileLabelInventory, applyLabelState, type LabelState, SIDEBAR_VIEW_KEY, COLLAPSED_LABELS_KEY, type SidebarView } from './session-labels.ts';
import type { LabelMutation, SessionLabel } from '../../../packages/protocol/src/labels.ts';
import { FileContext, type FileUploadHandle } from './FileAttachment.tsx';
import { PreviewComments } from './PreviewComments.tsx';
import { PreviewSessionContext, FilePreviewHost, TiledFileWorkspace, PreviewTray } from './FilePreviewDialog.tsx';
import { FileChangesContext, type FileChange } from './file-changes.ts';
import { canPopIn, popIn, popOut, usePopIn } from './popout.ts';
import { fileApi } from './files.ts';
import { uploadQueued } from './background-uploads.ts';
import { expandUploads, uploadProblem, type UploadAttachment } from './upload-draft.ts';
import { composerPayload, oversize, tooLarge, unpackComposer } from './composer-content.ts';
import { SecretDialog } from './SecretInput.tsx';
import { useFileDrop } from './useFileDrop.ts';
import { DeliveryMode } from './DeliveryMode.tsx';
import { SessionHarness } from './SessionHarness.ts';
import { acpHarness, harnessLabel, supportsHarnessHandoff, supportsCompaction, supportsExtensionReload, nativeIdentity, nativeHarness, type NativeHarness } from '../../../packages/protocol/src/native-harness.ts';
import { delivery, DeliveryModes, type DeliveryModeValue } from './delivery-mode.ts';
import { groupByRecent, readRecentGroups, writeRecentGroups, RECENT_GROUPS_KEY } from './recent-groups.ts';
import { ProjectsPanel, ProjectSelect } from './ProjectsPanel.tsx';
import { projectGroups, projectPath } from './project-view.ts';
import { ProjectGroups, readCollapsedProjects, visibleProjectGroups } from './ProjectGroups.tsx';
import type { ProjectMutation, ProjectState } from '../../../packages/protocol/src/projects.ts';
import { DeferredReload } from './DeferredReload.tsx';
import { ReloadManager } from './ReloadManager.tsx';
import { reloadJob, type ReloadJob } from '../../../packages/protocol/src/reloads.ts';
import type { Wakeup } from '../../../packages/protocol/src/wakeups.ts';
import { WakeupList } from './WakeupList.tsx';
import { ComposerStatus, sessionActivity, type ActivitySummary } from './ComposerStatus.tsx';
import { NativeDialog, TerminalUiNotice } from './NativeDialog.tsx';
import { ComposerSettings, PendingSettingsBar } from './ComposerSettings.tsx';
import { answeredSince, ProviderFailureNotice, ProviderUsageReadout, recordedFailure } from './ProviderUsage.tsx';
import { providerAttentionKey, readSeenProviderErrors, rememberProviderError } from './provider-attention.ts';
import { buttonOnlyComposer } from './composerKeyboard.ts';
import { liveSubagentCount, Subagents } from './Subagents.tsx';
import { PeerSettings } from './PeerSettings.tsx';
import { FOLLOWUP_KEY, FollowupStore, messageStorageError, type SavedFollowup } from './followups.ts';
import { FollowupBackups } from './FollowupBackups.tsx';
import { DRAFT_CHANGED_EVENT, DraftStore, draftStorageError, questionShape, type DraftAnswer, type ConversationScope } from './drafts.ts';
import { SavedInputs } from './SavedInputs.tsx';
import { useSelectionAnchor } from './useSelectionAnchor.ts';
import { useSelectedSearch } from './useSelectedSearch.ts';
import { searchStatus } from './search-status.ts';
import { ExternalSearchResults, SearchMatchMeta } from './ExternalSearchResults.tsx';
import { parseThreadCommand } from './SlashCommands.tsx';
import { ConversationHistory, legacyMessageIds, messageNode, readTree, treeIndex } from './SessionTree.tsx';
import { ControlActivity } from './ControlActivity.tsx';
import { MigrateSession } from './MigrateSession.tsx';
import { ResumeSession } from './ResumeSession.tsx';
import { draftAttachments } from './DraftAttachments.tsx';
import { ComposerInput, insertFileReference, uploadUnavailableReason } from './ComposerInput.tsx';
import { SessionFiles } from './SharedFiles.tsx';
import { ConversationGoal } from './ConversationGoal.tsx';
import { useAgentMail } from './AgentMail.tsx';
import { MailCardsContext, mailCards } from './mail-cards.tsx';
import { SessionMail } from './SessionMail.tsx';
import { PushSettings, disablePush } from './PushSettings.tsx';
import { treePage } from '../../../packages/protocol/src/tree.ts';
import { CommandMenu, type MenuGroup } from './CommandMenu.tsx';
import { ActionIcon } from './ActionIcon.tsx';
import { FooterSection } from './FooterSection.tsx';
import { Appearance } from './Appearance.tsx';
import { ProviderLoginPanel } from './ProviderLogin.tsx';
import { SidebarControl } from './SidebarControl.tsx';
import { SettingsButton } from './SettingsDialog.tsx';
import { TemplatesPanel } from './TemplatesPanel.tsx';
import { OPEN_APPROVALS, SessionWorkspacePicker, WorkspaceApprovals, WorkspaceSettings } from './Workspaces.tsx';
import { HarnessMark, displayTitle } from './HarnessMark.tsx';
import { DEFAULT_WORKSPACE, type Workspace, type WorkspaceMutation, type WorkspaceRule } from '../../../packages/protocol/src/workspaces.ts';
import { SessionOrder } from './session-order.ts';
import { StableSessionList } from './StableSessionList.tsx';
import { VirtualSessionList, type VirtualItem } from './VirtualSessionList.tsx';
import { JumpDialog } from './JumpDialog.tsx';
import { DispatcherAsk } from './DispatcherAsk.tsx';
import { SessionFocusBar } from './SessionFocusBar.tsx';
import { OPEN_WORK_GROUPS } from './open-work.ts';
import { WorkBoard, WorkBoardHeader } from './WorkBoard.tsx';
import { WORK_BOARD_VIEW_ID, buildWorkBoard, isSessionUnread, readBoardLayoutPref, writeBoardLayoutPref, type BoardLayoutPref, type WorkBoardFilters } from './work-board.ts';
import type { SessionReviewState, SessionSuggestion } from '../../../packages/protocol/src/work.ts';
import { JumpHistory } from './jump-history.ts';
import { InlineMarkdown, SafeMarkdown } from './SafeMarkdown.tsx';
import { CopyIdentifier } from './CopyIdentifier.tsx';
import { Segmented } from './CommandControls.tsx';
import { SidebarGroupHeader } from './SidebarGroupHeader.tsx';
import { ConversationCards } from './ConversationCards.tsx';
import { SessionPanel } from './SessionPanel.tsx';
import { Scratchpad } from './Scratchpad.tsx';
import { PaneHeading } from './PaneHeading.tsx';
import { WorkflowBoard } from './WorkflowBoard.tsx';
import { WorkflowLibrary } from './WorkflowLibrary.tsx';
import { ChannelsPanel } from './ChannelsPanel.tsx';
import { LinksMenu, useJumpLinks } from './LinksMenu.tsx';
import { LinksPanel } from './LinksPanel.tsx';
import { canonicalSession, sessionForAddress, sessionIdentity } from './session-link.ts';
import { OpenSessionLink, SessionMessageJump } from './SessionNavigation.tsx';
import { SessionMentionSource } from './SessionMentionInput.tsx';
import { parseSessionMentionAddress, projectMentions, rawMentionRange, visibleMentionCaret } from './session-mentions.ts';
import { jumpConversations } from './jump-search.ts';
import { MessageQueue, transcriptEchoes, type SubmittedMessage } from './MessageQueue.tsx';
import { useComposerSize } from './useComposerSize.ts';
import { attachTranscriptScroll } from './transcript-scroll.ts';
import { openPaneActions, useSessionSwipe, useSwipeClose } from './useSessionSwipe.ts';
import { threadShortcuts, useSessionKeyboard, type ComposerFocus } from './useSessionKeyboard.ts';
import { LinkedSessions } from './LinkedSessions.tsx';
import { NEW_SESSIONS_KEY, readNewSessions } from './launch-attention.ts';
import { ContentCache, HistoryCache, CONTENT_FRESH_MS, currentContent, fetchContent, retainAgyView, matchesContent, type ContentSnapshot } from './content-cache.ts';
import { BackgroundContent } from './background-content.ts';
import { nextHumanBatch, nextSteering, retryRefused, sameConversation, steeringTarget, type QueuedSteering } from './steering.ts';
import { chooseSetting, nextSetting, reconcileSettings, SETTING_COALESCE_MS, type PendingSettings, loadSettings, saveSettings } from './settings.ts';
import { ActivityTimeline, BackgroundTool, Conversation } from './SessionTimeline.tsx';
import { dispatcherResultHint } from '../../../packages/protocol/src/dispatcher.ts';
import { DISPATCHER_MODEL, DISPATCHER_NAME, canonicalDispatcher, dispatcherBrief, findDispatcher, isDispatcher } from './dispatcher.ts';
import { SidebarUsage, USAGE_VIEW_ID, UsagePane } from './SidebarUsage.tsx';
import { InPageAlerts } from './InPageAlerts.tsx';
import { dashboardMessage, findNotificationPane } from './notification-routing.ts';
import { insertMessageReply, parseMessageReply, replyPreviewExcerpt, withReplyContext } from './message-reply.ts';
import type { ActivityEntry, ContentEntry, LiveContent, Control, Summary, QuestionRequest, QuestionResponse, TodoTask, SessionSearchMatch, SessionSearchResults } from '../../../packages/protocol/src/index.ts';
import { historyPage, slashText } from '../../../packages/protocol/src/index.ts';
import { Select } from './CommandControls.tsx';
import { serverNow, setServerClockOffset } from './server-clock.ts';
import { requestFailure } from './network.ts';
interface Session { scratchpad?: boolean; tags?: Record<string, string>; thread?: ThreadInfo; commandBytes?: number; claudeBusyModes?: boolean; humanBatch?: boolean; turnRedirect?: boolean; agySkip?: { requested: boolean; running?: boolean }; filePreviews?: boolean; bridgeReload?: boolean; handoffFrom?: string; id: string; machine: string; runtime: string; localId: string; workspaceId?: string; labelId?: string; summary: Summary; lastSeen: number; status: string; orderAt?: number; controllable: boolean; messageChannels?: boolean; resumable?: boolean; migration?: boolean; resumeUnavailable?: string; advancedControls?: boolean; cancelTools?: boolean; backgroundTools?: boolean; modelWhileBusy?: boolean; thinkingControls?: boolean; thinkingWhileBusy?: boolean; files?: boolean; largeFileReads?: boolean; largeFiles?: boolean; uploadResume?: boolean; folderApproval?: boolean; tree?: boolean; branchSessions?: boolean; providerUsage?: boolean; subagentSupport?: boolean; subagents?: import('../../../packages/protocol/src/subagents.ts').SubagentMeta & { confirmedAt?: number }; slashCommands?: import('zod').infer<typeof import('../../../packages/protocol/src/index.ts').slashDescriptor>[]; lifecycle?: { detach: boolean; end: boolean; newSession?: boolean; clearContext?: boolean; restart?: boolean; compact?: boolean }; navigation?: { command: string; source: string }; activity: ActivityEntry[]; content?: ContentMeta; question?: QuestionRequest; todos?: TodoTask[]; review?: SessionReviewState; }
interface ContentMeta { mode: LiveContent['mode']; connected: boolean; generation: string; since: number; gaps: number; evicted: number; rowCount: number; compactRowCount?: number; revision?: string; }
type EndedHold = { id: string; machine: string; localId: string; index: number; row: Session };
function holdEndedSession(list: Session[], all: Session[], hold: EndedHold | null, machine: string): Session[] {
  if (!hold || machine && hold.machine !== machine || list.some(row => sameConversation(row, hold))) return list;
  const row = all.find(row => row.id === hold.id) ?? all.find(row => sameConversation(row, hold)) ?? hold.row;
  return [...list, row.status === 'online' ? { ...row, status: 'offline', controllable: false, lifecycle: undefined } : row];
}
function freezeEndedSession<T extends Session>(list: T[], hold: EndedHold | null): T[] {
  if (!hold) return list;
  const current = list.findIndex(row => sameConversation(row, hold));
  if (current < 0) return list;
  const target = Math.max(0, Math.min(hold.index, list.length - 1));
  if (current === target) return list;
  const next = [...list]; const [row] = next.splice(current, 1); next.splice(target, 0, row); return next;
}
const pinKey = conversationKey;
const NO_FILE_CHANGES: FileChange[] = [];
interface Inventory { fileChanges?: FileChange[]; mailVersion?: number; dashboardRequests?: { id: string; action: 'open' | 'resume' | 'notify'; session: string; at: number; launched?: true; show?: 'notify'; text?: string }[]; threadResumeOffers?: ThreadResumeOffer[]; familyEnds?: FamilyEnd[]; pins?: { machine: string; localId: string }[]; modelLists?: Record<string, string[]>; harnessSwitches?: HarnessSwitch[]; harnessHandoff?: boolean; workspaces?: Workspace[]; workspaceRules?: WorkspaceRule[]; workspaceApprovalCount?: number; projectState?: ProjectState; multipartUploads?: boolean; sessionTemplates?: boolean; commandReceipts?: boolean; pinnedModels?: string[]; pinnedModelsRevision?: number; labels?: SessionLabel[]; labelsVersion?: number; reloads?: ReloadJob[]; wakeups?: Wakeup[]; suggestions?: SessionSuggestion[]; serverTime?: number; launchSessions?: boolean; localLaunchSessions?: boolean; localLaunchTarget?: { id?: string; label: string; harnesses?: NativeHarness[] }; launchTargets?: { harnesses?: NativeHarness[]; id: string; label: string; named?: boolean; migration?: boolean }[]; sessions: Session[]; machines: { id: string; label: string; revoked: number; peers?: number }[]; commands: { id: string; session: string; kind: string; status: string; created: number }[]; }
const loadSidebarUsage = (signal: AbortSignal) => api('usage-overview', undefined, signal);
async function api(path: string, body?: unknown, signal?: AbortSignal) {
  // A mail decision or a direct-send grant can take the bridge's 45s plus the queue reads (5s each).
  const timeout = AbortSignal.timeout(path === 'agent-mail/decide' || path === 'agent-mail/session' ? 60_000 : 20_000);
  const response = await fetch(`/api/${path}`, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  const result = await response.json().catch(() => { if (response.ok) throw new Error('The coordinator sent an unreadable response.'); return {}; });
  if (!response.ok) throw Object.assign(new Error(requestFailure(response.status, result)), { status: response.status });
  return result;
}
const requestConversationRecords = (session: string, signal: AbortSignal) => api('conversation-records', { session }, signal);
const requestLinkedSessions = (_offset: number, signal: AbortSignal) => api('linked-sessions', undefined, signal);
const QUICK_FILTERS = [{ dimension: 'connection', value: 'connected', label: 'Online' }, { dimension: 'activity', value: 'waiting', label: 'Waiting' }, { dimension: 'activity', value: 'busy', label: 'Busy' }, { dimension: 'activity', value: 'idle', label: 'Idle' }] as const;
const SIDEBAR_VIEWS = [{ value: 'recent', label: 'Recent' }, { value: 'labels', label: 'Labels' }, { value: 'projects', label: 'Projects' }] as const satisfies readonly { value: SidebarView; label: string }[];
const sessionName = (session: Session) => session.thread?.title || displayTitle(session.summary.name) || session.summary.cwd.split(/[\\/]/).filter(Boolean).slice(-2).join('/') || 'Untitled session';
function EnrollmentGuide() {
  return <details className="enrollment-guide"><summary><ActionIcon name="chevron-right" />How to authorize a machine</summary>
    <p>Run these steps in separate terminals, outside Pi. Commands assume a built repository checkout on each host.</p>
    <ol>
      <li><strong>On the coordinator host</strong><p>Set <code>ENROLLMENT_FILE</code> to a new file in a protected, user-local directory (directory mode 0700, outside any project). Create a one-time token:</p><pre><code>node apps/coordinator/dist/cli.js enroll-token "$ENROLLMENT_FILE"</code></pre></li>
      <li><strong>On the Pi host</strong><p>Securely transfer the file here (file mode 0600, parent 0700). Set <code>ENROLLMENT_FILE</code> to its local path and <code>COORDINATOR_ORIGIN</code> to your configured HTTPS Tailnet origin. HTTP loopback is only for Pi on the coordinator host, using the configured public origin or an explicitly enabled local agent origin. Replace the example machine label as needed.</p><pre><code>{'node packages/pi-extension/dist/enroll.js "$COORDINATOR_ORIGIN" "$ENROLLMENT_FILE" \'My machine\'\npi install "$PWD/packages/pi-extension"'}</code></pre></li>
      <li><strong>Return to the original TUI</strong><p>Delete the consumed token file. Start Pi normally or run <code>/reload</code> in an existing TUI. Check the connection with <code>/starchoir status</code>.</p></li>
    </ol>
    <p>Tokens expire after ten minutes and work once. Never paste tokens or machine keys into Pi, a URL, a shell argument or a project file. Keep machine configuration user-local. Designed for Earendil Pi 1.x on Node 24+; available features depend on the Pi runtime.</p>
  </details>;
}
function TodoPanel({ tasks }: { tasks: TodoTask[] }) {
  const active = tasks.filter(task => task.status !== 'completed');
  const completed = tasks.filter(task => task.status === 'completed');
  if (!tasks.length) return <p>No tasks reported.</p>;
  const items = (rows: TodoTask[]) => <ul className="todo-list">{rows.map(task => <li key={task.id} data-status={task.status}>
    <ActionIcon name={task.status === 'in_progress' ? 'task-active' : task.status === 'completed' ? 'success' : 'task-pending'} /><span className="sr-only">{task.status === 'in_progress' ? 'In progress: ' : task.status === 'completed' ? 'Done: ' : 'Pending: '}</span>
    <span className="todo-id">#{task.id}</span>{' '}<span>{task.subject}{task.blockedBy?.length ? <small> · after #{task.blockedBy.join(', #')}</small> : null}</span>
  </li>)}</ul>;
  return <div className="dialog-stack">{items(active)}{completed.length > 0 && <section><h3>Completed ({completed.length})</h3>{items(completed)}</section>}</div>;
}
function SessionTools({ session, online, now, goalReady, run, openWork }: { session: Session; online: boolean; now: number; goalReady: boolean; run: (command: string) => Promise<boolean>; openWork?: Omit<React.ComponentProps<typeof SessionFocusBar>, 'focus'> }) {
  const [objective, setObjective] = useState('');
  const entries: MenuGroup['entries'] = [];
  const goal = session.summary.goal;
  if (session.slashCommands?.some(command => command.name === 'goal')) entries.push({ id: 'goal', label: goal ? `Goal · ${goal.status}` : 'Goal',
    panel: <ConversationGoal goal={goal} ready={goalReady} run={run} objective={objective} setObjective={setObjective} /> });
  const focus = session.summary.focus && session.summary.focus.state !== 'idle' ? session.summary.focus : undefined;
  const focusTitle = focus ? OPEN_WORK_GROUPS.find(group => group.state === focus.state)?.title ?? focus.state : '';
  // The panel is a modal: close it first, then act once the dialog has handed focus back to its opener.
  if (focus && openWork) entries.push({ id: 'open-work', label: `Open work · ${focusTitle}`, panel: (close: () => void) => <SessionFocusBar focus={focus} {...openWork}
    reply={() => { close(); setTimeout(openWork.reply, 0); }} queue={text => { openWork.queue(text); close(); }} /> });
  const tasks = session.todos;
  const taskCount = tasks ? `${tasks.filter(task => task.status === 'completed').length}/${tasks.length}` : undefined;
  if (tasks) entries.push({ id: 'tasks', label: `Tasks · ${taskCount} done`, panel: <TodoPanel tasks={tasks} /> });
  const meta = session.subagents;
  const agents = liveSubagentCount(meta, !!session.subagentSupport && online, now);
  if (session.subagentSupport) entries.push({ id: 'subagents', label: `Subagents · ${agents === undefined ? 'status unknown' : `${agents} active`}`,
    panel: <Subagents session={session.id} supported online={online} meta={meta} now={now} load={signal => api('subagents', { session: session.id }, signal)} /> });
  const bg = online ? session.summary.background : undefined;
  const backgroundLabel = bg ? `Background jobs: ${bg.jobs}${bg.blocking ? ' · waiting' : ''}` : '';
  if (bg) entries.push({ id: 'background', label: backgroundLabel, panel: <section><p>{bg.jobs} running background {bg.jobs === 1 ? 'job' : 'jobs'} (shell jobs and async runs).</p><p>{bg.subscriptions} active wait subscriptions.{bg.blocking ? ' The session is waiting for background work.' : ''}</p></section> });
  const taskLabel = taskCount ? `Tasks: ${taskCount} done` : 'Tasks unavailable';
  const agentLabel = agents === undefined ? 'Subagent count unavailable' : `Active subagents: ${agents}`;
  const focusLabel = focus ? `Open work: ${focusTitle}` : '';
  return <CommandMenu placement="toolbar" align="end" label="Session tools" title={['Session tools', focusLabel, taskLabel, agentLabel, backgroundLabel].filter(Boolean).join(' · ')} description={[focusLabel, taskLabel, agentLabel, backgroundLabel].filter(Boolean).join('. ')}
    triggerContent={<>{focus && <span className="tool-count open-work-count" data-state={focus.state} role="img" aria-label={focusLabel}><ActionIcon name="open-work" /></span>}<span className="tool-count" role="img" aria-label={taskLabel}><ListTodo aria-hidden="true" />{taskCount && <Count>{taskCount}</Count>}</span>
      <span className="tool-count" role="img" aria-label={agentLabel}><UsersRound aria-hidden="true" />{agents !== undefined && <Count>{agents}</Count>}</span>{bg && <span className="tool-count" role="img" aria-label={backgroundLabel}><Terminal aria-hidden="true" /><Count>{bg.jobs}</Count></span>}</>}
    groups={[{ label: 'This session', entries }]} />;
}
type QuestionnaireProps = { request: QuestionRequest; session: string; available: boolean; questionRef: React.RefObject<HTMLElement | null>; draftScope?: ConversationScope; drafts?: DraftStore };
/** ask_form requests carry a form; everything else is a Pi questionnaire. */
export function Questionnaire(props: QuestionnaireProps) {
  const { request } = props;
  return request.form ? <AskForm {...props} request={{ ...request, form: request.form }} answer={response => api('question-answer', { session: props.session, response })} /> : <PiQuestionnaire {...props} />;
}
function PiQuestionnaire({ request, session, available, questionRef, draftScope, drafts: providedDrafts }: QuestionnaireProps) {
  const scope = draftScope ?? { machine: 'questionnaire', localId: session };
  const [drafts] = useState(() => { try { return providedDrafts ?? new DraftStore(window.localStorage); } catch { return undefined; } });
  const shape = questionShape(request.questions);
  const [restored] = useState(() => {
    try {
      if (!drafts) throw new Error('Storage unavailable');
      const value = drafts.read(scope, 'question', request.id)?.value;
      return { saved: value?.kind === 'question' && value.shape === shape ? value : undefined, error: value?.kind === 'question' && value.shape !== shape ? 'Question changed. Saved answers are in Saved inputs; review before answering.' : '' };
    } catch { return { saved: undefined, error: 'Saved answers could not be loaded. Keep this tab open and copy your input before refreshing.' }; }
  });
  type Answers = Record<number, { selected: number[]; custom: string; notes: string }>;
  const [answers, updateAnswers] = useState<Answers>(restored.saved?.answers ?? {});
  const answersRef = useRef(answers);
  const [globalNote, updateGlobalNote] = useState(restored.saved?.globalNote ?? '');
  const globalNoteRef = useRef(globalNote);
  const [saveError, setSaveError] = useState(restored.error);
  const deliveryRef = useRef(restored.saved?.delivery ?? 'draft');
  const [held, setHeld] = useState(deliveryRef.current !== 'draft');
  const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  function persist(next: Answers, note: string, delivery = deliveryRef.current) {
    try {
      if (!drafts) throw new Error('Storage unavailable');
      const saved: Record<string, DraftAnswer> = Object.fromEntries(Object.entries(next).map(([index, answer]) => [index, { ...answer, labels: answer.selected.map(i => request.questions[Number(index)]?.options[i]?.label ?? '') }]));
      drafts.save(scope, { kind: 'question', id: request.id, shape, answers: saved, globalNote: note, delivery }); setSaveError(''); return true;
    } catch (error) { setSaveError(draftStorageError(error)); return false; }
  }
  function setAnswers(update: React.SetStateAction<Answers>) { const next = typeof update === 'function' ? update(answersRef.current) : update; answersRef.current = next; updateAnswers(next); persist(next, globalNoteRef.current); }
  function setGlobalNote(note: string) { globalNoteRef.current = note; updateGlobalNote(note); persist(answersRef.current, note); }
  const [customOpen, setCustomOpen] = useState<Record<number, boolean>>({});
  const [noteOpen, setNoteOpen] = useState<Record<number, boolean>>({});
  const [globalNoteOpen, setGlobalNoteOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState('');
  const send = async (cancelled: boolean) => {
    if (sending || !available || held) return;
    const response: QuestionResponse = { id: request.id, cancelled, answers: cancelled ? [] : request.questions.flatMap((_question, questionIndex) => {
      const answer = answers[questionIndex];
      if (!answer || (!answer.selected.length && !answer.custom.trim())) return [];
      return [{ questionIndex, selected: answer.selected, ...(answer.custom.trim() && (!answer.selected.length || request.questions[questionIndex].multiSelect) ? { custom: answer.custom.trim() } : {}), ...(answer.notes.trim() ? { notes: answer.notes.trim() } : {}) }];
    }), ...(!cancelled && globalNote.trim() ? { globalNote: globalNote.trim() } : {}) };
    if (!cancelled && !response.answers.length && !response.globalNote) { setStatus('Choose an option, enter a custom answer or add a note first.'); return; }
    if (!persist(answersRef.current, globalNoteRef.current, 'uncertain')) return;
    deliveryRef.current = 'uncertain'; setHeld(true); setSending(true); setStatus('');
    try { await api('question-answer', { session, response }); if (!alive.current) return; deliveryRef.current = 'acknowledged'; persist(answersRef.current, globalNoteRef.current, 'acknowledged'); }
    catch { /* Leave the answer unconfirmed until the operator checks Pi. */ }
    finally { if (alive.current) setSending(false); }
  };
  return <section className="questionnaire" ref={questionRef} aria-labelledby="questionnaire-title"><h2 id="questionnaire-title">Pi is asking you</h2>
    <p className="muted">Answer here or in the terminal. First answer wins.</p>
    {request.questions.map((question, index) => <fieldset key={index}><legend><div className="question-heading"><span><span className="eyebrow">{question.header}</span> <InlineMarkdown text={question.question} /></span><span className="question-answer-tools">
        <QuestionFieldToggle kind="answer" index={index} open={!!customOpen[index]} value={answers[index]?.custom} toggle={() => setCustomOpen(previous => ({ ...previous, [index]: !previous[index] }))} />
        <QuestionFieldToggle kind="note" index={index} open={!!noteOpen[index]} value={answers[index]?.notes} toggle={() => setNoteOpen(previous => ({ ...previous, [index]: !previous[index] }))} />
      </span></div></legend>
      <div className="question-options">{question.options.map((option, optionIndex) => <div className="question-choice" key={optionIndex}><label className="question-option"><input type={question.multiSelect ? 'checkbox' : 'radio'} name={`question-${request.id}-${index}`} checked={(answers[index]?.selected ?? []).includes(optionIndex)} onChange={() => setAnswers(previous => {
        const before = previous[index] ?? { selected: [], custom: '', notes: '' };
        const selected = question.multiSelect ? (before.selected.includes(optionIndex) ? before.selected.filter(i => i !== optionIndex) : [...before.selected, optionIndex]) : [optionIndex];
        return { ...previous, [index]: { ...before, selected, custom: before.custom } };
      })} /><span><strong><InlineMarkdown text={option.label} /></strong><small><InlineMarkdown text={option.description ?? ''} /></small></span></label>{option.preview && <details className="question-preview"><summary aria-label={`Preview for ${option.label}`}>Preview</summary><div className="question-preview-body"><SafeMarkdown text={option.preview} /></div></details>}</div>)}</div>
      {customOpen[index] && <label className="question-custom">Your own answer (optional)<RichTextarea value={answers[index]?.custom ?? ''} onChange={text => setAnswers(previous => ({ ...previous, [index]: { selected: question.multiSelect || !text.trim() ? previous[index]?.selected ?? [] : [], notes: previous[index]?.notes ?? '', custom: text } }))}/></label>}
      {noteOpen[index] && <label className="question-custom">Note for this question (optional)<RichTextarea value={answers[index]?.notes ?? ''} onChange={text => setAnswers(previous => ({ ...previous, [index]: { selected: previous[index]?.selected ?? [], custom: previous[index]?.custom ?? '', notes: text } }))}/></label>}
    </fieldset>)}
    {globalNoteOpen && <label className="question-custom">Global note (optional)<RichTextarea value={globalNote} onChange={text => setGlobalNote(text)}/></label>}
    <div className="question-actions"><button type="button" className="primary" disabled={!available || sending || held} onClick={() => void send(false)}>Submit answers</button><button type="button" disabled={!available || sending || held} onClick={() => void send(true)}>Decline</button><QuestionFieldToggle kind="note" open={globalNoteOpen} value={globalNote} toggle={() => setGlobalNoteOpen(previous => !previous)} /></div>
    {saveError && <div className="warning" role="alert"><p>{saveError}</p><button type="button" disabled={sending} onClick={() => persist(answersRef.current, globalNoteRef.current)}>Retry saving answers</button></div>}
    {held && <div className="answer-receipt" data-state={sending ? 'sending' : deliveryRef.current}>
      <ActionIcon name={sending ? 'send' : deliveryRef.current === 'acknowledged' ? 'check' : 'warning'} />
      <div role="status"><strong>{sending ? 'Sending answer…' : deliveryRef.current === 'acknowledged' ? 'Answer sent' : 'Delivery unconfirmed'}</strong>
        {!sending && <p>{deliveryRef.current === 'acknowledged' ? 'Waiting for Pi to close this question.' : 'Pi may already have your answer. Check the terminal before trying again. Nothing will be resent automatically.'}</p>}
      </div>
      {!sending && <button type="button" onClick={() => {
        if (!window.confirm('Have you checked that Pi still needs an answer? This unlocks submission without sending anything.')) return;
        if (persist(answersRef.current, globalNoteRef.current, 'draft')) { deliveryRef.current = 'draft'; setHeld(false); }
      }}>Unlock submission</button>}
    </div>}
    <p role="status" className="notice">{status}</p>
  </section>;
}
function SessionFacts({ session, machineName }: { session: Session; machineName: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const clock = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(clock); }, []);
  const seen = Math.max(0, Math.floor((now - session.lastSeen) / 1000));
  const lastSeen = seen < 60 ? `${seen}s ago` : seen < 3600 ? `${Math.floor(seen / 60)} min ago` : new Date(session.lastSeen).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
  return <section className="sheet-section" aria-labelledby="session-details-heading"><h3 id="session-details-heading">Details</h3><dl className="sheet-facts"><dt>Harness</dt><dd>{harnessLabel(nativeIdentity(session.localId)?.harness)}</dd><dt>Working directory</dt><dd><code>{session.summary.cwd}</code></dd>{session.summary.tmuxSession && <><dt>tmux session</dt><dd><CopyIdentifier label="Tmux session" value={session.summary.tmuxSession} /></dd></>}<dt>Branch</dt><dd>{session.summary.branch ? <code>{session.summary.branch}</code> : '—'}</dd><dt>Model</dt><dd>{session.summary.model ? <CopyIdentifier label="Model ID" value={session.summary.model} /> : '—'}</dd><dt>Thinking</dt><dd>{session.summary.thinking ?? '—'}</dd><dt>Last seen</dt><dd>{lastSeen}</dd><dt>Machine</dt><dd>{machineName}</dd><dt>Machine ID</dt><dd><CopyIdentifier label="Machine ID" value={session.machine} /></dd><dt>Coordinator session</dt><dd><CopyIdentifier label="Coordinator session ID" value={session.id} /></dd><dt>Local session</dt><dd><CopyIdentifier label="Local session ID" value={session.localId} /></dd><dt>Runtime</dt><dd><CopyIdentifier label="Runtime ID" value={session.runtime} /></dd></dl></section>;
}
function SessionActivity({ session, commands, available, clockOffset }: { session: Session; commands: Inventory['commands']; available: boolean; clockOffset: number }) {
  return <div className="sheet-disclosures"><ControlActivity session={session.id} commands={commands} />{session.content?.mode === 'live' && session.activity.length > 0 && <section className="sheet-section lifecycle-details" aria-labelledby="session-activity-log-heading"><h3 id="session-activity-log-heading">Activity log</h3><ActivityTimeline rows={session.activity} confirmed={available} clockOffset={clockOffset} flat /></section>}</div>;
}
/** Conversations offline this long leave the sidebar; search, Jump and Restore still reach them. */
const AUTO_ARCHIVE_MS = 30 * 86_400_000;
const SIDEBAR_OPEN_KEY = 'starchoir.sidebar-open.v1';
// Each browser tab keeps its own choice; a new tab starts from the last choice made in any tab.
function readSidebarOpen() { try { return (window.sessionStorage.getItem(SIDEBAR_OPEN_KEY) ?? window.localStorage.getItem(SIDEBAR_OPEN_KEY)) !== 'closed'; } catch { return true; } }
function writeSidebarOpen(open: boolean) { try { const value = open ? 'open' : 'closed'; window.sessionStorage.setItem(SIDEBAR_OPEN_KEY, value); window.localStorage.setItem(SIDEBAR_OPEN_KEY, value); } catch { /* The choice still applies to this page. */ } }
/** A reload would cut off audio or video in a preview or the miniplayer. */
function mediaPlaying() { return [...document.querySelectorAll<HTMLMediaElement>('audio,video')].some(media => !media.paused && !media.ended); }
interface TextStore { get: () => string; set: (value: string) => void; subscribe: (listener: () => void) => () => void }
function createTextStore(initial: string): TextStore {
  let value = initial; const listeners = new Set<() => void>();
  return { get: () => value, set: next => { if (next === value) return; value = next; for (const listener of listeners) listener(); }, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); } };
}
/** Renders the composer from the live text store, so typing re-renders only the field. */
function LiveComposer({ store, render }: { store: TextStore; render: (text: string) => React.ReactElement }) {
  return render(React.useSyncExternalStore(store.subscribe, store.get, store.get));
}
export function App() { return <SessionRouter><SessionWorkspace /></SessionRouter>; }
function SessionWorkspace() {
  const coordinatorName = document.documentElement.dataset.coordinatorName || 'Starchoir';
  const navigate = useNavigate();
  const { machine = '', session: runtimeRoute = '' } = useParams<'machine' | 'session'>();
  const locationSearch = useLocation().search;
  const threadRoute = threadParam(locationSearch) ?? '';
  const conversationRef = new URLSearchParams(locationSearch).get('conversation');
  const [loggedIn, setLoggedIn] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [voicePair, setVoicePair] = useState(readVoiceLink);
  useEffect(() => {
    if (voicePair && window.location.hash.startsWith('#voice=')) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  }, [voicePair]);
  const [authError, setAuthError] = useState(false);
  const [authRetry, setAuthRetry] = useState(0);
  const [signingIn, setSigningIn] = useState(false);
  const [restoredWorkspace, setRestoredWorkspace] = useState(readTabWorkspace);
  const [inventory, setData] = useState<Inventory>({ sessions: [], machines: [], commands: [] });
  const mail = useAgentMail(loggedIn ? inventory.mailVersion : undefined, api);
  const showMail = useRef(mail.show); showMail.current = mail.show;
  const mailByConversation = React.useMemo(() => mailCards(mail.inbox, item => showMail.current(item)), [mail.inbox]);
  const mailCardsFor = React.useCallback((conversation: string) => mailByConversation.get(conversation) ?? [], [mailByConversation]);
  const addressedSession = React.useMemo(() => {
    const address = conversationRef && parseSessionMentionAddress(conversationRef);
    return address ? sessionForAddress(address, inventory.sessions) : undefined;
  }, [conversationRef, inventory.sessions]);
  const route = runtimeRoute || addressedSession?.id || '';
  const projection = React.useMemo(() => switchView(inventory.sessions, inventory.harnessSwitches ?? []), [inventory.sessions, inventory.harnessSwitches]);
  const selected = projection.resolve(route), switching = projection.handoffFor(route);
  const logical = switching?.logical ?? selected;
  const logicalScope = inventory.sessions.find(row => row.id === logical);
  const inSwitch = !!switching && (switching.phase !== 'complete' || !!switching.hold) && switching.phase !== 'stopped';
  const showRuntimeControls = !inSwitch || !!switching?.switched;
  const data = React.useMemo(() => ({ ...inventory, sessions:projection.sessions }),[inventory,projection]);
  useEffect(() => { if (logical && (logical !== route || addressedSession)) navigate(sessionPath(machine, logical, threadRoute), { replace: true }); }, [logical, route, threadRoute, machine, navigate, addressedSession]);
  function rememberReloads(jobs: ReloadJob[]) { setData(previous => ({ ...previous, reloads: [...new Map([...(previous.reloads ?? []), ...jobs].map(job => [job.id, job])).values()] })); }
  async function queueReloads(id: string, sessions: string[], kind: 'reload' | 'restart' = 'reload') { const jobs = reloadJob.array().parse((await api('reloads', { id, sessions, kind })).jobs); rememberReloads(jobs); return jobs; }
  async function cancelWakeups(ids: string[]) { await api('wakeup-cancel', { ids }); }
  async function loadOlderReloads(after?: { updated: number; id: string } | null) {
    const page = await api(`reloads/older${after ? `?${new URLSearchParams({ updated: String(after.updated), id: after.id })}` : ''}`);
    const next = page.next as { updated?: unknown; id?: unknown } | null;
    return { jobs: reloadJob.array().parse(page.jobs), next: typeof next?.updated === 'number' && typeof next.id === 'string' ? { updated: next.updated, id: next.id } : null };
  }
  async function cancelReloads(ids: string[]) { const jobs = reloadJob.array().parse((await api('reloads/cancel', { ids })).jobs); rememberReloads(jobs); return jobs; }
  const [searchQuery, updateSearchQuery] = useState('');
  const [workspaceFilter, setWorkspaceFilter] = useState('');
  const [allLinkedCount, setLinkedCount] = useState(0);
  const [allLinkedMachines, setLinkedMachines] = useState<{ id: string; label: string }[]>([]);
  const linkedCount = workspaceFilter ? 0 : allLinkedCount;
  const linkedMachines = workspaceFilter ? [] : allLinkedMachines;
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchDraft, setDispatchDraft] = useState('');
  const [jumpOpen, setJumpOpen] = useState(false); const jumpLinkEntries = useJumpLinks();
  const [boardOpen, setBoardOpen] = useState(() => !!restoredWorkspace && tiles(restoredWorkspace.layout).some(group => group.views.includes(WORK_BOARD_VIEW_ID)));
  const [usageOpen, setUsageOpen] = useState(() => !!restoredWorkspace && tiles(restoredWorkspace.layout).some(group => group.views.includes(USAGE_VIEW_ID)));
  const [usageExpanded, setUsageExpanded] = useState(false);
  const [boardExpanded, setBoardExpanded] = useState(false);
  const [boardLayoutPref, setBoardLayoutPref] = useState<BoardLayoutPref>(readBoardLayoutPref);
  const [boardFilters, setBoardFilters] = useState<WorkBoardFilters>({});
  const [draftsTick, setDraftsTick] = useState(0);
  useEffect(() => {
    const bump = () => setDraftsTick(value => value + 1);
    window.addEventListener(DRAFT_CHANGED_EVENT, bump);
    window.addEventListener('storage', bump);
    return () => { window.removeEventListener(DRAFT_CHANGED_EVENT, bump); window.removeEventListener('storage', bump); };
  }, []);
  const jumpSelection = useRef<string>(undefined);
  const [messageJump, setMessageJump] = useState<React.ContextType<typeof SessionMessageJump>>();
  const [searchFocus, setSearchFocus] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const { edit: setSearchQuery, select: selectSearchResult } = useSelectedSearch(searchQuery, updateSearchQuery, loggedIn);
  const [searchResults, setSearchResults] = useState<(SessionSearchResults & { query: string; machine: string; workspaceFilter: string })>();
  const [searchError, setSearchError] = useState(false);
  const query = searchQuery.trim();
  const [selectionEpoch, setSelectionEpoch] = useState(0);
  // `conversation`: an existing Dispatcher being resumed; otherwise `id` is the launch of a new one.
  const [pendingDispatch, setPendingDispatch] = useState<{ id: string; text: string; draft: string; conversation?: { machine: string; localId: string } }>();
  const [pendingLaunch, setPendingLaunch] = useState<{ id: string; selected: string; machine: string; epoch: number; fresh?: boolean; branch?: boolean }>();
  const [startingSwitch,setStartingSwitch] = useState(false);
  const handoffTrigger = useRef<HTMLElement | null>(null);
  const [handoff, setHandoff] = useState<HandoffIntent>();
  useEffect(() => { if (!loggedIn) setHandoff(undefined); }, [loggedIn]);
  const [openedLaunch, setOpenedLaunch] = useState<string>();
  const [newSessions, setNewSessions] = useState(readNewSessions);
  useEffect(() => { if (!loggedIn) return; try { if (newSessions.length) window.localStorage.setItem(NEW_SESSIONS_KEY, JSON.stringify(newSessions)); else window.localStorage.removeItem(NEW_SESSIONS_KEY); } catch { /* Attention remains available in this tab. */ } }, [loggedIn, newSessions]);
  useEffect(() => { const changed = (event: StorageEvent) => { if (event.key === NEW_SESSIONS_KEY) setNewSessions(readNewSessions()); }; window.addEventListener('storage', changed); return () => window.removeEventListener('storage', changed); }, []);
  // Steer fits every state: it starts Pi when idle and cuts in after the current step when busy.
  // The choice is saved per conversation and defaults to steer for conversations without one.
  const [deliveryModes] = useState(() => { try { return new DeliveryModes(window.localStorage); } catch { return new DeliveryModes(); } });
  const [preferredMode, updateMode] = useState<DeliveryModeValue>('steer');
  const modeRef = useRef(preferredMode);
  const [recoveryRevision, setRecoveryRevision] = useState(0);
  function applyMode(next: DeliveryModeValue) { modeRef.current = next; updateMode(next); }
  function setMode(next: DeliveryModeValue) { applyMode(next); if (draftScope.current) deliveryModes.write(draftScope.current, next); if (draftScope.current) { try { if (!drafts) throw new Error('Storage unavailable'); drafts.save(draftScope.current, { kind: 'composer', text: composerPayload(textRef.current, attachmentsRef.current, replyRef.current), mode: next, fileScope: fileScope.current, ...(attachmentsRef.current.length ? { attachments: attachmentsRef.current } : {}) }); setDraftError(''); } catch (error) { setDraftError(draftStorageError(error, 'input')); } } }
  const [text, setAppText] = useState('');
  // Typing updates the field through a small store; the whole dashboard re-renders with the new text only after a
  // short pause (or at once when emptiness or a slash command changes), because one render per keystroke was slow.
  const liveText = useRef(createTextStore(''));
  const typingTimer = useRef<number | undefined>(undefined); const flushTyping = useRef<(() => void) | undefined>(undefined);
  function updateText(next: string) { window.clearTimeout(typingTimer.current); typingTimer.current = undefined; liveText.current.set(next); setAppText(next); }
  const [cleaningUploads, setCleaningUploads] = useState(false);
  const [attachments, updateAttachments] = useState<UploadAttachment[]>([]);
  const fileScope = useRef<string | undefined>(undefined);
  const attachmentsRef = useRef<UploadAttachment[]>([]);
  const [reply, updateReply] = useState<string>();
  const replyRef = useRef<string | undefined>(undefined);
  const textRef = useRef('');
  const draftScope = useRef<ConversationScope | undefined>(undefined);
  const [drafts] = useState(() => { try { return new DraftStore(window.localStorage); } catch { return undefined; } });
  const [pendingSwitchInput, setPendingSwitchInput] = useState<{handoff:string;id:string;text:string}>();
  useLayoutEffect(() => {
    try { const raw = switching && window.sessionStorage.getItem(`starchoir-switch-input:${switching.id}`); setPendingSwitchInput(raw ? JSON.parse(raw) : undefined); }
    catch { setDraftError('Could not read switch receipt. Check coordinator inputs before sending.'); }
  },[switching?.id]);
  const [draftError, setDraftError] = useState('');
  function updateComposer(next: string, items: UploadAttachment[], reference?: string) {
    for (const item of attachmentsRef.current) if (!items.some(row => row.id === item.id)) uploader.current?.discard(item.id);
    fileScope.current = items.length || reference || draftAttachments(next).length ? fileScope.current ?? session?.localId : undefined;
    attachmentsRef.current = items; updateAttachments(items);
    if (!next && !items.length) setComposerExpanded(false);
    replyRef.current = reference; updateReply(reference);
    const previous = textRef.current; textRef.current = next; liveText.current.set(next);
    const settle = () => {
      typingTimer.current = undefined; setAppText(textRef.current);
      if (!draftScope.current) return;
      try { if (!drafts) throw new Error('Browser storage unavailable'); drafts.save(draftScope.current, { kind: 'composer', text: composerPayload(textRef.current, attachmentsRef.current, replyRef.current), mode: modeRef.current, fileScope: fileScope.current, ...(attachmentsRef.current.length ? { attachments: attachmentsRef.current } : {}) }); setDraftError(''); }
      catch (error) { setDraftError(draftStorageError(error, 'input')); }
    };
    window.clearTimeout(typingTimer.current);
    flushTyping.current = undefined;
    if (next && previous && next.startsWith('/') === previous.startsWith('/')) { flushTyping.current = settle; typingTimer.current = window.setTimeout(settle, 250); return; }
    settle();
  }
  function setText(next: string) { updateComposer(next, attachmentsRef.current, replyRef.current); }
  function restoreComposer(payload: string, uploads?: UploadAttachment[]) {
    const restored = unpackComposer(payload, uploads);
    updateComposer(restored.text, restored.attachments, restored.reply);
  }
  const [lifecycleAction, setLifecycleAction] = useState<{ id: string; session: string; machine: string; localId: string; at: number }>();
  // `thread`: the navigation replaces the thread open in the child lane, which follows it.
  const [pendingNavigation, setPendingNavigation] = useState<{ id: string; machine: string; source: string; at: number; prefill?: string; thread?: boolean; clear?: boolean }>();
  const [notice, setNotice] = useState('');
  const [cancelRequest, setCancelRequest] = useState<{ id: string; session: string }>();
  const [lastUpdate, setLastUpdate] = useState(0);
  const loadedBuild = useRef<string | undefined>(undefined); const [updateReady, setUpdateReady] = useState(false);
  const [now, setNow] = useState(Date.now()); const awaitingInventory = useRef(false);
  const [sending, setSending] = useState(false);
  const [outbox, updateOutbox] = useState<QueuedSteering[]>([]);
  const backgroundUploads = useRef(new Map<string, AbortController>());
  useEffect(() => { if (!loggedIn) { for (const controller of backgroundUploads.current.values()) controller.abort(); backgroundUploads.current.clear(); } }, [loggedIn]);
  useEffect(() => () => { for (const controller of backgroundUploads.current.values()) controller.abort(); backgroundUploads.current.clear(); }, []);
  const outboxRef = useRef<QueuedSteering[]>([]);
  const [followups] = useState(() => { try { return new FollowupStore(window.localStorage); } catch { return undefined; } });
  const [savedFollowups, setSavedFollowups] = useState<SavedFollowup[]>([]);
  const [storageProblem, setStorageProblem] = useState(false);
  const persistenceReady = useRef(false);
  const loadAttempted = useRef(false);
  const authEpoch = useRef(0);
  const authenticated = useRef(false);
  useEffect(() => () => { authEpoch.current++; persistenceReady.current = false; authenticated.current = false; }, []);
  function setOutbox(update: React.SetStateAction<QueuedSteering[]>, preserveInput = false) {
    const before = outboxRef.current;
    let after = typeof update === 'function' ? update(before) : update;
    if (after.length && !persistenceReady.current) { setNotice('Messages cannot be saved yet. Check browser storage before sending.'); return false; }
    try {
      if (persistenceReady.current && followups) {
        followups.queue(before, after); setStorageProblem(false); setSavedFollowups([...followups.rows]);
        const local = new Map(after.map(row => [row.id, row]));
        after = followups.pending().filter(row => local.has(row.id)).map(row => ({ ...row, ...(row.uploads?.length && !backgroundUploads.current.has(row.id) && local.get(row.id)?.uploadStatus !== 'uploading' ? { uploadStatus: 'attention' as const } : {}), afterInventory: local.get(row.id)?.afterInventory, state: local.get(row.id)?.state === 'sending' && row.state === 'uncertain' ? 'sending' as const : row.state }));
      }
    } catch (error) { if (preserveInput) { outboxRef.current = after; updateOutbox(after); } setStorageProblem(true); setNotice(`Could not save messages on this device. ${messageStorageError(error)} ${preserveInput ? 'Your latest queue edit is NOT saved.' : 'Your draft is still visible.'} Keep this tab open and copy or export input before attempting recovery. Nothing new was sent.`); return false; }
    const kept = new Set(after.map(row => row.id)); for (const row of before) if (!kept.has(row.id)) { backgroundUploads.current.get(row.id)?.abort(); backgroundUploads.current.delete(row.id); }
    outboxRef.current = after; updateOutbox(after); return true;
  }
  // Another tab changed the saved queue: drop what it dismissed or delivered so it does not linger here.
  useEffect(() => {
    const change = (event: StorageEvent) => {
      if ((event.key !== FOLLOWUP_KEY && event.key !== null) || !persistenceReady.current || !followups) return;
      try {
        followups.load(); setSavedFollowups([...followups.rows]);
        // Only adopt removals: picking up another tab's queued rows could send them from both tabs.
        const pending = new Set(followups.pending().map(row => row.id));
        const next = outboxRef.current.filter(row => pending.has(row.id));
        if (next.length !== outboxRef.current.length) { outboxRef.current = next; updateOutbox(next); }
      } catch { setStorageProblem(true); }
    };
    window.addEventListener('storage', change); return () => window.removeEventListener('storage', change);
  }, [followups]);
  function acknowledgeFollowups(ids: Set<string>, received = false) {
    try { if (persistenceReady.current && followups) { if (received) followups.confirm(ids); else followups.acknowledge(ids); setStorageProblem(false); setSavedFollowups([...followups.rows]); } return true; }
    catch { setStorageProblem(true); setNotice('The session acknowledged this message, but its local backup could not be updated. Check the conversation before retrying.'); return false; }
  }
  useEffect(() => {
    if (!loggedIn) {
      if (authenticated.current) { authenticated.current = false; authEpoch.current++; persistenceReady.current = false; loadAttempted.current = false; outboxRef.current = []; updateOutbox([]); setSavedFollowups([]); queueDispatching.current = false; setSending(false); }
      return;
    }
    if (!authenticated.current) { authenticated.current = true; authEpoch.current++; }
    if (!lastUpdate || loadAttempted.current) return;
    loadAttempted.current = true;
    try {
      if (!followups) throw new Error('Storage unavailable');
      followups.load(); persistenceReady.current = true; setStorageProblem(false); setSavedFollowups([...followups.rows]);
      const restored = followups.pending(); const safe = restored.map(row => row.uploads?.length ? { ...row, uploadStatus: 'attention' as const } : row); followups.queue(restored, safe); setSavedFollowups([...followups.rows]); outboxRef.current = safe; updateOutbox(safe);
    } catch { setStorageProblem(true); setNotice('Saved messages could not be loaded. Copy or export important text before explicitly clearing storage; no new messages will be sent without saving.'); }
  }, [loggedIn, lastUpdate, followups]);
  const [settings, setSettings] = useState<PendingSettings[]>(() => { try { return loadSettings(window.localStorage); } catch { return []; } });
  useEffect(() => { try { saveSettings(window.localStorage, settings); } catch { /* Settings still apply from this tab. */ } }, [settings]);
  const controlBoundary = useRef('');
  const queueDispatching = useRef(false);
  const [queuedHere, setQueuedHere] = useState<SubmittedMessage[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(() => window.matchMedia ? !window.matchMedia('(max-width:700px)').matches && readSidebarOpen() : false);
  // The last choice made with the toggle holds across reloads and across a narrow window growing wide again. A phone still starts at the workspace.
  const toggleSidebar = (next: boolean) => { setSidebarOpen(next); writeSidebarOpen(next); };
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  const [wideActions, setWideActions] = useState(() => window.matchMedia?.('(min-width:1450px)').matches ?? false);
  useEffect(() => { const media = window.matchMedia?.('(min-width:1450px)'); if (!media) return; const update = () => setWideActions(media.matches); media.addEventListener?.('change', update); return () => media.removeEventListener?.('change', update); }, []);
  const [compactBar, setCompactBar] = useState(() => window.matchMedia?.('(max-width:700px)').matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.('(max-width:700px)'); if (!media) return;
    const update = () => { setCompactBar(media.matches); setSidebarOpen(!media.matches && readSidebarOpen()); };
    media.addEventListener?.('change', update); return () => media.removeEventListener?.('change', update);
  }, []);
  const mobileSidebar = compactBar && sidebarOpen;
  const sidebarSwipe = useSwipeClose(mobileSidebar, () => setSidebarOpen(false));
  const wasMobileSidebar = useRef(false);
  useLayoutEffect(() => {
    if (compactBar && mobileSidebar !== wasMobileSidebar.current) sidebarToggleRef.current?.focus({ preventScroll: true });
    wasMobileSidebar.current = mobileSidebar;
  }, [compactBar, mobileSidebar]);
  const [sidebarView, setSidebarView] = useState<SidebarView>(readSidebarView);
  const [recentGroups, setRecentGroups] = useState(() => readRecentGroups(window.localStorage));
  function changeRecentGroups(value: boolean) { setRecentGroups(value); writeRecentGroups(window.localStorage, value); }
  useEffect(() => { const change = (event: StorageEvent) => { if (event.key === RECENT_GROUPS_KEY || event.key === null) setRecentGroups(readRecentGroups(window.localStorage)); }; window.addEventListener('storage', change); return () => window.removeEventListener('storage', change); }, []);
  const [collapsedProjects, setCollapsedProjects] = useState(readCollapsedProjects);
  const [collapsedLabels, setCollapsedLabels] = useState(readCollapsedLabels);
  const [windowFocus, setWindowFocusState] = useState(readWindowFocus);
  const [familyModes, setFamilyModes] = useState(readFamilyModes);
  const setWindowFocus = (focus?: WindowFocus) => { writeWindowFocus(focus); setWindowFocusState(focus); };
  function setFamilyMode(root: Session, mode: FamilyMode) { setFamilyModes(previous => { const next = new Map(previous); next.delete(conversationKey(root)); next.set(conversationKey(root), mode); writeFamilyModes(next); return next; }); }
  function toggleLabelGroup(id: string) { setCollapsedLabels(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); try { window.localStorage.setItem(COLLAPSED_LABELS_KEY, JSON.stringify([...next])); } catch { /* Collapsing still works without persistence. */ } return next; }); }
  const [archived, setArchived] = useState<string[]>(() => { try { const a=JSON.parse(localStorage.getItem('starchoir.sidebar.archive') || '[]'); return Array.isArray(a) ? a.filter(x=>typeof x==='string') : []; } catch { return []; } });
  // Restored by hand although auto-archived; such a conversation stays in the sidebar.
  const [kept, setKept] = useState<string[]>(() => { try { const a=JSON.parse(localStorage.getItem('starchoir.sidebar.keep') || '[]'); return Array.isArray(a) ? a.filter(x=>typeof x==='string') : []; } catch { return []; } });
  const archiveKey = (s:Session) => conversationKey(s);
  const archivedSet = React.useMemo(() => new Set(archived), [archived]), keptSet = React.useMemo(() => new Set(kept), [kept]);
  const autoArchived = (s:Session) => s.status === 'offline' && Math.max(s.orderAt ?? 0, s.lastSeen) < Date.now() - AUTO_ARCHIVE_MS;
  const isArchived = useCallback((s:Session) => (s.thread?.parent ? threadHidden(s) : !!s.thread?.archived) || archivedSet.has(archiveKey(s)) || !keptSet.has(archiveKey(s)) && autoArchived(s), [archivedSet, keptSet]);
  async function setPins(pins: { machine: string; localId: string }[]) {
    setData(previous => ({ ...previous, pins }));
    try { const result = await api('pins', { pins }); setData(previous => ({ ...previous, pins: result.pins })); }
    catch { setNotice('Could not save the pinned sessions.'); }
  }
  // Moves a pinned family before or after another one; the pins are saved as the family roots in the shown order.
  const placePin = (dragged: string, target: Session, before: boolean) => {
    const row = data.sessions.find(item => item.id === dragged); const pins = row && movePin(data.pins ?? [], families, row, target, before);
    if (pins) void setPins(pins);
  };
  // Unpinning drops every pinned member of the family, so the family leaves the Pinned section.
  const togglePin = (s: Session) => { const pins = data.pins ?? []; setPins(familyPinned(pins, families, s) ? unpinFamily(pins, families, s) : [...pins, { machine: s.machine, localId: s.localId }]); };
  async function toggleArchive(s:Session) {
    const key = archiveKey(s), restore = !!s.thread?.archived || isArchived(s);
    const nextArchived = archived.filter(x => x !== key);
    const nextKept = restore && autoArchived(s) ? [...kept.filter(x => x !== key), key] : kept.filter(x => x !== key);
    try {
      if (!restore || s.thread?.archived) await threadMutation({ action: 'archive', session: s.id, archived: !restore });
      localStorage.setItem('starchoir.sidebar.archive', JSON.stringify(nextArchived)); localStorage.setItem('starchoir.sidebar.keep', JSON.stringify(nextKept));
      setArchived(nextArchived); setKept(nextKept);
    } catch { setNotice('Could not save the sidebar archive.'); }
  }
  const [cleanupOpen,setCleanupOpen]=useState(false);
  const [idleHours,setIdleHours]=useState('24');
  const endingBatch=useRef(false);
  const [batchActive,setBatchActive]=useState(false);
  const endRequests=useRef(new Map<string,string>());
  const [,renderEndRequests]=useState(0);
  const [sessionFilters, setSessionFilters] = useState<SessionFilters>(readSessionFilters);
  const [endedHold, setEndedHold] = useState<EndedHold | null>(null);
  function changeSessionFilters(value: SessionFilters) { setSessionFilters(value); try { window.localStorage.setItem(SESSION_FILTERS_KEY, JSON.stringify(value)); } catch { /* Filtering still works without persistence. */ } }
  useEffect(() => { const change = (event: StorageEvent) => { if (event.key === SESSION_FILTERS_KEY || event.key === null) setSessionFilters(decodeSessionFilters(event.newValue)); }; window.addEventListener('storage', change); return () => window.removeEventListener('storage', change); }, []);
  function changeSidebarView(value: SidebarView) { setSidebarView(value); try { window.localStorage.setItem(SIDEBAR_VIEW_KEY, value); } catch { /* The view still works without persistence. */ } }
  async function changeWorkspace(mutation: WorkspaceMutation, target?: Session) {
    const epoch = authEpoch.current;
    const result = await api('workspaces', mutation) as { workspaces: Workspace[]; workspaceRules?: WorkspaceRule[]; created?: Workspace };
    if (epoch !== authEpoch.current || !authenticated.current) return;
    setData(previous => ({ ...previous, workspaces: result.workspaces, workspaceRules: result.workspaceRules, sessions: mutation.action === 'assign' && target ? previous.sessions.map(row => sameConversation(row, target) ? { ...row, workspaceId: mutation.workspaceId } : row) : previous.sessions }));
    return result.created;
  }
  async function createWorkspace(name: string) {
    const created = await changeWorkspace({ action: 'create', name });
    if (!created) throw new Error('Workspace creation was not confirmed.');
    return created;
  }
  async function changeLabel(mutation: LabelMutation) { const epoch = authEpoch.current; const state = await api('labels', mutation) as LabelState; if (epoch === authEpoch.current && authenticated.current) setData(previous => applyLabelState(previous, state)); }
  const pinnedRevision = useRef(0); useEffect(() => { if (data.pinnedModelsRevision !== undefined) pinnedRevision.current = data.pinnedModelsRevision; }, [data.pinnedModelsRevision]);
  async function changePinnedModels(models: string[]) {
    const epoch = authEpoch.current;
    const result = await api('pinned-models', { models, revision: pinnedRevision.current }) as { models: string[]; revision: number };
    pinnedRevision.current = result.revision;
    if (epoch === authEpoch.current && authenticated.current) setData(previous => ({ ...previous, pinnedModels: result.models, pinnedModelsRevision: result.revision }));
  }
  useEffect(() => { const change = (event: StorageEvent) => { if (event.key === SIDEBAR_VIEW_KEY) setSidebarView(event.newValue === 'labels' || event.newValue === 'projects' ? event.newValue : 'recent'); }; window.addEventListener('storage', change); return () => window.removeEventListener('storage', change); }, []);
  const projectState: ProjectState = data.projectState ?? { projects: [], assignments: [], revision: 0, bretto: { configured: false } };
  const windowFocusName = !windowFocus ? '' : windowFocus.kind === 'project' ? projectState.projects.find(row => row.id === windowFocus.id)?.name ?? 'a project' : (() => { const root = data.sessions.find(row => conversationKey(row) === windowFocus.key); return root ? sessionName(root) : 'a thread group'; })();
  async function changeProjects(mutation: ProjectMutation) { const result = await api('projects', mutation) as Partial<ProjectState>; if (result.projects && result.assignments) setData(previous => ({ ...previous, projectState: { projects: result.projects!, assignments: result.assignments!, revision: result.revision ?? 0, bretto: result.bretto ?? previous.projectState?.bretto ?? { configured: false } } })); }
  async function brettoRequest(body: { action: 'connect'; boardUrl: string; token?: string } | { action: 'sync' } | { action: 'disconnect' }) { const result = await api('bretto', body) as { ok: boolean; error?: string; state?: ProjectState }; if (result.state) setData(previous => ({ ...previous, projectState: result.state })); return result; }
  const sessionSwipe = useSessionSwipe(!sidebarOpen, () => setSidebarOpen(true), openPaneActions);
  const [contentCache] = useState(() => new ContentCache()); const [historyCache] = useState(() => new HistoryCache());
  const [dataSaver, setDataSaver] = useState(() => { try { return readDataSaver(window.localStorage, !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData); } catch { return false; } });
  const backgroundContent = useRef<BackgroundContent | undefined>(undefined);
  useEffect(() => {
    if (!loggedIn) return;
    const updater = new BackgroundContent(contentCache); backgroundContent.current = updater;
    return () => { updater.dispose(); if (backgroundContent.current === updater) backgroundContent.current = undefined; };
  }, [loggedIn, contentCache]);
  useEffect(() => { if (loggedIn) backgroundContent.current?.update(dataSaver ? [] : data.sessions, selected); }, [loggedIn, data.sessions, selected, dataSaver]);
  const [view, setView] = useState<ContentSnapshot>();
  useEffect(() => { if (!loggedIn) { contentCache.clear(); historyCache.clear(); setView(undefined); } }, [loggedIn, contentCache, historyCache]);
  const selectedRef = useRef('');
  const sessionHeading = useRef<HTMLHeadingElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const [conversationControls, setConversationControls] = useState<HTMLDivElement | null>(null);
  const questionRef = useRef<HTMLElement>(null);
  const readerAtBottom = useRef(true);
  const orderHold = React.useRef<{ key: string; id: string; machine: string; localId: string; orderAt?: number } | undefined>(undefined);
  const leftHold = React.useRef<{ key: string; id: string; machine: string; localId: string } | undefined>(undefined);
  const pendingBumps = React.useRef(new Set<string>());
  const [sessionOrder] = useState(() => { try { return new SessionOrder(window.localStorage); } catch { return new SessionOrder(); } });
  const [jumpHistory] = useState(() => { try { return new JumpHistory(window.localStorage); } catch { return new JumpHistory(); } });
  useEffect(() => {
    let alive = true; let publishedUpdate = 0; let timer: ReturnType<typeof setTimeout>; let etag: string | undefined; let cachedInventory: Inventory | undefined; let ordered: Inventory['sessions'] | undefined; let failures = 0; let running = false; let refresh = false; const controller = new AbortController();
    const poll = async () => {
      if (running) { refresh = true; return; } running = true;
      const epoch = authEpoch.current;
      try {
        const result = await fetchInventory<Inventory>(etag && cachedInventory ? { etag, inventory: cachedInventory } : undefined, controller.signal);
        if (!alive || epoch !== authEpoch.current) return;
        failures = 0; etag = result.etag; const inventory = result.inventory;
        // A different dashboard build after a deploy: reload a background tab at once, offer it otherwise.
        if (result.build) { if (!loadedBuild.current) loadedBuild.current = result.build; else if (result.build !== loadedBuild.current) { if (document.visibilityState === 'hidden' && !mediaPlaying()) window.location.reload(); else setUpdateReady(true); } }
        if (inventory) {
          if (inventory.sessions !== cachedInventory?.sessions || !ordered) ordered = sessionOrder.sort(inventory.sessions);
          const sessions = ordered;
          cachedInventory = inventory;
          try { drafts?.clearCompletedQuestions(inventory.sessions.flatMap(session => session.question ? [{ machine: session.machine, localId: session.localId, id: session.question.id }] : [])); } catch { /* Storage failures must not hide live sessions or discard unsent answers. */ }
          setData(previous => reconcileLabelInventory(previous, { ...inventory, sessions }));
        } else if (result.serverTime !== undefined) setData(previous => ({ ...previous, serverTime: result.serverTime }));
        // An unchanged inventory re-renders the dashboard only while something waits for a fresh one, or to keep the stale check current.
        const at = Date.now(); if (inventory || awaitingInventory.current || at - publishedUpdate >= 10_000) { publishedUpdate = at; setLastUpdate(at); }
        setAuthChecked(true); setAuthError(false); setLoggedIn(true);
      }
      catch (e) { if (alive && epoch === authEpoch.current) { if ((e as { status?: number }).status === 401) { setAuthChecked(true); setAuthError(false); setLoggedIn(false); } else { if ((e as { resetInventory?: boolean }).resetInventory) { etag = undefined; cachedInventory = undefined; } failures++; setAuthError(true); } } }
      finally { running = false; if (alive) { const immediate = refresh; refresh = false; timer = setTimeout(poll, immediate ? 0 : inventoryPollDelay(failures, document.visibilityState === 'hidden')); } }
    };
    const wake = () => { if (document.visibilityState === 'hidden') return; clearTimeout(timer); void poll(); };
    window.addEventListener('online', wake); document.addEventListener('visibilitychange', wake);
    void poll();
    return () => { alive = false; controller.abort(); clearTimeout(timer); window.removeEventListener('online', wake); document.removeEventListener('visibilitychange', wake); };
  }, [loggedIn, sessionOrder, drafts, authRetry]);
  useEffect(() => {
    setSearchResults(undefined); setSearchError(false);
    if (!loggedIn || !query) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await api('search', { query, ...(machine ? { machine } : {}), ...(workspaceFilter ? { workspaceId: workspaceFilter } : {}) }, controller.signal) as SessionSearchResults;
        if (!controller.signal.aborted) { setSearchResults({ ...result, query, machine, workspaceFilter }); setSearchError(false); }
      } catch { if (!controller.signal.aborted) setSearchError(true); }
      finally { if (!controller.signal.aborted) timer = setTimeout(poll, dataSaver ? 30_000 : 10_000); }
    };
    timer = setTimeout(poll, 350);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [loggedIn, query, machine, dataSaver, workspaceFilter]);
  useEffect(() => {
    setQueuedHere(previous => {
      if (!previous.length) return previous;
      const entries = previous.flatMap(item => {
        const current = data.sessions.find(entry => entry.id === item.session);
        if (current?.status !== 'online' || Date.now() - (item.receivedAt ?? item.createdAt) > 10 * 60_000) return [];
        const command = data.commands.find(c => c.id === item.id && c.session === item.session);
        const delivery = command?.status === 'invoked' ? 'invoked' as const : item.delivery;
        return [{ ...item, delivery, createdAt: command?.created ?? item.createdAt }];
      });
      // Remember matches across pane changes, compacted transcripts and refreshed queue previews.
      for (const id of new Set(entries.filter(item => !item.echoId).map(item => item.session))) {
        const rows = (view?.session === id ? view : contentCache.peek(id))?.content?.rows;
        if (!rows) continue;
        const group = entries.filter(item => item.session === id);
        const echoes = transcriptEchoes(rows, group);
        for (const item of group) item.echoId = echoes.get(item.id);
      }
      return entries;
    });
  }, [data.sessions, data.commands, view, contentCache]);
  const session = data.sessions.find(session => session.id === selected);
  const native = session && nativeIdentity(session.localId);
  const destination = switching?.destination && inventory.sessions.find(s => s.id === switching.destination);
  const claudeTarget = native?.harness === 'claude' ? session : destination && nativeIdentity(destination.localId)?.harness === 'claude' ? destination : undefined;
  const nativeCapture = !!native && session?.content?.mode === 'live';
  const contentMeta = session?.content;
  // Content latency must not delay inventory freshness or reconnect dispatch.
  useEffect(() => {
    selectedRef.current = selected;
    if (!selected || !loggedIn) { setView(undefined); return; }
    contentCache.select(selected);
    let cached: ContentSnapshot | undefined = contentCache.get(selected);
    if (!matchesContent(cached, contentMeta) && !retainAgyView(session?.localId, cached, contentMeta)) { contentCache.delete(selected); cached = undefined; }
    // Native row and body identities survive a socket epoch. Keep the selected reader
    // mounted while its replacement snapshot is in flight. Never reuse it across sessions.
    setView(previous => cached ?? (nativeCapture && previous?.session === selected ? previous : undefined));
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>; let running = false; let refresh = false; let failures = 0;
    const poll = async () => {
      if (running) { refresh = true; return; } running = true;
      try {
        const next = await fetchContent(selected, cached, controller.signal);
        if (!controller.signal.aborted) {
          failures = 0;
          // The offline lineage tail is shorter than the runtime capture already on screen.
          if (retainAgyView(session?.localId, cached, contentMeta) && next.content?.generation === 'persisted') return;
          cached = next; contentCache.put(next); setView(next);
        }
      } catch { failures++; /* Keep the cached view until the next tick. */ }
      finally { running = false; if (!controller.signal.aborted) { const immediate = refresh; refresh = false; timer = setTimeout(poll, immediate ? 0 : inventoryPollDelay(failures, document.visibilityState === 'hidden')); } }
    };
    const wake = () => { if (document.visibilityState === 'hidden') return; clearTimeout(timer); void poll(); };
    window.addEventListener('online', wake); document.addEventListener('visibilitychange', wake); void poll();
    return () => { controller.abort(); clearTimeout(timer); window.removeEventListener('online', wake); document.removeEventListener('visibilitychange', wake); };
  }, [selected, loggedIn, nativeCapture, session?.localId, contentMeta?.generation, contentMeta?.mode, contentMeta?.connected, contentCache]);
  const cachedView = contentCache.peek(selected);
  const snapshot = view?.session === selected && matchesContent(view, contentMeta) ? view : matchesContent(cachedView, contentMeta) ? cachedView : undefined;
  const currentView = React.useMemo(() => currentContent(snapshot, contentMeta, lastUpdate), [snapshot, contentMeta?.connected, lastUpdate]);
  const retainedView = view?.session === selected ? view : retainAgyView(session?.localId, cachedView, contentMeta) ? cachedView : undefined;
  const liveView = currentView?.mode === 'live' ? currentView : nativeCapture && retainedView?.content?.mode === 'live' ? { ...retainedView.content, connected: false } : undefined;
  const harnessName = harnessLabel(native?.harness);
  const mode = inSwitch || acpHarness(native?.harness) ? 'prompt' : preferredMode;
  const nativeQueue = !!native && session?.summary.nativeQueue === true;
  const [mirrored,setMirrored] = useState<SubmittedMessage[]>([]);
  const queueRevision = data.commands.filter(c=>c.session===selected && ['prompt','steer','follow_up','redirect'].includes(c.kind) && ['accepted','invoked'].includes(c.status)).map(c=>c.id+c.status).join('/');
  useEffect(()=>{
    if(!loggedIn || !selected || !queueRevision || session?.status!=='online' || session.content?.mode!=='live' || session.summary.state==='idle' && !session.summary.pending){setMirrored([]);return;}
    const ctrl=new AbortController();void api('queue-preview',{session:selected},ctrl.signal).then(r=>{if(!ctrl.signal.aborted)setMirrored(r.items??[]);}).catch(()=>{if(!ctrl.signal.aborted)setMirrored([]);});return ()=>ctrl.abort();
  },[loggedIn,selected,queueRevision,session?.status,session?.content?.mode,session?.summary.state,session?.summary.pending]);
  const transcriptRows = liveView?.rows ?? (view?.session === selected ? view?.content?.rows : undefined);
  const submitted = React.useMemo(() => {
    const merged = new Map<string, SubmittedMessage>();
    for (const item of [...mirrored, ...queuedHere]) if (item.session === selected) merged.set(item.id, item);
    const items = [...merged.values()].sort((a, b) => a.createdAt - b.createdAt);
    if (!items.length) return items;
    const echoes = transcriptEchoes(transcriptRows ?? [], items);
    return items.filter(item => !echoes.has(item.id));
  }, [transcriptRows, selected, mirrored, queuedHere]);
  // Only an exact transcript ID can settle an in-flight command here. Text matching above is for previews.
  useEffect(() => {
    if (!outboxRef.current.length) return;
    const shown = new Set((transcriptRows ?? []).filter(({ row }) => row.kind === 'message' && row.role === 'user').map(({ row }) => row.id));
    const delivered = new Set(outboxRef.current.filter(row => (row.state === 'uncertain' || row.state === 'sending') && shown.has(row.id)).map(row => row.id));
    if (!delivered.size) return;
    if (setOutbox(previous => previous.filter(row => !delivered.has(row.id)))) acknowledgeFollowups(delivered, true);
  }, [transcriptRows, outbox]);
  const [seenProviderErrors, setSeenProviderErrors] = useState(readSeenProviderErrors);
  const selectedFailure = session ? providerAttentionKey(session) : '';
  useEffect(() => { if (selectedFailure) setSeenProviderErrors(previous => previous.includes(selectedFailure) ? previous : rememberProviderError(previous, selectedFailure)); }, [selectedFailure]);
  useEffect(() => { if (!loggedIn) setEndedHold(null); else if (endedHold && session && !sameConversation(session, endedHold)) setEndedHold(null); }, [loggedIn, endedHold, session?.machine, session?.localId]);
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [composerGrown, setComposerGrown] = useState(false);
  const messageInput = useComposerSize(text, session?.id, composerExpanded, setComposerGrown);
  useEffect(() => { setComposerExpanded(false); }, [session?.id]);
  const focusedConversation = useRef('');
  useEffect(() => {
    if (!loggedIn || !selected) { focusedConversation.current = ''; return; }
    if (!session) return;
    const identity = JSON.stringify([session.machine, session.localId]);
    if (focusedConversation.current === identity) return;
    if (!focusedConversation.current && focusedPane.current !== 'main' || document.querySelector('dialog[open],[role="dialog"]')) { focusedConversation.current = identity; return; }
    if (buttonOnlyComposer()) sessionHeading.current?.focus({ preventScroll: true });
    else { if (!messageInput.current || messageInput.current.disabled) return; messageInput.current.focus({ preventScroll: true }); }
    focusedConversation.current = identity;
  }, [loggedIn, selected, session?.machine, session?.localId, sending, messageInput]);
  useEffect(() => {
    if (jumpOpen || !jumpSelection.current) return;
    const pane = document.getElementById(tabPanelId('workspace', jumpSelection.current));
    jumpSelection.current = undefined;
    (pane?.querySelector<HTMLElement>('.composer textarea:not(:disabled)') ?? pane)?.focus({ preventScroll: true });
  }, [jumpOpen]);
  const uploader = useRef<FileUploadHandle>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  useLayoutEffect(() => {
    // Save the last keystrokes to the conversation they were typed in before the scope moves on.
    if (typingTimer.current !== undefined) { window.clearTimeout(typingTimer.current); flushTyping.current?.(); }
    draftScope.current = loggedIn && logicalScope ? { machine: logicalScope.machine, localId: logicalScope.localId } : undefined;
    fileScope.current = undefined; attachmentsRef.current = []; updateAttachments([]); replyRef.current = undefined; updateReply(undefined);
    if (!draftScope.current) { textRef.current = ''; updateText(''); applyMode('steer'); setDraftError(''); return; }
    applyMode(deliveryModes.read(draftScope.current, native && native.harness !== 'claude' ? 'prompt' : 'steer'));
    try {
      if (!drafts) throw new Error('Storage unavailable');
      textRef.current = ''; updateText('');
      const saved = drafts.read(draftScope.current, 'composer');
      const value = saved?.value.kind === 'composer' ? saved.value : undefined;
      const restored = unpackComposer(value?.text ?? '', value?.attachments); attachmentsRef.current = restored.attachments; updateAttachments(restored.attachments); replyRef.current = restored.reply; updateReply(restored.reply);
      if (restored.attachments.length || restored.reply || draftAttachments(restored.text).length) fileScope.current = value?.fileScope ?? draftScope.current.localId;
      textRef.current = restored.text; updateText(textRef.current); setDraftError('');
    } catch { setDraftError('Saved input could not be loaded. Keep this tab open and export your input before refreshing.'); }
  }, [loggedIn, logicalScope?.machine, logicalScope?.localId, deliveryModes]);
  const agyPositions = React.useMemo(() => new Map<string, number>(), [loggedIn]);
  const positions = acpHarness(native?.harness) ? agyPositions : undefined;
  useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    if (session && workspace && !positions?.has(session.id)) workspace.scrollTop = workspace.scrollHeight;
  }, [session?.id]);
  useSelectionAnchor(workspaceRef, session?.id, selectionEpoch, positions);
  // Conversation attaches its own controller once the live transcript is available.
  const liveTranscript = session?.content?.mode === 'live' && !!liveView;
  useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    if (!session || !workspace || liveTranscript) return;
    return attachTranscriptScroll(workspace, { rows: '.activity li', state: { current: !positions?.has(session.id) } }).dispose;
  }, [session?.id, liveTranscript]);
  useEffect(() => {
    if (!pendingLaunch) return;
    if (!loggedIn || !pendingLaunch.fresh && (selected !== pendingLaunch.selected || machine !== pendingLaunch.machine || selectionEpoch !== pendingLaunch.epoch)) { setPendingLaunch(undefined); return; }
    const command = pendingLaunch.branch ? data.commands.find(row => row.id === pendingLaunch.id) : undefined;
    if (command && !['accepted', 'invoked', 'uncertain'].includes(command.status)) { setPendingLaunch(undefined); setNotice('Branch could not be started. The original session is unchanged.'); return; }
    const matches = data.sessions.filter(row => row.status === 'online' && row.controllable && row.summary.launchId === pendingLaunch.id);
    if (matches.length !== 1) return;
    const target = matches[0];
    if (pendingLaunch.fresh) {
      setNewSessions(previous => [{ machine: target.machine, localId: target.localId }, ...previous.filter(row => !sameConversation(row, target))].slice(0, 20));
      setOpenedLaunch(pendingLaunch.id); setPendingLaunch(undefined); setSearchQuery('');
      if (machine && machine !== target.machine) navigate(sessionPath('', selected), { replace: true });
      return;
    }
    const filter = machine ? target.machine : '';
    setSearchQuery('');
    if (!window.matchMedia || window.matchMedia('(max-width:700px)').matches) setSidebarOpen(false);
    setNotice('');
    setOpenedLaunch(pendingLaunch.id); setPendingLaunch(undefined); setSelectionEpoch(value => value + 1);
    navigate(sessionPath(filter, target.id));
  }, [pendingLaunch, data.sessions, data.commands, loggedIn, selected, machine, selectionEpoch, navigate]);
  // Agents ask the coordinator to open a session or have resumed one; the focused tab shows it once.
  const handledRequests = useRef(new Set<string>());
  // Sessions an agent resumed with show: notify, by launch ID; a toast says when each runs.
  const readyWatch = useRef(new Map<string, number>());
  const openFromToast = (id: string) => { void openAlert(id); };
  const announceReady = (row: Session) => toast(`${sessionName(row)} is ready.`, { tone: 'success', timeout: 15_000, action: { label: 'Open', run: () => openFromToast(row.id) } });
  useEffect(() => {
    for (const [id, since] of readyWatch.current) {
      const row = data.sessions.find(item => item.status === 'online' && item.summary.launchId === id);
      if (row) { readyWatch.current.delete(id); announceReady(row); } else if (Date.now() - since > 15 * 60_000) readyWatch.current.delete(id);
    }
  }, [data.sessions]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!loggedIn || !document.hasFocus()) return;
    for (const request of data.dashboardRequests ?? []) {
      if (handledRequests.current.has(request.id)) continue;
      if (request.action === 'notify') {
        handledRequests.current.add(request.id);
        void api('dashboard-requests/done', { id: request.id }).catch(() => {});
        const linked = request.session;
        toast(request.text ?? '', { timeout: 15_000, action: linked ? { label: 'Open', run: () => openFromToast(linked) } : undefined });
        continue;
      }
      const target = data.sessions.find(row => row.id === request.session);
      if (!target) continue;
      handledRequests.current.add(request.id);
      void api('dashboard-requests/done', { id: request.id }).catch(() => {});
      const resumed = request.launched && data.sessions.find(row => row.status === 'online' && row.summary.launchId === request.id);
      if (request.show === 'notify') { if (resumed) announceReady(resumed); else readyWatch.current.set(request.id, Date.now()); continue; }
      if (resumed) { prepareSessionSelection(resumed); navigate(sessionPath(machine === resumed.machine ? machine : '', resumed.id)); }
      else if (request.launched) { setPendingLaunch({ id: request.id, selected, machine, epoch: selectionEpoch }); setNotice(`Resuming ${sessionName(target)}…`); }
      else { prepareSessionSelection(target); navigate(sessionPath(machine === target.machine ? machine : '', target.id)); }
    }
  }, [data.dashboardRequests, data.sessions, loggedIn]);
  useEffect(() => {
    const target = pendingDispatch && data.sessions.find(row => (pendingDispatch.conversation ? sameConversation(row, pendingDispatch.conversation) : row.summary.launchId === pendingDispatch.id) && row.status === 'online' && row.controllable && row.summary.state === 'idle');
    if (!pendingDispatch || !target) return;
    setPendingDispatch(undefined); setNotice('');
    void (async () => {
      if (target.summary.model !== `${DISPATCHER_MODEL.provider}/${DISPATCHER_MODEL.modelId}`) await api('control', { id: crypto.randomUUID(), session: target.id, requestedAt: serverNow(), control: { kind: 'model', ...DISPATCHER_MODEL } }).catch(() => {});
      // Claude is briefly busy applying the model switch; the first prompt waits for it instead of being dropped.
      for (let attempt = 0; ; attempt++) {
        try { await sendToDispatcher(target, pendingDispatch.text); return; }
        catch (error) { if ((error as Error).message !== 'rejected_busy' || attempt >= 30) throw error; }
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    })().catch(() => { setDispatchDraft(pendingDispatch.draft); setDispatchOpen(true); setNotice('The Dispatcher started but did not take the first request. It is back in the input; send it again.'); });
  }, [pendingDispatch, data.sessions]);
  useEffect(() => {
    if (!pendingNavigation) return;
    const matches = data.sessions.filter(row => row.controllable && row.machine === pendingNavigation.machine && row.navigation?.command === pendingNavigation.id && row.navigation.source === pendingNavigation.source);
    if (pendingNavigation.clear) {
      const rejected = data.commands.find(command => command.id === pendingNavigation.id && (command.status.startsWith('rejected') || command.status === 'failed'));
      if (matches.length === 1 && matches[0].localId === pendingNavigation.source) setNotice('Context cleared.');
      else if (rejected) setNotice('Context not cleared. The session must be idle and have a conversation to clear.');
      else if (now - pendingNavigation.at > 30_000) setNotice('Context reset unconfirmed. Check the session before retrying.');
      else return;
      setPendingNavigation(undefined); setLifecycleAction(undefined); return;
    }
    if (matches.length === 1) {
      const target = matches[0];
      if (pendingNavigation.thread) {
        const source = { machine: pendingNavigation.machine, localId: pendingNavigation.source };
        if (session && threadSession && sameConversation(threadSession, source)) navigate(sessionPath(machine, session.id, target.id));
        else if (!focusOtherPane(target)) openInPane(target, `session/${conversationKey(source)}`, 'tab');
      } else {
        navigate(sessionPath(machine, target.id));
        if (pendingNavigation.prefill && !textRef.current.trim()) setText(pendingNavigation.prefill);
      }
      setPendingNavigation(undefined); setLifecycleAction(undefined); setNotice('Conversation navigation confirmed. Workspace files are unchanged.');
    }
    else if (now - pendingNavigation.at > 30_000) { setPendingNavigation(undefined); setNotice('Navigation not confirmed. Check the Pi terminal before retrying.'); }
  }, [pendingNavigation, data.sessions, data.commands, now, machine, navigate]);
  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    readerAtBottom.current = !positions?.has(session?.id ?? '');
    const track = () => { readerAtBottom.current = workspace.scrollHeight - workspace.scrollTop - workspace.clientHeight < 64; };
    workspace.addEventListener('scroll', track, { passive: true });
    return () => workspace.removeEventListener('scroll', track);
  }, [loggedIn, session?.id]);
  useEffect(() => {
    const resumed = canonicalSession(selected, data.sessions);
    if (!switching && resumed) navigate(sessionPath(machine, resumed.id, threadRoute), { replace: true });
  }, [selected, machine, data.sessions, navigate]);
  useEffect(() => {
    if (session?.question && readerAtBottom.current) questionRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, [selected, session?.question?.id]);
  useEffect(() => {
    if (!session || !readerAtBottom.current || !outbox.some(item => sameConversation(item, session)) && !queuedHere.some(item => !item.echoId && item.session === session.id)) return;
    const workspace = workspaceRef.current;
    if (workspace) workspace.scrollTop = workspace.scrollHeight;
  }, [session?.id, outbox.length, queuedHere.length]);
  const stale = now - lastUpdate > 30_000;
  const activityFor = useCallback((s: Pick<Session, 'machine' | 'localId' | 'controllable' | 'status' | 'subagents' | 'question'> & { summary: ActivitySummary }) => sessionActivity(s.summary, s.controllable && !(lifecycleAction && sameConversation(s, lifecycleAction)), stale, s.status, s.subagents, harnessLabel(nativeIdentity(s.localId)?.harness), !!s.question), [lifecycleAction, stale]);
  // The open session keeps its sidebar position until the user switches away.
  const selectedScope = session ? JSON.stringify([session.machine, session.localId]) : '';
  if (orderHold.current?.key !== selectedScope) orderHold.current = session ? { key: selectedScope, id: session.id, machine: session.machine, localId: session.localId, orderAt: session.orderAt } : undefined;
  useEffect(() => {
    const previous = leftHold.current; leftHold.current = orderHold.current;
    if (!previous || previous.key === selectedScope || !pendingBumps.current.delete(previous.key)) return;
    bumpConversation(previous); void api('session-touch', { session: previous.id }).catch(() => {});
  }, [selectedScope]);
  // Threads: the main session's family, the thread open in the child lane, and what is being started.
  const families = React.useMemo(() => threadFamilies(data.sessions), [data.sessions]);
  const onlineConversations = React.useMemo(() => new Set(data.sessions.filter(row => row.status === 'online').map(conversationKey)), [data.sessions]);
  const familyThreads = React.useMemo(() => session ? families.descendantsOf(session).filter(row => !threadHidden(row)) : [], [families, selectedScope]);
  // A harness switch of the open thread hands the lane to the runtime the switch shows, as it does for the main session.
  const threadShown = threadRoute && projection.resolve(threadRoute);
  // A ?thread= id from before a reload names a gone runtime: its conversation still picks the thread.
  const threadTarget = threadShown ? data.sessions.find(row => row.id === threadShown) ?? sessionIdentity(threadShown) : undefined;
  const threadSession = threadTarget && familyThreads.find(row => sameConversation(row, threadTarget));
  const [visibleWorkspaceViews, setVisibleWorkspaceViews] = useState<string[]>(['main']);
  const [workspaceMainSide, setWorkspaceMainSide] = useState<'left' | 'right'>();
  const mainVisible = visibleWorkspaceViews.includes('main'), threadVisible = visibleWorkspaceViews.includes('thread');
  const focusedPane = useRef('main');
  const [focusedView, setFocusedView] = useState('main');
  const paneSessions = React.useMemo(() => {
    const byKey = new Map<string, Session>(); let online = 0, busy = 0;
    for (const row of data.sessions) {
      const key = conversationKey(row), previous = byKey.get(key);
      if (!previous || previous.status !== 'online' && row.status === 'online') byKey.set(key, row);
      if (row.status === 'online') { online++; if (row.summary.state === 'working' || row.summary.state === 'compacting') busy++; }
    }
    for (const [key, ref] of projection.aliases) {
      const representative = byKey.get(conversationKey(ref));
      if (representative) byKey.set(key, representative);
    }
    return { byKey, online, busy };
  }, [data.sessions, projection.aliases]);
  const focusedExtra = focusedView.startsWith('session/') ? paneSessions.byKey.get(focusedView.slice(8)) : undefined;
  const focusedSession = focusedView === 'main' ? session : focusedView === 'thread' ? threadSession : focusedExtra;
  useEffect(() => { if (loggedIn && focusedSession) jumpHistory.record(focusedSession); }, [loggedIn, focusedSession?.machine, focusedSession?.localId, jumpHistory]);
  const focusedGroupKey = focusedSession && families.rootOf(focusedSession).id;
  const [focusRequest, requestFocus] = useState<WorkspaceFocusRequest>();
  const [closeRequest, requestClose] = useState<WorkspaceCloseRequest>();
  const [arrangement, setArrangement] = useState<WorkspaceArrangement>();
  const [extraPanes, setExtraPanes] = useState<{ key: string; placement: NonNullable<WorkspaceView['placement']> }[]>(() => restoredWorkspace ? tiles(restoredWorkspace.layout).flatMap(group => group.views.filter(id => id.startsWith('session/')).map(id => ({ key: id.slice(8), placement: { beside: 'main', where: 'tab' as const } }))) : []);
  const [renaming, setRenaming] = useState<Session>();
  const [panePick, setPanePick] = useState<{ beside: string; where: SessionDestination }>();
  const [paneQuery, setPaneQuery] = useState('');
  // A pane keeps its original key while the handoff chooses which conversation it displays.
  const extraByConversation = React.useMemo(() => {
    const panes = new Map<string, typeof extraPanes[number]>();
    for (const pane of extraPanes) {
      const row = paneSessions.byKey.get(pane.key);
      if (row && !panes.has(conversationKey(row))) panes.set(conversationKey(row), pane);
    }
    return panes;
  }, [extraPanes, paneSessions]);
  function conversationView(row: Session) {
    row = paneSessions.byKey.get(conversationKey(row)) ?? row;
    if (session && sameConversation(row, session)) return 'main';
    if (threadSession && sameConversation(row, threadSession)) return 'thread';
    const pane = extraByConversation.get(conversationKey(row));
    if (pane) return `session/${pane.key}`;
  }
  function focusOtherPane(row: Session) {
    const view = conversationView(row);
    if (!view || view === 'main') return false;
    requestFocus({ view }); closeNarrowSidebar(); return true;
  }
  function addConversationPane(row: Session, placement: NonNullable<WorkspaceView['placement']>) {
    const key = conversationKey(row);
    setExtraPanes(previous => [...previous.filter(pane => pane.key !== key), { key, placement }]);
    return `session/${key}`;
  }
  /** `even` (the sidebar's open menu) spreads the panes evenly across the workspace; otherwise the split subdivides `beside`. */
  /** Quick layouts; the family ones open every thread of the main session beside it first. */
  function arrangeWorkspace(mode: WorkspaceArrangement['mode']) {
    const id = Date.now();
    if (mode !== 'family-right' && mode !== 'family-below' || !session) { setArrangement({ id, mode }); return; }
    const threads = familyThreads.map(row => threadSession && sameConversation(threadSession, row) ? 'thread' : conversationView(row) ?? addConversationPane(row, { beside: 'main', where: 'right' }));
    setArrangement({ id, mode, family: { parent: 'main', threads } });
  }
  // A window popped out of this one hands its session back as a tab beside the focused pane.
  const poppedOut = canPopIn();
  usePopIn('session', message => {
    const row = message.kind === 'session' && data.sessions.find(item => item.id === message.session);
    if (row) openInPane(row, focusedPane.current, 'tab');
  });
  function openInPane(row: Session, beside: string, where: Placement | 'window', even = false) {
    if (where === 'window') window.open(sessionPath(machine === row.machine ? machine : '', row.id), '_blank', 'noopener,noreferrer');
    else {
      const placement = { beside, where, ...(even ? { even: true } : {}) };
      const existing = conversationView(row);
      const view = existing ?? addConversationPane(row, placement);
      requestFocus({ view, placement: existing ? placement : undefined });
      if (panePick) window.requestAnimationFrame(() => document.getElementById(tabPanelId('workspace', view))?.focus({ preventScroll: true }));
      closeNarrowSidebar();
    }
    setPanePick(undefined); setSearchOpen(false);
  }
  // A thread lane opens the form with its thread as `parent`; `done` clears that lane's composer.
  const threadInput = useRef<HTMLTextAreaElement>(null);
  const [threadForm, setThreadForm] = useState<ThreadCreateRequest & { key: number; parent?: Session; done?: () => void }>();
  const paneNewThread = useRef(new Map<string, (anchor?: HTMLElement) => void>());
  const [pendingThreads, setPendingThreads] = useState<{ id: string; parent: string; at: number }[]>([]);
  // Each clock tick renders the whole dashboard: every second only while something time-bound is pending, otherwise every ten seconds.
  const timeBound = !!(settings.length || outbox.length || pendingNavigation || lifecycleAction || pendingThreads.length || pendingLaunch || pendingDispatch || cancelRequest);
  awaitingInventory.current = timeBound;
  useEffect(() => { if (!loggedIn) return; setNow(Date.now()); const clock = setInterval(() => setNow(Date.now()), timeBound ? 1000 : 10_000); return () => clearInterval(clock); }, [loggedIn, timeBound]);
  const [moveUnder, setMoveUnder] = useState<Session>();
  const threadSeen = useThreadSeen();
  const threadDraft = useThreadDrafts(drafts);
  const applyInventory = (inventory: Inventory) => setData(previous => reconcileLabelInventory(previous, { ...inventory, sessions: sessionOrder.sort(inventory.sessions) }));
  const threadMutation = (body: object) => api('threads', body).then(applyInventory);
  const moveThreadTo = (child: string, parent: string | null) => { void moveThread(data.sessions, child, parent, (id, under) => threadMutation({ action: 'move', session: id, parent: under })); };
  function showThread(row: Session, replace = false) {
    if (!session || sending) return;
    if (focusOtherPane(row)) return;
    requestFocus({ view: 'thread' }); writeOpenThread(selectedScope, conversationKey(row));
    if (row.id !== threadSession?.id) navigate(sessionPath(machine, logical, row.id), { replace: replace || !!threadSession });
  }
  function closeThread() {
    if (!session) return;
    writeOpenThread(selectedScope, undefined);
    if (threadRoute) navigate(sessionPath(machine, logical), { replace: true });
  }
  function showMain() { requestFocus({ view: 'main' }); }
  function linkedConversation(id: string) {
    return canonicalSession(id, data.sessions) ?? data.sessions.find(row => row.id === id);
  }
  function openConversation(id: string) {
    const target = linkedConversation(id);
    if (target && !sending) selectInlineSession(target);
  }
  function openThreadForm(parent: Session | undefined, anchor?: HTMLElement | null, brief?: string, fromComposer = false) {
    if (!parent) return;
    if (!data.launchSessions || stale) { setNotice('Thread launching is unavailable on this coordinator.'); return; }
    if (fromComposer && attachmentsRef.current.length) { setNotice('Remove the attachments before using this draft as a thread brief.'); return; }
    const text = textRef.current, reply = replyRef.current, target = parent.id;
    const done = fromComposer ? () => { if (selectedRef.current === target && textRef.current === text && replyRef.current === reply && !attachmentsRef.current.length) updateComposer('', []); } : undefined;
    const content = parent.id === session?.id ? liveView : contentCache.peek(parent.id)?.content;
    const row = content?.rows.findLast(entry => entry.row.kind === 'message')?.row;
    const latest = row?.kind === 'message' ? { marker: row.entryId ?? row.id, text: row.text } : undefined;
    setThreadForm({ parent, anchor, latest, brief, done, key: Date.now() });
  }
  async function submitThread(request: ThreadCreate) {
    const result = await api('threads/create', request);
    if (!['accepted', 'invoked', 'launched', 'launching'].includes(result.status)) throw new Error(result.status);
    setPendingThreads(list => [...list, { id: request.id, parent: request.session, at: Date.now() }]);
    threadForm?.done?.();
  }
  useEffect(() => { if (session && threadSession && threadSession.id !== threadRoute) navigate(sessionPath(machine, logical, threadSession.id), { replace: true }); }, [threadSession?.id, threadRoute, session?.id, logical, machine, navigate]);
  // An unknown or unrelated thread parameter is dropped.
  useEffect(() => { if (threadRoute && session && lastUpdate && !threadSession) navigate(sessionPath(machine, logical), { replace: true }); }, [threadRoute, session?.id, threadSession?.id, logical, lastUpdate > 0, machine, navigate]);
  useEffect(() => {
    if (!pendingThreads.length) return;
    const failed = new Set<string>(), arrived = new Map<string, Session>();
    for (const pending of pendingThreads) {
      const command = data.commands.find(row => row.id === pending.id);
      if (command && !['accepted', 'invoked', 'uncertain'].includes(command.status) || now - pending.at > 120_000) { failed.add(pending.id); continue; }
      const row = data.sessions.find(item => item.summary.launchId === pending.id && !!item.thread?.parent);
      if (row) arrived.set(pending.id, row);
    }
    if (!failed.size && !arrived.size) return;
    setPendingThreads(list => list.filter(pending => !failed.has(pending.id) && !arrived.has(pending.id)));
    if (failed.size) setNotice('Could not start the thread. Nothing was changed in this session.');
    const shown = pendingThreads.filter(pending => arrived.has(pending.id) && paneRows.some(pane => pane.row.id === pending.parent)).at(-1);
    if (!shown) return;
    const child = arrived.get(shown.id)!;
    if (shown.parent !== selected && shown.parent !== threadSession?.id) {
      const parent = paneRows.find(pane => pane.row.id === shown.parent)!.row;
      openInPane(child, conversationView(parent)!, 'tab'); return;
    }
    showThread(child); setTimeout(() => document.querySelector<HTMLTextAreaElement>('.thread-lane textarea')?.focus({ preventScroll: true }), 150);
  }, [pendingThreads, data.sessions, data.commands, now]);
  function actionsForParent(parent: Session): ThreadActions {
    const markers = new Map<string, ThreadMarker[]>(), starts: ThreadStart[] = [];
    for (const row of families.descendantsOf(parent)) {
      const info = row.thread; if (!info?.parent || !sameConversation(info.parent, parent)) continue;
      const kind = activityFor(row).kind, ended = row.status !== 'online';
      const state = info.startupModelError || (info.done ? 'Done' : ended ? 'Offline' : threadStateName(kind));
      const details = [harnessLabel(nativeIdentity(row.localId)?.harness), row.summary.model, row.summary.thinking && `Thinking: ${row.summary.thinking}`, state, info.archived && 'Archived'].filter(Boolean).join(' · ');
      const start = { session: row.id, title: threadTitle(row), kind, ended, archived: info.archived, details, at: info.createdAt, forkPoint: info.forkPoint };
      starts.push(start);
      if (info.forkPoint) markers.set(info.forkPoint, [...markers.get(info.forkPoint) ?? [], start]);
    }
    return { markers, starts, open: id => threadLatest.current.openConversation(id), createFrom: !data.launchSessions ? undefined : async (source, anchor, row) => {
      // Imported history belongs to another harness, even if its entry IDs overlap this one.
      const imported = row.id.startsWith('previous:');
      let target = imported ? undefined : source.target ?? row.entryId;
      if (!target && !imported && parent.branchSessions && parent.tree && parent.controllable && !stale) {
        try {
          const page = await readTree(async offset => treePage.parse((await api('tree', { session: parent.id, offset })).page));
          if (page) target = messageNode(row, page.nodes, treeIndex(page.nodes, page.leaf).path, await legacyMessageIds(page.nodes))?.id;
        } catch { setNotice('Could not load the fork point. Try again when history is available.'); return; }
      }
      setThreadForm({ parent, source: { ...source, target }, anchor, key: Date.now() });
    } };
  }
  const threadActions = React.useMemo(() => session ? actionsForParent(session) : undefined, [families, session, stale, data.launchSessions, activityFor]);
  const threadLatest = useRef({ openConversation }); threadLatest.current = { openConversation };
  const sidebarClock = recentGroups ? Math.floor(now / 10_000) : 0;
  const sidebarData = React.useMemo(() => {
  const matches = searchResults?.query === query && searchResults.machine === machine && searchResults.workspaceFilter === workspaceFilter ? searchResults.matches : [];
  const matchBySession = new Map<string, SessionSearchMatch>(matches.map(match => [match.session, match]));
  const externalMatches = searchResults?.query === query && searchResults.machine === machine && searchResults.workspaceFilter === workspaceFilter && !sessionFilters.connection && !sessionFilters.activity ? searchResults.external ?? [] : [];
  const searching = !!query && (!searchResults || searchResults.query !== query || searchResults.machine !== machine || searchResults.workspaceFilter !== workspaceFilter);
  const hold = orderHold.current;
  const inFocus = focusFilter<Session>(windowFocus, projectState.projects, projectState.assignments, conversationKey, row => families.rootOf(row));
  // Pinned families: a pinned thread stands for its root, and the whole family leaves the rest of the list.
  const pinnedRoots = rootPins(data.pins ?? [], families).filter(pin => !families.byKey.get(conversationKey(pin))?.thread?.archived);
  const pinKeys = new Set(pinnedRoots.map(pinKey));
  const conversations = jumpConversations(data.sessions);
  const pinnedSessions = query ? [] : pinnedRoots.map(pin => conversations.find(row => sameConversation(row, pin))).filter((row): row is Session => !!row && (!machine || row.machine === machine) && inFocus(row) && (!workspaceFilter || (row.workspaceId ?? DEFAULT_WORKSPACE) === workspaceFilter));
  const pinnedFamilies = familyRows(pinnedSessions.flatMap(root => [root, ...families.descendantsOf(root).filter(row => !threadHidden(row) && !isArchived(row))]), families);
  const allSessions = hold && Number.isFinite(hold.orderAt) && data.sessions.some(row => sameConversation(row, hold) && row.orderAt !== hold.orderAt) ? sessionOrder.sort(data.sessions.map(row => sameConversation(row, hold) ? { ...row, orderAt: hold.orderAt } : row)) : data.sessions;
  const basedSessions = query ? matches.map(match => data.sessions.find(session => session.id === match.session)).filter((session): session is Session => !!session && (!machine || session.machine === machine) && inFocus(session)) : jumpConversations(allSessions).filter(s => (!machine || s.machine === machine) && inFocus(s) && !pinKeys.has(pinKey(families.rootOf(s))) && !isDispatcher(s));
  const matchingSessions = query ? basedSessions : holdEndedSession(basedSessions, data.sessions, endedHold, machine);
  const scopedSessions = matchingSessions.filter(row => (query || !isArchived(row)) && (!workspaceFilter || (row.workspaceId ?? DEFAULT_WORKSPACE) === workspaceFilter));
  const rowFacts = new Map(scopedSessions.map(row => { const activity = activityFor(row); return [row.id, { connection: sessionConnection(row.status, activity.kind, stale), kind: activity.kind }] as const; }));
  // The conversation being ended stays visible in its old place until the user switches,
  // even when the active connection/activity filters would now exclude it.
  const passes = (row: Session, filters: SessionFilters, labels: boolean) => !query && !!endedHold && sameConversation(row, endedHold) || matchesSessionFilters(filters, rowFacts.get(row.id)!.connection, rowFacts.get(row.id)!.kind, labels);
  const filteredSessions = scopedSessions.filter(row => passes(row, sessionFilters, sidebarView === 'labels'));
  const quickCounts = QUICK_FILTERS.map(quick => scopedSessions.filter(row => passes(row, { ...sessionFilters, [quick.dimension]: quick.value }, sidebarView === 'labels')).length);
  const newRank = new Map(newSessions.map((row, index) => [conversationKey(row), index]));
  const rankedSessions = query ? filteredSessions : [...filteredSessions].sort((a, b) => {
    const rank = (row: Session) => newRank.get(conversationKey(row)) ?? newSessions.length;
    const connected = (row: Session) => Number(row.status === 'online' || row.status === 'stale');
    return rank(a) - rank(b) || connected(b) - connected(a);
  });
  // Threads leave the top level: a family sits at the place of its first listed member, under its root.
  const listedSessions = query ? rankedSessions : freezeEndedSession(rankedSessions, endedHold);
  const familyList = query ? [] : familyRows(listedSessions, families);
  const familyByRoot = new Map([...pinnedFamilies, ...familyList].map(row => [conversationKey(row.root), row]));
  const placed = new Set<string>();
  const orderedSessions = query ? listedSessions : listedSessions.flatMap(row => {
    const thread = !!families.parentOf(row); const key = conversationKey(thread ? families.rootOf(row) : row); const family = familyByRoot.get(key);
    if (!family) return thread ? [] : [row];
    const lead = placed.has(key) ? [] : [family.root]; placed.add(key);
    return thread || row.id === family.root.id ? lead : [...lead, row];
  });
  const sessionGroups = labelGroups(orderedSessions, data.labels ?? []);
  const projectGroupsList = projectGroups(orderedSessions, projectState.projects, projectState.assignments);
  const visibleSessions = query ? orderedSessions : sidebarView === 'labels' ? sessionGroups.flatMap(group => group.sessions) : sidebarView === 'projects' ? projectGroupsList.flatMap(group => group.sessions) : orderedSessions;
  const recentGroupsList = !query && recentGroups ? groupByRecent(orderedSessions, now, row => { const family = familyByRoot.get(conversationKey(row)); return newSessions.some(item => sameConversation(item,row)) ? now : endedHold && sameConversation(row, endedHold) ? endedHold.row.orderAt ?? endedHold.row.summary.createdAt ?? endedHold.row.lastSeen : family?.root.id === row.id ? familyLatest(family) : undefined; }) : [];
  const navigableSessions = [...pinnedSessions, ...(!query && sidebarView === 'projects' ? visibleProjectGroups(projectGroupsList, collapsedProjects).flatMap(group => collapsedProjects.has(group.id) ? [] : group.sessions) : !query && sidebarView === 'labels' ? sessionGroups.flatMap(group => collapsedLabels.has(group.id) ? [] : group.sessions) : visibleSessions)];
  const memberSessions = query ? visibleSessions : visibleSessions.flatMap(row => { const family = familyByRoot.get(conversationKey(row)); return family?.root.id === row.id ? [...(family.muted ? [] : [row]), ...family.children.map(child => child.session)] : [row]; });
  const waitingSessions = memberSessions.filter(row => activityFor(row).kind === 'waiting' || newSessions.some(item => sameConversation(item, row)));
  const uploadAttentionSessions = memberSessions.filter(row => outbox.some(item => sameConversation(item, row) && item.uploads?.length && item.uploadStatus === 'attention'));
  const attentionDots = [
    { key: 'waiting', className: 'attention-waiting', count: memberSessions.filter(row => activityFor(row).kind === 'waiting').length, label: 'needs attention or is waiting for input' },
    { key: 'uploads', className: 'attention-upload', count: uploadAttentionSessions.length, label: 'upload needs attention' },
    { key: 'provider', className: 'attention-provider', count: visibleSessions.filter(row => !stale && row.status === 'online' && row.controllable && !!row.summary.providerIssue && !seenProviderErrors.includes(providerAttentionKey(row))).length, label: 'provider request failed' },
    { key: 'new', className: 'attention-new', count: newSessions.filter(row => data.sessions.some(session => sameConversation(row, session))).length, label: 'new session' },
  ].filter(item => item.count > 0).slice(0, 3);
  const attentionSummary = attentionDots.map(item => `${item.count} ${item.label}`).join(' · ');
  return { familyByRoot, pinnedSessions, quickCounts, matchBySession, externalMatches, searching, orderedSessions, projectGroupsList, sessionGroups, visibleSessions, recentGroupsList, navigableSessions, waitingSessions, uploadAttentionSessions, attentionDots, attentionSummary };
  }, [families, archived, kept, searchResults, query, machine, workspaceFilter, data.sessions, data.pins, data.localLaunchTarget?.id, selectedScope, data.labels, data.projectState, endedHold, stale, lifecycleAction, sessionFilters, sidebarView, newSessions, outbox, recentGroups, sidebarClock, collapsedProjects, collapsedLabels, seenProviderErrors, windowFocus, familyModes]);
  const { familyByRoot, pinnedSessions, quickCounts, matchBySession, externalMatches, searching, orderedSessions, projectGroupsList, sessionGroups, visibleSessions, recentGroupsList, navigableSessions, waitingSessions, uploadAttentionSessions, attentionDots, attentionSummary } = sidebarData;
  const [listScrolled, setListScrolled] = useState(false);
  const sidebarRevision = React.useMemo(() => ({}), [threadSession?.id, workspaceMainSide, extraPanes, threadSeen, sidebarData, data, focusedSession?.id, selected, machine, sending, sidebarView, sessionFilters, searchResults, searchError, linkedMachines, linkedCount, dataSaver, collapsedLabels, collapsedProjects, windowFocus, familyModes, selectionEpoch, pendingNavigation, settings]);
  function noteSessionSelection(target: Session) {
    if (newSessions.some(row => sameConversation(row,target))) {
      setNewSessions(previous => previous.filter(row => !sameConversation(row,target)));
      bumpConversation(target);
      void api('open-launch',{session:target.id}).catch(()=>{});
    }
    selectSearchResult(); setSelectionEpoch(value => value + 1);
    setNotice(''); closeNarrowSidebar();
  }
  function prepareSessionSelection(target: Session) {
    if (boardExpanded) { setBoardExpanded(false); setBoardOpen(false); }
    requestFocus({ view: 'main' }); noteSessionSelection(target);
    if (target.id === selected && workspaceRef.current) workspaceRef.current.scrollTop = workspaceRef.current.scrollHeight;
  }
  function selectInlineSession(target: Session) {
    noteSessionSelection(target);
    setMessageJump(undefined);
    if (boardExpanded) setBoardExpanded(false);
    const view = conversationView(target) ?? addConversationPane(target, { beside: focusedPane.current, where: 'tab' });
    requestFocus({ view });
    return view;
  }
  function openLinkedSession(href: string, from?: HTMLElement) {
    const url = URL.parse(href, window.location.href);
    if (!url || url.origin !== window.location.origin) return false;
    const row = /^#message-([\w-]+)$/.exec(url.hash)?.[1];
    let target: Session | undefined;
    if (href.startsWith('#') && row) {
      const view = from?.closest<HTMLElement>('.workspace-view')?.dataset.view;
      target = view === 'main' ? session : view === 'thread' ? threadSession : view?.startsWith('session/') ? paneSessions.byKey.get(view.slice(8)) : focusedSession;
    } else if (url.pathname === '/') {
      const address = parseSessionMentionAddress(url.searchParams.get('conversation') ?? '');
      if (address) target = sessionForAddress(address, data.sessions);
    } else {
      const path = /^\/(?:s\/([^/]+)|m\/[^/]+\/([^/]+))$/.exec(url.pathname);
      if (!path) return false;
      try {
        const thread = threadParam(url.search);
        target = (thread ? linkedConversation(thread) : undefined) ?? linkedConversation(decodeURIComponent(path[1] ?? path[2]));
      } catch { return false; }
    }
    if (!target) return false;
    selectInlineSession(target);
    if (row) {
      const jump = { row, session: (paneSessions.byKey.get(conversationKey(target)) ?? target).id, done: () => setMessageJump(previous => previous === jump ? undefined : previous) };
      setMessageJump(jump);
    }
    return true;
  }
  const openLinkLatest = useRef(openLinkedSession); openLinkLatest.current = openLinkedSession;
  // Context values stay the same object between renders: a new one re-renders every link and message that reads it.
  const openLinkStable = React.useCallback((href: string, from?: HTMLElement) => openLinkLatest.current(href, from), []);
  function notificationPane(id: string, select: boolean) {
    const target = linkedConversation(projection.resolve(id));
    if (!target || !conversationView(target)) return false;
    if (select) selectInlineSession(target);
    return true;
  }
  const paneLatest = useRef(notificationPane); paneLatest.current = notificationPane;
  async function openAlert(id: string) {
    if (paneLatest.current(id, true)) return;
    const result = await findNotificationPane(id);
    if (result === 'absent') threadLatest.current.openConversation(id);
    if (result === 'selected') setNotice('Session selected in another Starchoir window. The browser blocked switching windows.');
  }
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const open = (event: MessageEvent) => dashboardMessage(event, paneLatest.current, openLinkLatest.current);
    navigator.serviceWorker.addEventListener('message', open);
    void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {});
    return () => navigator.serviceWorker.removeEventListener('message', open);
  }, []);
  function closeNarrowSidebar() { if (!window.matchMedia || window.matchMedia('(max-width:700px)').matches) setSidebarOpen(false); }
  function selectSession(target: Session) {
    if (sending) return;
    prepareSessionSelection(target);
    navigate(sessionPath(machine, target.id));
  }
  function reviewHandoff(kind: HandoffIntent['kind'], opener: HTMLElement | null, source = session, destination?: string) {
    handoffTrigger.current = opener;
    if (source) setHandoff({ source: { id: source.id, machine: source.machine, localId: source.localId }, cwd: source.summary.cwd, kind, destination });
  }
  /** Switches `target` to another harness in place, or reviews a handoff where it cannot switch. A thread's draft stays in its lane. */
  async function chooseHarness(kind: HandoffIntent['kind'], opener: HTMLButtonElement, target = session, hold = false, model?: string) {
    const session = target, main = target?.id === selected;
    if (!session || !data.harnessSwitches || !session.advancedControls || !session.lifecycle?.end) return reviewHandoff(kind, opener, session);
    if (outbox.some(row => sameConversation(row,session)) || settings.some(row => sameConversation(row, session)) || main && (attachments.length || reply || draftAttachments(text).length)) {
      setNotice('Resolve local queued work, attachments and replies before switching harness.'); return;
    }
    setStartingSwitch(true);
    const unconfirmed = 'Switch not confirmed. Check coordinator status or retry the same selection.';
    const key = `starchoir-switch:${JSON.stringify([session.id,kind,hold,model])}`;
    try {
      const id = window.sessionStorage.getItem(key) || crypto.randomUUID(); window.sessionStorage.setItem(key,id);
      await api('launch',{id,machine:session.machine,cwd:session.summary.cwd,handoffFrom:session.id,seamless:true,model,...(hold ? {hold:true} : {}),...(kind === 'pi' ? {} : {harness:kind})});
      setData(previous => previous.harnessSwitches?.some(row=>row.id===id) ? previous : {...previous,harnessSwitches:[...(previous.harnessSwitches ?? []),{id,logical:main ? logical : session.id,source:session.id,destination:null,switched:0,phase:'waiting',reason:'',pending:0,hold:Number(hold),harness:kind,model}]});
      window.sessionStorage.removeItem(key);
      setNotice(current => current === unconfirmed ? '' : current);
    } catch { setNotice(unconfirmed); }
    setStartingSwitch(false); window.dispatchEvent(new window.Event('online'));
  }
  function openHandoff(target: Session) { selectInlineSession(target); }
  const focusComposer = (target: ComposerFocus) => {
    const pane = document.activeElement?.closest('.workspace-view:not([hidden])') ?? document.querySelector('.workspace-view[data-focused]:not([hidden])');
    const composer = pane?.querySelector('.composer');
    if (target === 'attach') { const button = composer?.querySelector<HTMLButtonElement>('button[aria-label="Attach file"]'); if (button && !button.disabled) button.click(); return; }
    if (target === 'model') { const input = composer?.querySelector<HTMLInputElement>('[role="combobox"][aria-label="Model"]'); if (input && !input.disabled) input.focus({ preventScroll: true }); return; }
    if (target === 'input') { const input = composer?.querySelector<HTMLTextAreaElement>('textarea'); if (input && !input.disabled) input.focus({ preventScroll: true }); return; }
    const select = composer?.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Thinking"]');
    if (select && !select.disabled) { select.focus({ preventScroll: true }); if (select.getAttribute('aria-expanded') !== 'true') select.click(); }
  };
  useSessionKeyboard(loggedIn, mode => { if (mode === 'jump') setJumpOpen(true); else if (mode === 'dispatcher') setDispatchOpen(true); else openSearch(); }, direction => {
    if (sending || !navigableSessions.length || searching) return false;
    const index = navigableSessions.findIndex(row => row.id === selected);
    const next = index < 0 ? direction === 1 ? 0 : navigableSessions.length - 1 : (index + direction + navigableSessions.length) % navigableSessions.length;
    selectSession(navigableSessions[next]); return true;
  }, focusComposer, {
    tab: direction => {
      if (!focusedSession || sending) return false;
      const { threads } = familyOf(focusedSession);
      if (!threads.length) return false;
      const index = threads.findIndex(row => row.id === focusedSession.id);
      openFamilyTab(threads[index < 0 ? direction === 1 ? 0 : threads.length - 1 : (index + direction + threads.length) % threads.length], focusedView); return true;
    },
    newThread: (view, anchor) => {
      const pane = view ?? focusedPane.current;
      if (pane === 'main') { const draft = textRef.current.trim(); openThreadForm(session, anchor, draft || undefined, !!draft); }
      else paneNewThread.current.get(pane)?.(anchor);
    },
    toggleLane: () => { if (threadSession) { closeThread(); return; } const stored = readOpenThread(selectedScope); const row = familyThreads.find(item => conversationKey(item) === stored) ?? familyThreads[0]; if (row) showThread(row); },
    openWork: () => openWorkBoard(false),
    // The Layout menu lives in the sidebar footer, which moves onto the collapsed rail.
    layout: () => [...document.querySelectorAll<HTMLButtonElement>('.account-footer button[aria-haspopup=menu]')].find(button => button.title === 'Layout' && button.offsetParent !== null)?.click(),
    dispatcher: () => setDispatchOpen(true),
  });
  function openSearch() { setSearchOpen(true); window.setTimeout(() => setSearchFocus(value => value + 1), 0); }
  useLayoutEffect(() => {
    if (!searchFocus) return;
    const input = document.getElementById('session-search') as HTMLInputElement | null;
    input?.focus(); input?.select();
  }, [searchFocus]);
  const machineLabel = (id: string) => data.machines.find(m => m.id === id)?.label || 'Unknown machine';
  // With several panes open the title counts them and lists every conversation, the focused one first.
  // A bullet leads it while any open conversation waits for input or is flagged for attention.
  const paneRows = visibleWorkspaceViews.flatMap(view => {
    const row = view === 'main' ? session : view === 'thread' ? threadSession : view.startsWith('session/') ? paneSessions.byKey.get(view.slice(8)) : undefined;
    return row ? [{ focused: view === focusedView, row }] : [];
  }).sort((a, b) => Number(b.focused) - Number(a.focused));
  const paneTitles = paneRows.map(pane => sessionName(pane.row)).join(', ');
  const paneCount = paneRows.length;
  const titleAttention = (paneCount ? paneRows.map(pane => pane.row) : focusedSession ? [focusedSession] : []).some(row => !!row.summary.needsAttention || activityFor(row).kind === 'waiting');
  useEffect(() => {
    document.title = !loggedIn || !focusedSession ? coordinatorName
      : `${titleAttention ? '\u25cf ' : ''}${paneCount > 1 ? `[${paneCount}] ${paneTitles} · ${coordinatorName}` : `${sessionName(focusedSession)} · ${machineLabel(focusedSession.machine)} · ${coordinatorName}`}`;
  }, [loggedIn, focusedSession, data.machines, coordinatorName, paneCount, paneTitles, titleAttention]);
  const clockOffset = typeof data.serverTime === 'number' && Number.isFinite(data.serverTime) ? data.serverTime - lastUpdate : 0;
  useEffect(() => setServerClockOffset(clockOffset), [clockOffset]);
  const outcome = (status: string) => ({
    accepted: `Awaiting ${harnessName}.`,
    invoked: `Received by ${harnessName}.`,
    rejected_busy: `${harnessName} is busy or has pending messages. Try again when it is idle.`,
    rejected_model: native ? `That model or thinking level is unavailable for this ${harnessName} session.` : 'That model is unavailable or has no configured credentials on the Pi host.',
    rejected_unsupported: native ? `This dashboard action is unavailable for ${harnessName}.` : 'Reload the extension in the original Pi TUI before using session controls.',
    rejected_scope: native ? `The request does not apply to this ${harnessName} session or turn.` : 'That session had already changed, so nothing was sent.',
    rejected_expired: `The request expired before ${harnessName} received it.`,
    rejected_replay: 'Already delivered; the duplicate was ignored.',
    rejected_offline: `${harnessName} is offline, so nothing was sent.`,
    uncertain: native ? `Outcome unknown. Check the ${harnessName} conversation before resending.` : 'Outcome unknown — check the terminal before resending.',
    failed: `${harnessName} could not apply the request. Check the session on its host.`,
    unconfirmed: `Delivery could not be confirmed and will not be retried. Check the ${harnessName} conversation before sending again.`,
  })[status] ?? `${harnessName} reported: ${status}`;
  const closing = !!session && (endRequests.current.has(session.id) || !!lifecycleAction && sameConversation(session, lifecycleAction));
  const available = !!session?.controllable && !stale && !closing;
  const previewSupported = session?.filePreviews ?? !!session?.files;
  const previewUnavailable = !available ? 'Reconnect this session to preview linked files.' : session?.content?.mode === 'disabled' ? 'Content sharing is off for this session.' : !previewSupported && acpHarness(native?.harness) ? `No verified preview path to this ${harnessName} host. Start an updated Starchoir bridge on the owning machine.` : undefined;
  const foreignFiles = !!fileScope.current && fileScope.current !== session?.localId;
  // Preview-only native bridges also advertise files; only upload-capable bridges negotiate resume.
  const uploadsAvailable = !foreignFiles && !inSwitch && available && !!session?.files && (!native || !!session.uploadResume);
  const fileDrop = useFileDrop(session?.id, uploadsAvailable, data => uploader.current?.drop(data));
  const canManage = available && !!session?.advancedControls;
  const pendingSettings = session ? settings.find(row => sameConversation(row, session)) : undefined;
  const sessionAvailable = (target: Session) => target.controllable && !stale && !endRequests.current.has(target.id) && !(lifecycleAction && sameConversation(target, lifecycleAction));
  /** Why reload and compaction are unavailable for `target` now, or ''. */
  function controlsBlocked(target: Session | undefined, targetAvailable: boolean) {
    const native = !!target && !!nativeIdentity(target.localId), harnessName = harnessLabel(target ? nativeIdentity(target.localId)?.harness : undefined);
    return !targetAvailable ? native ? `Reconnect ${harnessName} to use session controls.` : 'Reconnect this Pi session to use session controls. If the extension is disconnected, run /reload in its terminal.'
      : !target?.advancedControls ? 'Update or reload the coordinator extension in the Pi terminal to enable session controls.'
      : target.question || target.summary.terminalUi ? 'Resolve the open prompt before reloading or compacting.'
      : sending ? 'Waiting for the current control request.'
      : target.summary.state !== 'idle' ? `${harnessName} reports ${target.summary.state.replaceAll('_', ' ')}. Reload and compaction require an idle session.`
      : target.summary.pending ? `${harnessName} reports pending messages in its native queue. Reload and compaction wait until that queue drains.` : '';
  }
  const sessionControlBlocked = controlsBlocked(session, available);
  // Only Pi's extension reload uses this; native sessions get Reload bridge instead.
  const managementDisabledReason = native ? '' : sessionControlBlocked;
  const [settingsTick, setSettingsTick] = useState(0);
  useEffect(() => {
    const due = settings.filter(row => !row.flight).flatMap(row => [row.coalesceUntil, row.retryAt]).filter(at => at !== undefined);
    if (!due.length) return;
    const wait = Math.max(0, Math.min(...due) - Date.now());
    const timer = setTimeout(() => setSettingsTick(value => value + 1), wait + 5);
    return () => clearTimeout(timer);
  }, [settings]);
  useEffect(() => {
    setSettings(previous => reconcileSettings(previous, data.sessions, data.commands, lastUpdate, now));
  }, [data.sessions, data.commands, lastUpdate, now]);
  useEffect(() => {
    if (!loggedIn || stale || sending || queueDispatching.current) return;
    const next = nextSetting(settings, data.sessions.filter(row => !lifecycleAction || !sameConversation(row, lifecycleAction)), lastUpdate, Date.now(), row => outbox.some(item => sameConversation(item, row)));
    if (!next) return;
    const id = crypto.randomUUID();
    queueDispatching.current = true; setSending(true);
    const flight = { id, kind: next.kind, choice: next.choice, afterInventory: lastUpdate, started: Date.now() };
    setSettings(previous => previous.map(row => sameConversation(row, next.row) ? { ...row, coalesceUntil: undefined, flight } : row));
    void (async () => {
      let status: string;
      try { status = (await api('control', { id, session: next.target.id, requestedAt: serverNow(), control: next.control })).status; }
      catch (error) { status = (error as { status?: number }).status === 409 ? (error as Error).message : 'uncertain'; }
      setSettings(previous => previous.map(row => row.flight?.id === id ? { ...row, flight: { ...row.flight, outcome: status } } : row));
      queueDispatching.current = false; setSending(false);
    })();
  }, [settings, settingsTick, outbox, data.sessions, loggedIn, stale, sending, lastUpdate, lifecycleAction]);
  // Settings are kept per conversation, so the main session and an open thread each get their own.
  function queueSetting(target: Session, kind: 'model' | 'thinking', value: string) {
    if (endRequests.current.has(target.id) || lifecycleAction && sameConversation(target, lifecycleAction)) return;
    controlBoundary.current = crypto.randomUUID();
    setSettings(previous => chooseSetting(previous, target, kind, value, crypto.randomUUID(), Date.now() + SETTING_COALESCE_MS));
  }
  const clearSettings = (target: Session) => setSettings(previous => previous.flatMap(row => !sameConversation(row, target) ? [row] : row.flight ? [{ ...row, model: undefined, thinking: undefined }] : []));
  const slashReady = available && !sending && !pendingNavigation && session?.summary.state === 'idle' && !session.summary.pending && !session.question;
  const pendingUploads = attachments.some(item => !item.path);
  const composerReply = reply ? parseMessageReply(reply) : undefined;
  const composerReplyExcerpt = composerReply ? replyPreviewExcerpt([...(liveView && session ? historyCache.get(`${session.id}/${liveView.generation}`)?.rows ?? [] : []), ...(liveView?.rows ?? [])], composerReply) : '';
  const { localNextTurn, sendMode, nativeReady: nativeSendReady, ready: deliveryReady } = session ? delivery(session, mode, sending, available) : { localNextTurn: false, sendMode: mode, nativeReady: false, ready: false };
  const waitingForForm = session?.question?.native?.kind === 'form';
  function prepareMessage(text: string) {
    const payload = composerPayload(text, attachments, reply);
    const attachmentIssue = uploadProblem(payload, attachments);
    const messageText = pendingUploads || attachmentIssue ? payload : expandUploads(payload, attachments);
    const attachmentNotice = uploadProblem(payload, attachments, true) || oversize(messageText, session);
    const slashInput = !native && !reply && !attachments.length && text.startsWith('/');
    const switchTextOnly = !attachments.length && !reply && !draftAttachments(text).length;
    const canSend = startingSwitch || foreignFiles || pendingSwitchInput ? false : inSwitch ? !stale && !sending && !pendingSettings && switching.phase !== 'held' && switchTextOnly && !!text.trim() : !attachmentNotice && (!slashInput || slashReady) && !!session && !closing && (!!text.trim() || !!attachments.length) && deliveryReady;
    return { canSend, attachmentIssue, attachmentNotice, messageText, slashInput };
  }
  const { canSend, attachmentIssue, attachmentNotice } = prepareMessage(text);
  const sendTitle = waitingForForm && canSend ? `Queue until the pending ${harnessName} question is answered` : inSwitch ? 'Queue next-turn prompt with coordinator' : pendingUploads ? 'Queue message until uploads finish'
    : native && !available ? `Reconnect ${harnessName} before sending`
    : native && mode === 'steer' ? nativeSendReady ? `Steer the active ${harnessName} turn` : 'No steerable turn. Select Prompt to start a new turn.'
    : native && session?.summary.state !== 'idle' ? localNextTurn ? `Queue next turn for ${harnessName}` : `Wait until ${harnessName} is idle to send`
    : !available ? 'Save message until Pi reconnects' : sending ? 'Sending…' : 'Send';
  async function cleanUploads() {
    if (!session || !uploadsAvailable || cleaningUploads || attachmentIssue || !window.confirm('Remove unused uploaded files from this Pi session? Files linked in sent messages or the current draft will be kept.')) return;
    setCleaningUploads(true);
    try { const result = await fileApi(session.id, { kind: 'cleanup', keep: [...draftAttachments(text).map(item => item.path), ...attachments.flatMap(item => item.path ? [item.path] : []), ...outbox.filter(item => sameConversation(item, session)).flatMap(item => [...draftAttachments(item.text).map(value => value.path), ...(item.uploads ?? []).flatMap(value => value.path ? [value.path] : [])])] }); setNotice(`Removed ${result.cleaned ?? 0} unused uploaded file${result.cleaned === 1 ? '' : 's'}.`); }
    catch (error) { setNotice(`Upload cleanup failed: ${(error as Error).message}`); }
    finally { setCleaningUploads(false); }
  }
  const [receiptState, setReceiptState] = useState<{ key: string; commands: Inventory['commands'] }>();
  const receiptQuery = outbox.filter(item => item.state !== 'queued').map(item => ({ id: item.id, session: item.session, created: item.created ?? 0 })); const receiptKey = JSON.stringify(receiptQuery);
  useEffect(() => {
    if (!loggedIn || stale || !data.commandReceipts || !receiptQuery.length) return;
    const controller = new AbortController();
    // Twenty is the receipt endpoint's page size, not a limit on saved work across tabs.
    void (async () => {
      const commands: Inventory['commands'] = [];
      for (let offset = 0; offset < receiptQuery.length; offset += 20) {
        const page = receiptQuery.slice(offset, offset + 20);
        const result = await api('command-receipts', { commands: page }, controller.signal);
        if (controller.signal.aborted) return;
        if (Array.isArray(result.commands)) for (const row of result.commands) {
          if (typeof row?.status === 'string' && page.some(item => item.id === row.id && item.session === row.session)) commands.push(row);
        }
      }
      setReceiptState({ key: receiptKey, commands });
    })().catch(() => {});
    return () => controller.abort();
  }, [loggedIn, stale, data.commandReceipts, receiptKey, lastUpdate]);
  const queueCommands = [...data.commands, ...(receiptState?.key === receiptKey ? receiptState.commands.filter(command => command.status !== 'unknown' && !data.commands.some(current => current.id === command.id)) : [])];
  useEffect(() => {
    if (!loggedIn || !persistenceReady.current) return;
    const received = outboxRef.current.flatMap(item => {
      const command = queueCommands.find(command => command.id === item.id && command.status === 'invoked');
      const target = command && (data.sessions.find(session => session.id === command.session) ?? steeringTarget(item, data.sessions));
      return item.state !== 'queued' && target && command ? [{ id: item.id, session: target.id, text: item.text, mode: item.expectedTurnId && item.mode === 'prompt' ? 'redirect' : item.mode ?? 'steer', delivery: 'invoked' as const, seenPending: target.summary.pending, createdAt: command.created ?? serverNow(item.created), receivedAt: Date.now() }] : [];
    });
    if (received.length) setQueuedHere(previous => [...previous, ...received.filter(item => !previous.some(row => row.id === item.id))].slice(-20));
    try { followups?.confirm(new Set(queueCommands.filter(command => command.status === 'invoked').map(command => command.id))); setSavedFollowups([...(followups?.rows ?? [])]); }
    catch (error) { setStorageProblem(true); setNotice(messageStorageError(error)); }
    // Never replay an old harness's draft into its successor. Removing it from the outbox keeps the recovery copy.
    const retired = new Set(data.harnessSwitches?.filter(s => s.switched).map(s => s.source));
    if (outboxRef.current.some(item => retired.has(item.session))) setNotice('Messages for a previous harness were kept in Settings > Recovery > Saved inputs. Nothing was resent.');
    setOutbox(previous => previous.flatMap(item => {
      if (retired.has(item.session)) return [];
      const command = queueCommands.find(command => command.id === item.id && command.session === item.session);
      if (command?.status === 'invoked' && item.state !== 'queued') return [];
      if (nativeIdentity(item.localId) && command && (command.status.startsWith('rejected_') && !['rejected_offline', 'rejected_busy'].includes(command.status) || command.status === 'failed') && item.state !== 'queued') return [{ ...item, state: 'uncertain' as const }];
      if (command?.status === 'not_recorded' && item.state === 'uncertain' || command && ['rejected_offline', 'rejected_busy'].includes(command.status) && item.state !== 'queued') return [retryRefused(item, lastUpdate)];
      if (command?.status === 'uncertain' && item.state === 'sending') return [{ ...item, state: 'uncertain' as const }];
      if (item.state !== 'uncertain') return [item];
      if (command?.status === 'accepted') return [{ ...item, state: 'sending' as const }];
      return [item];
    }));
  }, [data.commands, data.harnessSwitches, receiptState, receiptKey, lastUpdate, loggedIn]);
  const [retryTick, setRetryTick] = useState(0);
  useEffect(() => {
    const due = outbox.flatMap(item => item.state === 'queued' && item.retryAt !== undefined && item.retryAt > Date.now() ? [item.retryAt] : []);
    if (!due.length) return;
    const timer = setTimeout(() => setRetryTick(tick => tick + 1), Math.min(...due) - Date.now() + 50);
    return () => clearTimeout(timer);
  }, [outbox, retryTick]);
  useEffect(() => {
    if (!loggedIn || stale || sending || storageProblem || queueDispatching.current) return;
    const next = nextSteering(outboxRef.current.filter(item => {
      const handoff = projection.handoffFor(item.session);
      if (handoff && (handoff.source === item.session || handoff.phase !== 'complete' || handoff.hold)) return false;
      return !settings.some(row => sameConversation(row, item));
    }), data.sessions.filter(row => (!lifecycleAction || !sameConversation(row, lifecycleAction)) && row.question?.native?.kind !== 'form'), lastUpdate);
    if (!next) return;
    const { item, target } = next;
    const batch = target.humanBatch ? nextHumanBatch(outboxRef.current, item, lastUpdate, target.commandBytes) : [item];
    dispatchInputs(batch, target);
  }, [outbox, settings, data.sessions, loggedIn, stale, sending, storageProblem, lastUpdate, lifecycleAction, retryTick]);
  function dispatchInputs(batch: QueuedSteering[], target: Session, redirect = false) {
    const item = batch[0], ids = new Set(batch.map(row => row.id));
    const saved = setOutbox(previous => redirect ? [...previous, { ...item, state: 'sending' }] :
      previous.map(row => ids.has(row.id) ? { ...row, session: target.id, state: 'sending' } : row));
    if (!saved || !batch.every(input => outboxRef.current.some(row => row.id === input.id && row.text === input.text && row.state === 'sending'))) return false;
    const epoch = authEpoch.current;
    queueDispatching.current = true; setSending(true);
    void (async () => {
      try {
        const requestedAt = serverNow();
        const result = batch.length > 1 ? await api('human-input-batch', { session: target.id, requestedAt, inputs: batch.map(({ id, mode, text }) => ({ id, kind: mode, text })) }) : await api('control', { id: item.id, session: target.id, requestedAt, control: { kind: redirect ? 'redirect' : item.mode ?? 'steer', text: item.text, ...(item.expectedTurnId ? { expectedTurnId: item.expectedTurnId } : {}) } });
        if (epoch !== authEpoch.current) return;
        if (result.status === 'rejected_offline' || result.status === 'rejected_busy') throw Object.assign(new Error(result.status), { status: 409 });
        if (result.status !== 'accepted' && result.status !== 'invoked') throw new Error('Unconfirmed delivery');
        noteSent(target);
        if (batch.length > 1 && (result.status !== 'accepted' || JSON.stringify(result.ids) !== JSON.stringify([...ids]))) throw Error('Unconfirmed batch');
        if (!acknowledgeFollowups(ids, result.status === 'invoked')) throw Error('Unconfirmed receipt');
        if (result.status === 'invoked') setOutbox(previous => previous.filter(row => !ids.has(row.id)));
        const live = data.sessions.find(row => row.id === target.id)!;
        if (result.status === 'invoked') setQueuedHere(previous => [...previous.filter(row => row.id !== item.id).slice(-19), { id: item.id, session: target.id, text: item.text, mode: item.expectedTurnId && item.mode === 'prompt' ? 'redirect' : item.mode ?? 'steer', delivery: result.status, seenPending: live.summary.pending, createdAt: requestedAt, receivedAt: Date.now() }]);
        if (selectedRef.current === item.session || selectedRef.current === target.id) setNotice('');
      } catch (error) {
        if (epoch !== authEpoch.current) return;
        const status = (error as { status?: number }).status;
        if (status === 413) setNotice(tooLarge(target));
        // The coordinator refused before dispatch, so nothing reached the session; the message stays queued for its return.
        const retryable = (error as { status?: number }).status === 409 && ['rejected_offline', 'rejected_busy'].includes((error as Error).message);
        if (!retryable && status && error instanceof Error && selectedRef.current === target.id) setNotice(/^rejected_/.test(error.message) ? outcome(error.message) : error.message);
        setOutbox(previous => previous.map(row => !ids.has(row.id) ? row : retryable
          ? retryRefused(row, lastUpdate)
          : { ...row, state: 'uncertain' }));
      } finally { if (epoch === authEpoch.current) { queueDispatching.current = false; setSending(false); } }
    })();
    return true;
  }
  async function queueSwitchInput(s: HarnessSwitch, text = textRef.current) {
    if (queueDispatching.current) return;
    queueDispatching.current = true; setSending(true);
    const key = `starchoir-switch-input:${s.id}`;
    try {
      const pending = window.sessionStorage.getItem(key);
      const body = pending ? JSON.parse(pending) : {handoff:s.id,id:crypto.randomUUID(),text};
      window.sessionStorage.setItem(key,JSON.stringify(body)); setPendingSwitchInput(body);
      const result = await api('switch-input',body);
      if (result.id !== body.id) throw Error();
      if (draftScope.current?.localId === logicalScope?.localId && draftScope.current?.machine === logicalScope?.machine && textRef.current === body.text) updateComposer('',[]);
      window.sessionStorage.removeItem(key); setPendingSwitchInput(undefined); setNotice(`Switch input: ${result.status}.`);
    } catch { setNotice('Queue receipt not confirmed. Inspect switch inputs. Retry checks the same input ID.'); }
    finally { queueDispatching.current = false; setSending(false); window.dispatchEvent(new window.Event('online')); }
  }
  // An unconfirmed message that shows up in the conversation did arrive: release it and the messages behind it.
  useEffect(() => {
    if (!session || !liveView) return;
    const arrived = liveView.rows.filter(({ row }) => row.kind === 'message' && row.role === 'user');
    const delivered = (item: QueuedSteering) => item.state === 'uncertain' && sameConversation(item, session) && item.created !== undefined &&
      arrived.some(({ row, at }) => row.kind === 'message' && row.text.trim() === item.text.trim() && (at ?? 0) >= serverNow(item.created) - 5000);
    if (outboxRef.current.some(delivered)) setOutbox(previous => previous.filter(row => !delivered(row)));
  }, [liveView, session?.machine, session?.localId]);
  const redirectAvailable = session?.turnRedirect && session.summary.activeTurnId && session.summary.state === 'working' && !session.question && !inSwitch && available;
  const canRedirect = redirectAvailable && canSend && !pendingUploads && !pendingSettings && !sending && !storageProblem && !outbox.some(row => session && sameConversation(row, session) && row.state !== 'queued');
  /** Queues a short generated message for the selected session, like sending it from the composer. */
  function queueText(text: string) {
    if (!session || !canSend) return;
    if (inSwitch) { void queueSwitchInput(switching, text); return; }
    setOutbox(previous => [...previous, { id: crypto.randomUUID(), session: session.id, machine: session.machine, localId: session.localId, text, mode: sendMode, ...(session.humanBatch ? { batchBoundary: controlBoundary.current } : {}), ...(native && sendMode === 'steer' ? { expectedTurnId: session.summary.activeTurnId } : {}), state: 'queued' }]);
  }
  function submitMessage(redirect = false) {
    // The full dashboard trails typing by 250 ms. Submit the field as it is now, including new attachment anchors.
    const text = textRef.current;
    const { canSend, messageText, slashInput } = prepareMessage(text);
    const threadBrief = parseThreadCommand(text);
    if (threadBrief !== undefined) { openThreadForm(session, messageInput.current, threadBrief, true); return; }
    if (!session || !canSend || pendingSwitchInput) return;
    if (inSwitch && switching) { void queueSwitchInput(switching, text); return; }
    if (slashInput) {
      const command = session.slashCommands?.find(command => command.name === text.slice(1).split(' ')[0]);
      if (slashText.safeParse(messageText).success && command && (command.source !== 'builtin' || messageText === `/${command.name}`)) {
        const target = session.id;
        void runSlash(messageText).then(sent => { if (sent && selectedRef.current === target && textRef.current === text && !attachmentsRef.current.length && !replyRef.current) updateComposer('', []); });
        return;
      }
    }
    const outgoing = withReplyContext(messageText, composerReplyExcerpt || '');
    const id = crypto.randomUUID(); const uploads = pendingUploads ? attachments : [];
    if (oversize(outgoing, session)) { setNotice(oversize(outgoing, session)); return; }
    if (redirect) {
      if (!canRedirect || queueDispatching.current || !window.confirm(`Interrupt this ${harnessName} turn and submit this correction after cancellation is confirmed?`)) return;
      controlBoundary.current = id;
      if (dispatchInputs([{ id, session: session.id, machine: session.machine, localId: session.localId, text: outgoing, mode: 'prompt', expectedTurnId: session.summary.activeTurnId, state: 'sending' }], session, true)) updateComposer('', []);
      return;
    }
    if (!queueMessage(session, id, outgoing, sendMode, uploads, ids => uploader.current?.handoff(ids))) return;
    updateComposer('', []); setNotice('');
  }
  /** Puts a message for `target` in the outbox. Attached files leave their composer through `handoff` once it is saved, and upload in the background before it goes out. */
  function queueMessage(target: Session, id: string, outgoing: string, mode: DeliveryModeValue, uploads: UploadAttachment[], handoff: (ids: string[]) => ReturnType<FileUploadHandle['handoff']> | undefined) {
    // Queued prompts and follow-ups go out together unless a control (model, thinking, compact…) was sent between them.
    if (!setOutbox(previous => [...previous, { id, session: target.id, machine: target.machine, localId: target.localId, text: outgoing, mode, ...(target.humanBatch ? { batchBoundary: controlBoundary.current } : {}), ...(nativeIdentity(target.localId) && mode === 'steer' ? { expectedTurnId: target.summary.activeTurnId } : {}), state: 'queued', ...(uploads.length ? { uploads, uploadStatus: 'uploading' as const } : {}) }])) return false;
    const files = uploads.length ? handoff(uploads.map(item => item.id)) ?? new Map() : undefined;
    if (files) {
      const controller = new AbortController(); backgroundUploads.current.set(id, controller);
      const update = (next: UploadAttachment[]) => !controller.signal.aborted && outboxRef.current.some(row => row.id === id) && setOutbox(previous => previous.map(row => row.id === id ? { ...row, uploads: next, uploadStatus: 'uploading' } : row));
      void uploadQueued(target.id, uploads, files, !!target.uploadResume, !!data.multipartUploads && !!target.uploadResume, controller.signal, update).then(next => {
        if (controller.signal.aborted) return;
        const expanded = expandUploads(outgoing, next);
        if (oversize(expanded, target)) throw new Error('Message is too large with its attachments.');
        if (!setOutbox(previous => previous.map(row => row.id === id ? { ...row, text: expanded, uploads: undefined, uploadStatus: undefined } : row))) throw new Error('Could not save the completed message.');
      }).catch(() => { if (!controller.signal.aborted) setOutbox(previous => previous.map(row => row.id === id ? { ...row, uploadStatus: 'attention' } : row), true); }).finally(() => { if (backgroundUploads.current.get(id) === controller) backgroundUploads.current.delete(id); });
    }
    return true;
  }
  function backUpComposer(target: Session) {
    const payload = composerPayload(textRef.current, attachmentsRef.current, replyRef.current);
    const problem = uploadProblem(payload, attachmentsRef.current);
    if (problem) { setNotice(problem); return false; }
    if (payload.trim()) followups?.backup({ id: crypto.randomUUID(), session: target.id, machine: target.machine, localId: target.localId, text: expandUploads(payload, attachmentsRef.current), mode: modeRef.current, state: 'queued' });
    return true;
  }
  // An unconfirmed message goes back in line under a new ID; the old receipt can no longer release it twice.
  function resendUncertain(id: string) {
    const item = outboxRef.current.find(row => row.id === id && row.state === 'uncertain');
    if (!item) return;
    setOutbox(previous => previous.map(row => row.id === id ? { ...row, id: crypto.randomUUID(), state: 'queued' as const, afterInventory: undefined, retryAt: undefined, retryOf: undefined } : row));
  }
  /** Removes a queued message; an unconfirmed one goes with every unconfirmed copy of the same text in its conversation. */
  function dismissQueued(id: string) {
    const item = outboxRef.current.find(row => row.id === id); if (!item || item.state === 'sending') return;
    const ids = new Set(item.state === 'uncertain' ? outboxRef.current.filter(row => row.state === 'uncertain' && row.text === item.text && sameConversation(row, item)).map(row => row.id) : [id]);
    if (setOutbox(previous => previous.filter(row => !ids.has(row.id)))) { try { followups?.forget(ids); setSavedFollowups([...(followups?.rows ?? [])]); } catch { /* The queue change is saved; the copy stays in Recovery. */ } return; }
    // Saving failed; an explicit dismissal still wins over the recovery copy.
    try { followups?.forget(ids); setSavedFollowups([...(followups?.rows ?? [])]); } catch { /* The notice from setOutbox already explains the storage problem. */ }
    outboxRef.current = outboxRef.current.filter(row => !ids.has(row.id)); updateOutbox(outboxRef.current);
  }
  function recallQueued(id: string) {
    const item = outboxRef.current.find(row => row.id === id && (row.state === 'queued' || row.state === 'uncertain'));
    if (!item || !session || closing || !sameConversation(item, session)) return;
    try {
      if (!followups || !persistenceReady.current) throw new Error('Storage unavailable');
      if (!backUpComposer(session)) return;
      if (!setOutbox(previous => previous.filter(row => row.id !== id))) return;
      setMode(item.mode ?? 'steer'); restoreComposer(item.text, item.uploads); messageInput.current?.focus({ preventScroll: true });
    } catch { setNotice('Could not preserve the current draft. The queued message has not been recalled.'); }
  }
  function restoreFollowup(row: SavedFollowup) {
    if (!session || closing || !sameConversation(row, session)) return;
    try {
      if (!followups || !persistenceReady.current) throw new Error('Storage unavailable');
      if (!backUpComposer(session)) return;
      followups.release(row.id); setSavedFollowups([...followups.rows]);
    }
    catch { setNotice('Could not update the saved copy. Check browser storage.'); return; }
    if (!setOutbox(previous => previous.filter(value => value.id !== row.id))) return;
    setMode(row.mode); restoreComposer(row.text, row.uploads); messageInput.current?.focus({ preventScroll: true });
  }
  function forgetFollowup(row: SavedFollowup) {
    setOutbox(previous => previous.filter(value => value.id !== row.id));
    try { followups?.forget(new Set([row.id])); setSavedFollowups([...(followups?.rows ?? [])]); }
    catch { setNotice('Could not erase the saved copy. Check browser storage.'); }
  }
  function clearFollowups() {
    if (!window.confirm('Delete all saved message copies and queued messages on this device? Drafts and answers remain in Saved inputs. Messages already received by the session are not cancelled.')) return;
    try {
      for (const controller of backgroundUploads.current.values()) controller.abort(); backgroundUploads.current.clear();
      followups?.clear(); persistenceReady.current = !!followups; loadAttempted.current = true; setStorageProblem(!followups); setSavedFollowups([]);
      outboxRef.current = []; updateOutbox([]);
    } catch { setNotice('Could not erase saved messages. Check browser storage.'); }
  }
  const abort = (interactive: boolean) => {
    if (!session || !available || sending) return;
    // Pi also accepts an explicit idle abort. Native bridges require an active turn.
    if ((interactive || native) && session.summary.state === 'idle') return;
    if (window.confirm(`Stop what ${harnessName} is doing? Anything it already changed stays changed.`)) void send({ kind: 'abort' });
  };
  async function clearConversation(target: Session) {
    if (!target.lifecycle?.clearContext || !window.confirm(`Clear the model context in ${sessionName(target)}? The next turn starts without the earlier messages. The session, model, name, labels, threads and draft stay in place. The old branch remains in Pi history.`)) return;
    const id = crypto.randomUUID(), at = Date.now();
    setPendingNavigation({ id, machine: target.machine, source: target.localId, at, clear: true });
    setLifecycleAction({ id, session: target.id, machine: target.machine, localId: target.localId, at }); setSending(true);
    try {
      const result = await api('control', { id, session: target.id, requestedAt: serverNow(at), control: { kind: 'clear_context' } });
      if (!['accepted', 'invoked', 'uncertain'].includes(result.status)) {
        setPendingNavigation(undefined); setLifecycleAction(undefined); setNotice('Context reset was refused.');
      }
    } catch { setNotice('Context reset unconfirmed. Check the session before retrying.'); }
    finally { setSending(false); }
  }
  /** Starts a fresh conversation in place of `target`; a thread lane follows its replacement. */
  async function newSessionHere(target = session) {
    const session = target, native = target ? nativeIdentity(target.localId) : undefined, harnessName = harnessLabel(native?.harness);
    if (!session || !sessionAvailable(session) || !session.lifecycle?.newSession || sending || pendingNavigation || session.summary.state !== 'idle' || session.summary.pending || session.question || outbox.some(row => sameConversation(row, session)) || settings.some(row => sameConversation(row, session))) return;
    if (!window.confirm(native ? `Start a fresh ${harnessName} conversation in ${session.summary.cwd}? This resets conversation context and keeps the old conversation resumable. Saved drafts remain attached to the old conversation.` : `Start a fresh Pi conversation in ${session.summary.cwd}? Like /new, this resets conversation context, keeps the terminal and directory, and retains old history. Saved drafts remain attached to the old conversation.`)) return;
    const id = crypto.randomUUID(); const at = Date.now();
    setPendingNavigation({ id, machine: session.machine, source: session.localId, at, ...(session.id !== selected ? { thread: true } : {}) }); setLifecycleAction({ id, session: session.id, machine: session.machine, localId: session.localId, at }); setSending(true);
    try { const result = await api('control', { id, session: session.id, requestedAt: serverNow(at), control: { kind: 'new_session' } }); if (!['accepted', 'invoked', 'uncertain'].includes(result.status)) { setPendingNavigation(undefined); setLifecycleAction(undefined); } setNotice(`Fresh session requested. Waiting for ${harnessName} to confirm the replacement.`); }
    catch { setNotice(`Fresh session unconfirmed. Check ${harnessName} before retrying.`); }
    finally { setSending(false); }
  }
  async function branchHere(session: Session, target?: string) {
    if (!sessionAvailable(session) || !session.branchSessions || sending || pendingLaunch) throw new Error('Branching is unavailable.');
    const id = crypto.randomUUID(); setPendingLaunch({ id, selected, machine, epoch: selectionEpoch, branch: true }); setSending(true);
    try {
      const result = await api('branch', { id, session: session.id, ...(target ? { target } : {}) });
      if (!['accepted', 'invoked', 'launched'].includes(result.status)) { setPendingLaunch(undefined); throw new Error('Branch was not accepted.'); }
      setNotice('Opening a separate branch. The original session keeps running.');
    } catch (error) { if ((error as { status?: number }).status) setPendingLaunch(undefined); setNotice('Branch request unconfirmed. Check the session list before retrying.'); throw error; }
    finally { setSending(false); }
  }
  function historyReadyFor(row: Session) {
    return sessionAvailable(row) && !sending && !pendingNavigation && row.summary.state === 'idle' && !row.summary.pending && !row.question && !outbox.some(item => sameConversation(item, row)) && !settings.some(item => sameConversation(item, row));
  }
  async function navigateHistory(session: Session, rows: ContentEntry[], kind: 'navigate' | 'fork', target: string, leaf: string | null) {
    if (!session.tree || !historyReadyFor(session)) throw new Error('Session is not ready.');
    // A native rewind to a prompt returns that prompt to the composer, as Pi's editor does.
    const prompt = nativeIdentity(session.localId) && kind === 'navigate' ? rows.map(entry => entry.row).find(row => row.kind === 'message' && row.role === 'user' && row.entryId === target) : undefined;
    const prefill = prompt?.kind === 'message' ? await fullMessageText(session.id, prompt).catch(() => undefined) : undefined;
    const id = crypto.randomUUID(); setPendingNavigation({ id, machine: session.machine, source: session.localId, at: Date.now(), prefill, thread: session.id !== selected });
    const result = await api('control', { id, session: session.id, requestedAt: serverNow(), control: { kind, target, leaf } });
    if (!['accepted', 'invoked'].includes(result.status)) throw new Error('Navigation unconfirmed.');
  }
  useEffect(() => {
    if (!lifecycleAction) return;
    const command = data.commands.find(row => row.id === lifecycleAction.id);
    const row = data.sessions.find(row => row.id === lifecycleAction.session);
    if (command && !['accepted', 'invoked', 'uncertain'].includes(command.status)) { setLifecycleAction(undefined); if (selected === lifecycleAction.session) setNotice(outcome(command.status)); }
    else if (command?.status === 'invoked' && row?.status === 'offline') { setLifecycleAction(undefined); if (selected === lifecycleAction.session) setNotice('Remote connection closed. Conversation history is retained.'); }
    else if (now - lifecycleAction.at > 30_000) { setLifecycleAction(undefined); if (selected === lifecycleAction.session) setNotice('Session action not confirmed. Check the host terminal before retrying.'); }
  }, [lifecycleAction, data.commands, data.sessions, now, selected]);
  useEffect(() => {
    if (!cancelRequest) return;
    const command = data.commands.find(row => row.id === cancelRequest.id);
    if (!command || command.status === 'accepted') return;
    if (selected === cancelRequest.session) setNotice(command.status === 'invoked' ? 'Pi received the cancellation request.' : outcome(command.status));
    setCancelRequest(undefined);
  }, [cancelRequest, data.commands, selected]);
  const validHours = Number.isFinite(Number(idleHours)) && Number(idleHours)>0;
  const eligibleInactive = (s:Session, commands:Inventory['commands']) => validHours && (!machine || machine===s.machine) && (!workspaceFilter || (s.workspaceId??DEFAULT_WORKSPACE)===workspaceFilter) && s.status==='online' && s.controllable && s.lifecycle?.end && s.summary.state==='idle' && !s.summary.pending && !s.question && !s.summary.needsAttention && (s.orderAt??0)>0 && s.orderAt! <= now-Number(idleHours)*3600000 && !outbox.some(x=>sameConversation(x,s)) && !settings.some(x=>sameConversation(x,s)) && !commands.some(x=>x.session===s.id && ['accepted','uncertain'].includes(x.status));
  const inactiveCandidates = cleanupOpen ? jumpConversations(data.sessions).filter(s=>eligibleInactive(s,data.commands)) : [];
  React.useEffect(()=>{for(const [session,id] of endRequests.current){const receipt=data.commands.find(x=>x.id===id);if(data.sessions.find(x=>x.id===session)?.status==='offline'||(receipt&&!['accepted','invoked','uncertain'].includes(receipt.status)))endRequests.current.delete(session);}},[data]);
  async function requestEnd(row:Session,force=false){
    if(endRequests.current.has(row.id)&&!force)return 'already_requested';
    const id=crypto.randomUUID();endRequests.current.set(row.id,id);renderEndRequests(n=>n+1);
    const result=await api('control',{id,session:row.id,requestedAt:serverNow(),control:force?{kind:'end',force:true}:{kind:'end'}});
    if(!['invoked','accepted','uncertain'].includes(result.status)){endRequests.current.delete(row.id);renderEndRequests(n=>n+1);}return result.status;
  }
  async function endInactiveBatch() {
    if(endingBatch.current || stale || sending || !inactiveCandidates.length) return;
    const targets=inactiveCandidates.slice();
    endingBatch.current=true;setBatchActive(true);let sent=0,skipped=0;
    try { const fresh:Inventory=await api('inventory'); for(const target of targets){ const row=fresh.sessions.find(x=>x.id===target.id);if(!row || !eligibleInactive(row,fresh.commands)){skipped++;continue;}
      const status=await requestEnd(row);
      if(status==='uncertain')throw Error();if(['accepted','invoked'].includes(status))sent++;else skipped++;
    }toast(`End requested for ${sent} sessions; ${skipped} skipped.`); } catch {setNotice(`Stopped batch after ${sent} confirmed requests. Check Control activity; nothing will be retried.`);}finally{endingBatch.current=false;setBatchActive(false);}
  }
  function newThreadEntry(target: Session): MenuGroup['entries'][number] {
    return { id: 'new-thread', label: 'New thread', icon: 'branch', furtherInput: true, disabled: stale || sending,
      title: 'Start a child thread from this conversation', run: trigger => openThreadForm(target, trigger) };
  }
  /** Limit this browser window to the thread group (or the project) of a session, or open that view in a new window. */
  function focusEntries(target: Session): MenuGroup['entries'] {
    const root = families.rootOf(target), group: WindowFocus = { kind: 'family', key: conversationKey(root) };
    const projectId = projectState.assignments.find(row => row.machine === target.machine && row.localId === target.localId)?.projectId ?? projectState.assignments.find(row => row.machine === root.machine && row.localId === root.localId)?.projectId;
    const project = projectState.projects.find(row => row.id === projectId);
    const targets = [{ label: 'Focus this window on this thread group', focus: group }, ...(project ? [{ label: `Focus this window on project ${project.name}`, focus: { kind: 'project', id: project.id } as WindowFocus }] : [])];
    return [...targets.flatMap(item => [{ label: item.label, run: () => setWindowFocus(item.focus) }, { label: item.label.replace('Focus this window on', 'Open a new window on'), run: () => { window.open(focusLink(item.focus), '_blank'); } }]),
      ...(windowFocus ? [{ label: 'Show everything in this window', run: () => setWindowFocus(undefined) }] : [])];
  }
  function renameEntry(target: Session) {
    return { label: 'Rename session', icon: 'rename' as const, furtherInput: true, disabled: stale, run: () => setRenaming(target) };
  }
  async function renameSession(target: Session, title: string) {
    await threadMutation({ action: 'rename', session: target.id, title });
    // The dashboard title belongs to the conversation. Mirror it to a live root's harness when supported.
    if (!target.thread?.parent && target.advancedControls && sessionAvailable(target)) void sendControl(target, { kind: 'rename', name: title });
  }
  function pinEntry(target: Session): MenuGroup['entries'][number] {
    const pinned = familyPinned(data.pins ?? [], families, target);
    return { label: pinned ? 'Unpin' : 'Pin to sidebar', icon: 'pin', title: pinned ? 'Remove from the pinned sessions' : 'Keep this conversation in the pinned section at the top of the sidebar', run: () => togglePin(target) };
  }
  function archiveEntry(target: Session) {
    const archived = !!target.thread?.archived || isArchived(target);
    return { label: archived ? 'Restore to sidebar' : 'Archive from sidebar', icon: archived ? 'unarchive' as const : 'archive' as const,
      title: archived ? 'Restore this conversation to the sidebar' : 'Hide this conversation from the sidebar; search and Jump still find it', run: () => void toggleArchive(target) };
  }
  function endEntries(target: Session): MenuGroup['entries'] {
    const noun = target.thread?.parent ? 'thread' : 'session';
    const native = nativeIdentity(target.localId);
    if (native && !target.lifecycle?.end) return [];
    const blocked = !target.lifecycle?.end || lifecycleBlocked(target);
    return [{ label: `End ${noun}`, icon: 'power', tone: 'danger', disabled: blocked,
      title: `Exit idle ${harnessLabel(native?.harness)} without deleting history; resolve pending work first`, run: () => void lifecycle('end', target) },
    ...(target.lifecycle?.end && !target.thread?.archived && !isArchived(target) ? [{ label: `End and archive ${noun}`, icon: 'archive' as const, tone: 'danger' as const, disabled: blocked,
      title: 'Archive this conversation after the host confirms the end. Keep its history.', run: () => {
        if (lifecycleBlocked(target)) return;
        const pane = conversationView(target);
        void threadMutation({ action: 'end_archive', session: target.id, id: crypto.randomUUID() }).then(() => { if (pane) requestClose({ view: pane }); }, error => setNotice(error.message || `Could not end and archive the ${noun}.`));
      } }] : [])];
  }
  function lifecycleBlocked(target: Session) {
    return stale || !target.controllable || target.status !== 'online' || sending || !!lifecycleAction || !!pendingNavigation ||
      target.summary.state !== 'idle' || target.summary.pending || !!target.summary.terminalUi || !!target.question ||
      outbox.some(row => sameConversation(row, target)) || settings.some(row => sameConversation(row, target)) ||
      data.commands.some(row => row.session === target.id && ['accepted', 'uncertain'].includes(row.status));
  }
  async function stageAgySkip(target: Session, enabled: boolean) {
    if (stale || closing || sending || enabled && !available || !target.agySkip) return;
    setSending(true);
    try {
      const result = await api('agy-launch-policy', { session: target.id, machine: target.machine, localId: target.localId, enabled, reloadWhenIdle: !!target.bridgeReload });
      if (result.jobs?.length) rememberReloads(reloadJob.array().parse(result.jobs));
      else if (target.bridgeReload) { setNotice('Choice staged. Idle bridge reload not confirmed; check Control activity.'); return; }
      setNotice(target.bridgeReload ? 'Choice staged for idle bridge reload.' : 'Choice staged for next exact resume. This bridge cannot reload itself.');
    } catch { setNotice('Launch choice not confirmed. Check the conversation before retrying.'); }
    finally { setSending(false); }
  }
  /** Ends a session without waiting for it to be idle: a running turn stops and queued input is dropped. */
  async function forceQuit(target=session) {
    if (!target || stale || !target.controllable || target.status !== 'online' || !target.lifecycle?.end) return;
    if (!window.confirm(`Force quit ${sessionName(target)} now? A running turn stops mid-way and queued messages are dropped. The conversation history is kept and the session can be resumed.`)) return;
    if(selected===target.id){const index=orderedSessions.findIndex(row=>sameConversation(row,families.rootOf(target)));setEndedHold({id:target.id,machine:target.machine,localId:target.localId,index:Math.max(0,index),row:target});}
    try { const status = await requestEnd(target, true); if (!['invoked','accepted','uncertain'].includes(status)) setNotice(`Force quit for ${sessionName(target)} was not accepted (${status}).`); }
    catch { setNotice(`Force quit for ${sessionName(target)} is unconfirmed. Check Control activity.`); }
  }
  async function lifecycle(kind: 'detach' | 'end' | 'reload', target=session) {
    const session=target;
    if (!session || stale || !session.controllable || session.status !== 'online' || sending ||
      !(kind === 'reload' ? session.bridgeReload : session.lifecycle?.[kind]) || kind !== 'detach' && lifecycleBlocked(session)) return;
    if (kind === 'reload' && !window.confirm(`Reload the bridge and resume ${session.localId} in the same directory? No prompt will be sent.`)) return;
    if (kind === 'detach' && !window.confirm('Detach this session from the dashboard? Its Pi terminal keeps running. Reconnect there with /starchoir connect. Queued dashboard messages and pending settings for this conversation will be discarded. In-flight work may already have arrived.')) return;
    if (kind === 'end') { if(endRequests.current.has(session.id))return;
      if(selected===session.id){const index=orderedSessions.findIndex(row=>sameConversation(row,families.rootOf(session)));setEndedHold({id:session.id,machine:session.machine,localId:session.localId,index:Math.max(0,index),row:session});}
      try{await requestEnd(session);}catch{setNotice(`End request for ${sessionName(session)} is unconfirmed. Check Control activity.`);}return;
    }
    const id = crypto.randomUUID(); setLifecycleAction({ id, session: session.id, machine: session.machine, localId: session.localId, at: Date.now() });
    if (kind === 'detach') { setOutbox(previous => previous.filter(row => !sameConversation(row, session))); setSettings(previous => previous.filter(row => !sameConversation(row, session))); }
    setSending(true);
    try { const result = await api('control', { id, session: session.id, requestedAt: serverNow(), control: { kind } }); if (!['accepted', 'invoked'].includes(result.status)) setLifecycleAction(undefined); setNotice(`${outcome(result.status)} Check the original terminal if the connection stays open.`); }
    catch { setNotice('Session action delivery is unconfirmed. Check the host before retrying; no automatic retry.'); }
    finally { setSending(false); }
  }
  /** Reloads a native bridge at once, even mid-turn or with background tasks; a reload still waiting for idle is dropped. */
  async function reloadNow(target=session) {
    if (!target || stale || !target.controllable || target.status !== 'online' || !target.bridgeReload || sending) return;
    const id = crypto.randomUUID(); setLifecycleAction({ id, session: target.id, machine: target.machine, localId: target.localId, at: Date.now() });
    setSending(true);
    try {
      const result = await api('control', { id, session: target.id, requestedAt: serverNow(), control: { kind: 'reload', force: true } });
      if (!['accepted', 'invoked'].includes(result.status)) setLifecycleAction(undefined);
      else {
        const waiting = (data.reloads ?? []).filter(job => job.session === target.id && job.status === 'waiting').map(job => job.id);
        if (waiting.length) void cancelReloads(waiting).catch(() => undefined);
      }
      setNotice(outcome(result.status));
    } catch { setNotice('Reload delivery is unconfirmed. Check the host before retrying.'); }
    finally { setSending(false); }
  }
  async function runSlash(text: string) {
    if (text === '/quit') { await lifecycle('end'); return false; }
    if (!session || !slashReady) return false;
    if (window.confirm(`Run ${text} in this Pi session? It may modify files, start model work, disconnect remote access or open a dialog in the original terminal. No automatic retry.`)) return send({ kind: 'slash', text });
    return false;
  }
  // One-off questions and meta requests go to a long-lived Claude session in the home directory, started on first use.
  async function sendToDispatcher(target: Session, text: string) {
    const id = crypto.randomUUID();
    const result = await api('control', { id, session: target.id, requestedAt: serverNow(), control: { kind: target.summary.state === 'idle' ? 'prompt' : 'follow_up', text: text + dispatcherResultHint(id) } });
    if (!['accepted', 'invoked'].includes(result.status)) throw new Error(result.status);
    noteSent(target);
    toast('Sent to the Dispatcher.', { action: { label: 'Open', run: () => openFromToast(target.id) } });
  }
  async function askFromSearch() { if (await askDispatcher(searchQuery.trim())) { setSearchOpen(false); setSearchQuery(''); } }
  /** Uploads from the Dispatcher dialog go to the running Dispatcher, under the same rule as its own composer. */
  function dispatcherFiles(target: Session | undefined) {
    if (!target) return { session: '', available: false, unavailableReason: 'The Dispatcher is not running yet. Send a first message, then attach files.' };
    const ready = !stale && target.status === 'online' && !!target.controllable && !!target.files && (!nativeIdentity(target.localId) || !!target.uploadResume);
    return { session: target.id, available: ready, unavailableReason: ready ? undefined : 'The Dispatcher cannot take files right now.' };
  }
  async function askDispatcher(text: string) {
    const target = findDispatcher(data.sessions, data.localLaunchTarget?.id);
    try {
      if (target) { await sendToDispatcher(target, text); return true; }
      // The Dispatcher keeps one conversation: a stopped one resumes instead of a new one starting beside it.
      const stopped = canonicalDispatcher(data.sessions, data.localLaunchTarget?.id);
      if (stopped) {
        const id = crypto.randomUUID(); setPendingDispatch({ id, text, draft: text, conversation: { machine: stopped.machine, localId: stopped.localId } });
        const result = await api('resume', { id, session: stopped.id });
        if (!['launched', 'accepted', 'launching'].includes(result.status)) { setPendingDispatch(undefined); setNotice(`Could not resume the Dispatcher (${result.status}).`); return false; }
        setNotice('Resuming the Dispatcher…'); return true;
      }
      if (!data.launchSessions || data.localLaunchSessions === false) { setNotice('Starting the Dispatcher needs session launching on this coordinator.'); return false; }
      const id = crypto.randomUUID(); setPendingDispatch({ id, text: dispatcherBrief(window.location.origin) + text, draft: text });
      const result = await api('launch', { id, cwd: '~', harness: 'claude', name: DISPATCHER_NAME });
      if (!['launched', 'accepted'].includes(result.status)) { setPendingDispatch(undefined); setNotice(`Could not start the Dispatcher (${result.status}).`); return false; }
      setNotice('Starting the Dispatcher…'); return true;
    } catch { setPendingDispatch(undefined); setNotice('The Dispatcher did not confirm the request. Check its session before asking again.'); return false; }
  }
  // A message sent from the open session moves it up once the user switches to another one.
  function noteSent(target: Session) {
    const key = JSON.stringify([target.machine, target.localId]);
    if (key === orderHold.current?.key) { pendingBumps.current.add(key); return; }
    bumpConversation(target); void api('session-touch', { session: target.id }).catch(() => {});
  }
  function bumpConversation(scope: { machine: string; localId: string }) {
    setNewSessions(previous => previous.some(row=>sameConversation(row,scope)) ? previous.filter(row=>!sameConversation(row,scope)) : previous);
    const at = Date.now();
    setData(previous => ({ ...previous, sessions: sessionOrder.sort(previous.sessions.map(row => sameConversation(row, scope) ? { ...row, orderAt: at } : row)) }));
  }
  async function send(control: Control) {
    controlBoundary.current = crypto.randomUUID();
    if (!session || !available || sending || (control.kind === 'prompt' && session.summary.state !== 'idle')) return false;
    if (control.kind === 'thinking' && !session.thinkingControls || !['prompt', 'steer', 'follow_up', 'abort'].includes(control.kind) && !canManage) { setNotice(outcome('rejected_unsupported')); return false; }
    setSending(true);
    const request = { id: crypto.randomUUID(), session: session.id, requestedAt: serverNow(), control };
    try {
      const result = await api('control', request); setNotice(control.kind === 'background_tool' && result.status === 'rejected_scope' ? 'That tool call can\'t move to the background yet. Claude Code registers it a few seconds after it starts; try again shortly.' : ['accepted', 'invoked'].includes(result.status) ? control.kind === 'cancel_tools' ? 'Cancellation requested. Waiting for Pi to stop the tools.' : '' : outcome(result.status));
      if ((result.status === 'accepted' || result.status === 'invoked') && ['prompt', 'steer', 'follow_up'].includes(control.kind)) noteSent(session);
      if (control.kind === 'cancel_tools' && result.status === 'accepted') setCancelRequest({ id: request.id, session: session.id });
      if ('text' in control && control.kind !== 'slash') {
        if (result.status === 'accepted' || result.status === 'invoked') setQueuedHere(previous => [...previous.slice(-19), { id: request.id, session: session.id, text: control.text, mode: control.kind, delivery: result.status, seenPending: session.summary.pending, createdAt: request.requestedAt, receivedAt: Date.now() }]);
        updateComposer('', []);
      }
      return result.status === 'accepted' || result.status === 'invoked';
    }
    catch (error) {
      const reason = error instanceof Error && /^rejected_/.test(error.message) ? outcome(error.message) : error instanceof Error && (error as { status?: number }).status ? error.message : `No answer from the coordinator. Check the ${harnessName} session before sending the request again.`;
      setNotice(reason); return false;
    }
    finally { setSending(false); }
  }
  async function deleteSession() {
    if (!session || stale || sending || data.sessions.some(row => sameConversation(row, session) && row.status === 'online')) return;
    if (!window.confirm(`Delete ${sessionName(session)} from the coordinator? This removes its retained history, commands, schedules and labels for all runtimes. ${harnessName} session files and saved browser inputs are not removed. Reconnecting ${harnessName} can add the conversation again.`)) return;
    setSending(true);
    try {
      const removed = data.sessions.filter(row => sameConversation(row, session)).map(row => row.id);
      const inventory = await api('session/delete', { session: session.id }) as Inventory;
      authEpoch.current++;
      for (const id of removed) { contentCache.delete(id); historyCache.deleteSession(id); }
      setView(undefined); setSearchResults(undefined); setEndedHold(null); deliveryModes.forget({ machine: session.machine, localId: session.localId });
      setData(previous => reconcileLabelInventory(previous, { ...inventory, sessions: sessionOrder.sort(inventory.sessions) }));
      navigate(sessionPath(machine), { replace: true });
      setNotice(`Conversation deleted from the coordinator. ${harnessName} session files and saved browser inputs are unchanged.`);
    } catch (error) { setNotice((error as { status?: number }).status === 409 ? 'Deletion blocked: a runtime reconnected or a migration is still in progress.' : 'Deletion may or may not have completed. Refresh the session list before trying again.'); }
    finally { setSending(false); }
  }
  // Threads appear under their root while the family holds the open conversation, whatever the filters; otherwise only those needing attention do.
  const familyView = (family: FamilyRow<Session>) => {
    const open = familyHolds(family, [session, threadSession, focusedSession]);
    const attention = (row: Session) => threadNeedsAttention(row, activityFor(row).kind);
    return familyTree(family, open, attention, families, familyModes);
  };
  const badgesFor = (s: Session) => <SessionBadges remote={data.localLaunchTarget?.id && data.localLaunchTarget.id !== s.machine ? machineLabel(s.machine) : undefined} attention={s.summary.needsAttention} fresh={newSessions.some(row => sameConversation(row, s))} providerIssue={s.summary.providerIssue?.kind} />;
  function renderSidebarSession(s: Session, pinned = false, groupedByLabel = false, branch?: ThreadBranch<Session>, family?: FamilyRow<Session>, searchResult = false) {
    const child = !family && branch;
    const expanded = !!branch?.children.length;
    // Thread rows carry no label.
    const label = child ? undefined : data.labels?.find(label => label.id === s.labelId);
    const root = families.parentOf(s) && !threadHidden(s) ? families.rootOf(s) : undefined;
    const lead = child ? child.prefix : root ? threadTitle(root) : undefined;
    const pinnedRow = !query && !child && pinnedSessions.some(row => row.id === s.id);
    const activity = activityFor(s);
    const dots = branch?.dots.map(row => { const item = activityFor(row); return { key: row.id, kind: item.kind, label: `${threadTitle(row)}: ${item.label}` }; }) ?? [];
    // A collapsed family stands in for its focused member only when that member has no row.
    const current = !!focusedSession && (sameConversation(s, focusedSession)
      || !!branch?.dots.some(item => sameConversation(focusedSession, item)));
    const lastActivity = family ? familyLatest(family) : s.orderAt;
    const side = workspaceMainSide && (s.id === session?.id ? workspaceMainSide : s.id === threadSession?.id ? workspaceMainSide === 'left' ? 'right' : 'left' : undefined);
    const unreadRow = !s.thread?.archived && !isArchived(s) && isSessionUnread(s);
    return <div key={s.id} className="workspace-session-row">
      {branch?.expandable && <button type="button" className="thread-group-toggle icon-button" aria-expanded={expanded} aria-label={`${expanded ? 'Collapse' : 'Expand'} threads of ${sessionName(s)}`} onClick={() => setFamilyMode(s, expanded ? 'collapsed' : 'expanded')}><ActionIcon name="chevron-right" /></button>}
      <SessionLink machine={machine} session={s.id} blocked={sending} current={current} {...sessionDragProps({ id: s.id, title: sessionName(s), thread: !!root, accepts: dragged => { const row = data.sessions.find(item => item.id === dragged); return !!row && canMoveUnder(families, row, s); }, move: moveThreadTo, ...(pinnedRow ? { reorder: { accepts: dragged => pinnedSessions.some(row => row.id === dragged), place: (dragged, before) => placePin(dragged, s, before) } } : {}) })} className={`session-row ${label ? 'has-label' : ''} ${current ? 'selected' : ''} ${unreadRow ? 'is-unread' : ''} ${branch?.context ? 'thread-context' : ''} ${s.status !== 'online' || stale ? 'disconnected' : ''} ${!pinned && matchBySession.has(s.id) ? 'has-match' : ''} ${newSessions.some(row => sameConversation(row, s)) ? 'new-session' : ''}`} title={`${sessionName(s)} · ${machineLabel(s.machine)} · ${activity.hint}${unreadRow ? ' · Unread completion.' : ''}${lastActivity ? ` Last activity: ${new Date(lastActivity).toLocaleString()}.` : ''}`} key={s.id} onNavigate={() => { selectInlineSession(s); if (searchResult) { setSearchOpen(false); setSearchQuery(''); } return false; }}>
      <span className="sidebar-row-line"><StatusDot status={activity.kind} title={activity.hint} /><HarnessMark harness={nativeIdentity(s.localId)?.harness} /><strong>{lead && <ThreadPrefix title={lead} />}{sessionName(s)}{outbox.some(item => sameConversation(item, s) && item.uploads?.length && item.uploadStatus === 'attention') && <span className="upload-attention-dot" role="img" aria-label="Upload needs attention" title="Upload needs attention" />}</strong>{side && <SplitPaneMark side={side} />}{dots.length > 0 && <ThreadDots dots={dots} />}{badgesFor(s)}<span className="sr-only">{activity.label} · {machineLabel(s.machine)}{unreadRow && ' · Unread completion'}</span>{label && !groupedByLabel && <span className="session-row-label"><LabelPill label={label} /></span>}</span>
      {!pinned && matchBySession.has(s.id) && <span className="session-match"><span className="search-excerpt">{matchBySession.get(s.id)!.excerpt}</span><SearchMatchMeta title={matchBySession.get(s.id)!.source === 'title'} at={matchBySession.get(s.id)!.at} /></span>}
    </SessionLink><CommandMenu placement="icon" size="sm" align="end" portal label={`Sidebar actions: ${sessionName(s)}`} triggerContent={<ActionIcon name="more" />}
      groups={[{ label: 'Open session', entries: sessionDestinations.map(({ where, label }) => ({ label, run: () => openInPane(s, focusedPane.current, where, true) })) },
        { label: 'Session', entries: [renameEntry(s), ...(data.launchSessions ? [newThreadEntry(s)] : []), ...(!isDispatcher(s) ? [pinEntry(s)] : []), archiveEntry(s), ...endEntries(s)] },
        { label: 'This window', entries: focusEntries(s) }]} /></div>;
  }
  function renderFamily(root: Session, groupedByLabel = false, pinned = false) {
    const known = familyByRoot.get(conversationKey(root)); const family = known?.root.id === root.id ? known : undefined;
    if (!family) return renderSidebarSession(root, pinned, groupedByLabel);
    const renderBranch = (branch: ThreadBranch<Session>): React.ReactNode => <React.Fragment key={branch.session.id}>
      {renderSidebarSession(branch.session, pinned, groupedByLabel, branch, branch.session === root ? family : undefined)}
      {branch.children.length > 0 && <ThreadGroup rootTitle={sessionName(branch.session)}>{branch.children.map(renderBranch)}</ThreadGroup>}
    </React.Fragment>;
    return renderBranch(familyView(family));
  }
  function replyToMessage(entry: ContentEntry) {
    if (!session || selectedRef.current !== session.id || closing) return;
    const draft = textRef.current;
    if (draft.startsWith('/') && session.slashCommands?.some(command => command.name === draft.slice(1).split(/\s/, 1)[0])) { setNotice('Finish or clear the slash command draft before starting a reply.'); return; }
    const insertion = insertMessageReply(entry, '', 0, harnessName);
    if (!insertion) return;
    updateComposer(draft, attachmentsRef.current, insertion.text); setNotice('');
    messageInput.current?.focus({ preventScroll: true });
  }
  function previewCommentTarget(source: string) {
    const address = sessionIdentity(source);
    const target = address ? sessionForAddress(address, data.sessions) : data.sessions.find(row => row.id === source);
    if (!target && !address) return;
    return {
      key: conversationKey(target ?? address!), name: target ? sessionName(target) : 'Original session',
      send(comments: Map<string, string>) {
        if (!target || !sessionAvailable(target)) return 'Reconnect the original session to send these comments.';
        const handoff = projection.handoffFor(target.id);
        if (handoff && handoff.phase !== 'stopped' && (handoff.phase !== 'complete' || handoff.hold)) return 'Finish the harness switch before sending these comments.';
        const text = [...comments].map(([file, note]) => `${insertFileReference('', 0, file).text.trimEnd()}\n${note.trim()}`).join('\n\n');
        const problem = oversize(text, target); if (problem) return problem;
        const native = nativeIdentity(target.localId);
        const mode = acpHarness(native?.harness) ? 'prompt' : deliveryModes.read(target, native && native.harness !== 'claude' ? 'prompt' : 'steer');
        const deliver = delivery(target, mode, sending, true);
        if (!deliver.ready) return 'This session is busy. Your comments are still here.';
        if (!queueMessage(target, crypto.randomUUID(), text, deliver.sendMode, [], () => undefined)) return 'Could not save the message. Your comments are still here.';
        toast(`Comments queued for ${sessionName(target)}.`);
        return '';
      },
    };
  }
  function referenceFile(source: string, path: string): string {
    const input = messageInput.current;
    if (!input || input.disabled || !session || source !== selectedRef.current || source !== session.id || foreignFiles || closing) return 'Open the original conversation to reference this file.';
    const draft = textRef.current;
    if (draft.startsWith('/')) return 'Finish the slash command draft before adding a reference.';
    const at = rawMentionRange(projectMentions(draft), input.selectionEnd).end;
    const next = insertFileReference(draft, at, path), caret = visibleMentionCaret(next.text, next.caret);
    updateComposer(next.text,attachmentsRef.current,replyRef.current);
    requestAnimationFrame(() => { if (selectedRef.current === source && messageInput.current === input) { input.focus(); input.setSelectionRange(caret,caret); } });
    return '';
  }
  const timelineActions = useRef({ branchHere, send, navigateHistory, replyToMessage, referenceFile });
  timelineActions.current = { branchHere, send, navigateHistory, replyToMessage, referenceFile };
  const historyReady = !!session && historyReadyFor(session);
  function withHistory(row: Session, rows: ContentEntry[], transcript: React.ReactElement) {
    const available = sessionAvailable(row);
    return <ConversationHistory key={transcript.key} session={row.id} version={rows.at(-1)?.row.id} available={available} ready={historyReadyFor(row)} enabled={!!row.tree}
      branch={row.branchSessions ? target => timelineActions.current.branchHere(row, target) : undefined} branchReady={available && !sending && !pendingLaunch}
      load={async offset => treePage.parse((await api('tree', { session: row.id, offset })).page)}
      navigate={(kind, target, leaf) => timelineActions.current.navigateHistory(row, rows, kind, target, leaf)}>{transcript}</ConversationHistory>;
  }
  const historyConfirmed = available && !!snapshot && Math.abs(Date.now() - snapshot.fetchedAt) <= CONTENT_FRESH_MS && liveView?.rows.length === (contentMeta?.compactRowCount ?? contentMeta?.rowCount);
  const historyBranchReady = available && !sending && !pendingLaunch;
  const agyReaders = React.useMemo(() => new MessageReaders(), [loggedIn]);
  const selectedReaders = React.useMemo(() => new MessageReaders(), [selected, loggedIn]);
  const messageReaders = acpHarness(native?.harness) ? agyReaders : selectedReaders;
  const timelineKey = native ? session?.id : `${session?.id}/${liveView?.generation}`;
  const previousConversation = React.useMemo(() => previousFor(session, inventory.sessions, inventory.harnessSwitches ?? [], api), [session, inventory.sessions, inventory.harnessSwitches]);
  const timeline = React.useMemo(() => {
    if (!session || session.content?.mode !== 'live' || !liveView) return undefined;
    return <ThreadActionsContext.Provider value={threadActions}><BackgroundTool.Provider value={session.backgroundTools && !sending ? id => void timelineActions.current.send({ kind: 'background_tool', tool: id }) : undefined}><ReaderContext.Provider value={messageReaders}><FileContext.Provider value={{ session: session.id, available: available && previewSupported, unavailableReason: previewUnavailable, folderApproval: !!session.folderApproval, sessionGrant: native?.harness === 'agy', largeFileReads: !!session.largeFileReads, reference: path => timelineActions.current.referenceFile(session.id,path) }}>{withHistory(session, liveView.rows, <Conversation previous={previousConversation} positions={positions} onReply={entry => timelineActions.current.replyToMessage(entry)} historyCache={historyCache} controlsTarget={conversationControls} key={timelineKey} content={liveView} clockOffset={clockOffset} confirmed={!!historyConfirmed} sessionId={session.id} cancelTools={session.cancelTools && !sending ? id => { if (window.confirm('Cancel all tools running in this turn and continue with queued messages? Changes already made remain.')) void timelineActions.current.send({ kind: 'cancel_tools', tool: id }); } : undefined} loadHistory={async (before, signal) => historyPage.parse((await api('history', { session: session.id, before, compact: true }, signal)).page)} />)}</FileContext.Provider></ReaderContext.Provider></BackgroundTool.Provider></ThreadActionsContext.Provider>;
  }, [threadActions, data.launchSessions, positions, messageReaders, timelineKey, session, liveView, available, previewSupported, previewUnavailable, historyReady, historyBranchReady, historyConfirmed, historyCache, conversationControls, clockOffset, sending, previousConversation]);
  const savedInputs = React.useMemo(() => <SavedInputs store={drafts} messages={savedFollowups.map(row => ({ ...row, text: outboxRef.current.find(item => item.id === row.id)?.text ?? row.text }))} changed={row => { if (session && row.value.kind === 'composer' && sameConversation(row.scope, logicalScope ?? session)) { for (const item of attachmentsRef.current) uploader.current?.discard(item.id); textRef.current = ''; updateText(''); attachmentsRef.current = []; updateAttachments([]); replyRef.current = undefined; updateReply(undefined); setDraftError(''); } setRecoveryRevision(value => value + 1); }} />, [drafts, savedFollowups, outbox, session?.machine, session?.localId, recoveryRevision]);
  const handoffBlocked = startingSwitch || stale || closing || sending || uploadBusy || !!pendingNavigation || !!pendingLaunch || !!draftError;
  const launchTarget = (host: string) => data.harnessHandoff && data.launchSessions ? data.launchTargets?.find(target => target.id === host) : undefined;
  const handoffSource = handoff && data.sessions.find(row => row.id === handoff.source.id && sameConversation(row, handoff.source) && row.summary.cwd === handoff.cwd);
  const handoffLauncher = handoffSource && launchTarget(handoffSource.machine);
  // StableSessionList repaints only on a new revision, so the rows are rebuilt only then, not on every keystroke;
  // VirtualSessionList then mounts only the rows near the viewport.
  const sidebarRows = React.useMemo(() => {
    const rowItem = (row: Session, grouped = false): VirtualItem => ({ key: row.id, render: () => renderFamily(row, grouped) });
    // Pinned sessions lead the list as ordinary rows, under their own header when the list is grouped.
    const grouped = sidebarView === 'labels' || recentGroups;
    const pinnedItems: VirtualItem[] = query || !pinnedSessions.length ? [] : [...(grouped ? [{ key: 'pinned', render: () => <SidebarGroupHeader title="Pinned" count={pinnedSessions.length} /> }] : []), ...pinnedSessions.map(row => ({ key: row.id, render: () => renderFamily(row, false, true) }))];
    const sidebarItems: VirtualItem[] = [...pinnedItems, ...(!query && sidebarView === 'labels'
      ? sessionGroups.flatMap(group => [{ key: `label:${group.id}`, render: () => <SidebarGroupHeader title={group.label?.name ?? 'Unlabeled'} count={group.sessions.length} expanded={!collapsedLabels.has(group.id)} onToggle={() => toggleLabelGroup(group.id)} lead={group.label ? <LabelSwatch label={group.label} decorative /> : <span className="label-swatch label-swatch-empty" aria-hidden="true" />} /> }, ...(collapsedLabels.has(group.id) ? [] : group.sessions.map(row => rowItem(row, true)))])
      : recentGroups && !query ? recentGroupsList.flatMap(group => [{ key: `recent:${group.id}`, render: () => <SidebarGroupHeader title={group.label} count={group.sessions.length} /> }, ...group.sessions.map(row => rowItem(row))])
      : visibleSessions.map(row => rowItem(row)))];
    return <>
        <DetachDropBar move={moveThreadTo} />
        {sidebarView === 'projects' && !query && pinnedSessions.length > 0 && <VirtualSessionList items={pinnedItems} selectedKey={focusedGroupKey} />}
        {sidebarView === 'projects' && !query ? <ProjectGroups groups={projectGroupsList} projects={projectState.projects} revision={projectState.revision} renderSession={row => renderFamily(row)} needsAttention={row => !!row.summary.needsAttention} move={changeProjects} onError={setNotice} collapsed={collapsedProjects} setCollapsed={setCollapsedProjects} focus={id => setWindowFocus({ kind: 'project', id })} /> : <VirtualSessionList items={sidebarItems} selectedKey={query ? focusedSession?.id : focusedGroupKey} />}
        {query && <ExternalSearchResults matches={externalMatches} />}
        {!workspaceFilter && <LinkedSessions localMachine={data.localLaunchTarget?.id} request={requestLinkedSessions} lowData={dataSaver} query={query} machine={machine} filters={sessionFilters} onCount={setLinkedCount} onMachines={setLinkedMachines} />}
        {!visibleSessions.length && !externalMatches.length && !linkedCount && (!query || !searching && !searchError) && <p className="sidebar-empty">{sidebarView === 'labels' && sessionFilters.connection === 'offline' ? 'Offline sessions are hidden in Labels view. Switch to Recent to see them.' : sidebarView === 'labels' || sessionFilters.connection || sessionFilters.activity ? query ? 'No sessions in these search results match the filters.' : 'No sessions match these filters.' : query ? 'No matching sessions in the shared history.' : workspaceFilter ? 'No sessions in this workspace match the current view.' : data.sessions.length ? 'No sessions on this machine. Try another machine or load the extension in its TUI.' : 'Your running sessions will appear here.'}</p>}
</>;
  }, [sidebarRevision]);
  function paneOrganization(row: Session): PaneOrganization {
    const assignment = projectState.assignments.find(item => sameConversation(item, row));
    const project = assignment && projectState.projects.find(item => item.id === assignment.projectId);
    return { project: project && { name: project.name, path: projectPath(project, projectState.projects).join(' / ') }, label: data.labels?.find(label => label.id === row.labelId) };
  }
  // Lets a preview window name the session it belongs to and switch back to it.
  // The value changes only when the shown sessions do; lookups read the latest inventory, so an inventory update does not
  // make React search the whole dashboard for this context's readers.
  const previewLatest = useRef({ sessions: data.sessions, familyThreads, paneOrganization }); previewLatest.current = { sessions: data.sessions, familyThreads, paneOrganization };
  const previewVisible = [mainVisible ? session?.id : undefined, threadVisible ? threadSession?.id : undefined, ...visibleWorkspaceViews.map(view => view.startsWith('session/') ? paneSessions.byKey.get(view.slice(8))?.id : undefined)].filter((id): id is string => !!id).join('\n');
  const previewSessions = React.useMemo(() => {
    const visible = previewVisible ? previewVisible.split('\n') : [];
    return {
      visible,
      badge: (id: string) => {
        if (id === session?.id) return { label: 'Main', muted: !mainVisible };
        const row = previewLatest.current.familyThreads.find(item => item.id === id); if (!row) return undefined;
        const shown = visible.includes(id);
        return { label: threadTitle(row), muted: !shown, ...(shown ? {} : { title: `From ${threadTitle(row)}, not shown. Select to show it.` }) };
      },
      selected: session?.id,
      name: (id: string) => { const row = previewLatest.current.sessions.find(entry => entry.id === id); return row ? sessionName(row) : undefined; },
      organization: (id: string) => { const row = previewLatest.current.sessions.find(entry => entry.id === id); return row && previewLatest.current.paneOrganization(row); },
      open: (id: string) => threadLatest.current.openConversation(id),
    };
  }, [session?.id, previewVisible, mainVisible]);
  const alertRows = React.useMemo(() => jumpConversations(data.sessions).map(row => ({ id: row.id, name: sessionName(row), kind: activityFor(row).kind, question: row.question?.questions[0]?.question, conversation: conversationKey(row), reportsToParent: row.thread?.creator === 'agent' && !!row.thread.parent })), [data.sessions, stale]);
  // The focused pane's conversation (in any runtime) does not alert about itself; other visible panes still do. Alerts only show in a foregrounded tab.
  const alertShown = React.useMemo(() => {
    const key = focusedSession && conversationKey(focusedSession);
    return key ? alertRows.filter(row => row.conversation === key).map(row => row.id) : [];
  }, [alertRows, focusedSession?.machine, focusedSession?.localId]);
  // The oldest tool call still running for over 30 s, which holds back queued messages in Claude Code.
  const longRunningTool = (() => {
    if (!native || native.harness !== 'claude' || session?.summary.state !== 'working') return undefined;
    const running = (liveView?.rows ?? []).filter(entry => entry.row.kind === 'tool' && entry.row.state === 'running' && !entry.history && now - (entry.at ?? now) > 30_000);
    const oldest = running.sort((a, b) => (a.at ?? 0) - (b.at ?? 0))[0];
    if (!oldest || oldest.row.kind !== 'tool') return undefined;
    const since = oldest.at ?? now;
    // Only worth saying when the user has written since that call started.
    const waiting = (liveView?.rows ?? []).some(entry => entry.row.kind === 'message' && entry.row.role === 'user' && (entry.at ?? 0) > since);
    return waiting ? { tool: oldest.row.name, since } : undefined;
  })();
  const allDrafts = React.useMemo(() => {
    try { return drafts?.all() ?? []; } catch { return []; }
  }, [drafts, draftsTick, recoveryRevision]);
  async function markSessionReviewed(target: Pick<Session, 'machine' | 'localId'>) {
    const reviewedAt = serverNow();
    setData(previous => ({
      ...previous,
      sessions: previous.sessions.map(row => sameConversation(row, target) && row.review
        ? { ...row, review: { ...row.review, lastReviewedAt: Math.max(row.review.lastReviewedAt, reviewedAt) } }
        : row),
    }));
    await api('session/review', { machine: target.machine, localId: target.localId, reviewedAt });
  }
  useEffect(() => {
    if (!loggedIn || mobileSidebar || !focusedSession || !isSessionUnread(focusedSession)) return;
    const target = { machine: focusedSession.machine, localId: focusedSession.localId };
    let timer: number | undefined;
    const schedule = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      if (document.visibilityState !== 'visible' || (typeof document.hasFocus === 'function' && !document.hasFocus())) return;
      timer = window.setTimeout(() => { void markSessionReviewed(target).catch(() => {}); }, 1500);
    };
    schedule();
    window.addEventListener('focus', schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('focus', schedule);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [loggedIn, mobileSidebar, focusedSession?.machine, focusedSession?.localId, focusedSession?.review?.lastCompletedAt, focusedSession?.review?.lastReviewedAt]);
  function openWorkBoard(split = false) {
    if (!session) {
      requestFocus({ view: 'main' });
      closeNarrowSidebar();
      return;
    }
    if (!split) {
      if (boardOpen && boardExpanded && focusedView === WORK_BOARD_VIEW_ID) {
        setBoardExpanded(false);
        setBoardOpen(false);
        return;
      }
      setBoardOpen(true);
      setBoardExpanded(true);
      requestFocus({ view: WORK_BOARD_VIEW_ID });
      closeNarrowSidebar();
      return;
    }
    const beside = focusedPane.current === WORK_BOARD_VIEW_ID ? 'main' : focusedPane.current;
    setBoardOpen(true);
    setBoardExpanded(false);
    requestFocus({ view: WORK_BOARD_VIEW_ID, placement: { beside, where: 'right' } });
    closeNarrowSidebar();
  }
  function openUsagePane() { setUsageOpen(true); requestFocus({ view: USAGE_VIEW_ID, placement: { beside: focusedPane.current ?? 'main', where: 'right' } }); closeNarrowSidebar(); }
  // Building the board walks every known conversation; do it when its inputs change, not on every render.
  const boardHelpers = useRef({ activityFor, isArchived }); boardHelpers.current = { activityFor, isArchived };
  const workSummary = React.useMemo(() => buildWorkBoard({
    sessions: data.sessions,
    suggestions: data.suggestions,
    wakeups: data.wakeups,
    drafts: allDrafts,
    projectState,
    labels: data.labels,
    filters: workspaceFilter ? { workspaceId: workspaceFilter } : {},
    activityFor: row => boardHelpers.current.activityFor(row),
    sessionName,
    isArchived: row => boardHelpers.current.isArchived(row),
  }), [data.sessions, data.suggestions, data.wakeups, allDrafts, projectState, data.labels, workspaceFilter, archived, kept, stale, lifecycleAction]);
  const mentionCandidates = React.useMemo(() => workspaceFilter ? data.sessions.filter(row => (row.workspaceId ?? DEFAULT_WORKSPACE) === workspaceFilter) : data.sessions, [workspaceFilter, data.sessions]);
  const mentionHelpers = useRef({ machineLabel, jumpHistory }); mentionHelpers.current = { machineLabel, jumpHistory };
  // One value for the dashboard's lifetime: readers take the latest sessions when they render, so an inventory update does not
  // make React search the whole tree for them.
  const mentionLatest = useRef({ sessions: mentionCandidates, connected: !stale }); mentionLatest.current = { sessions: mentionCandidates, connected: !stale };
  const mentionSource = React.useMemo(() => ({ get sessions() { return mentionLatest.current.sessions; }, get connected() { return mentionLatest.current.connected; },
    machineLabel: (id: string) => mentionHelpers.current.machineLabel(id),
    usage: (row: Parameters<typeof jumpHistory.score>[0], at: number) => mentionHelpers.current.jumpHistory.score(row, at),
    name: (id: string) => { const row = mentionLatest.current.sessions.find(item => item.id === id); return row ? sessionName(row) : 'Untitled session'; } }), []);
  const effectiveBoardFilters: WorkBoardFilters = React.useMemo(() => ({ ...boardFilters, ...(boardFilters.workspaceId === undefined && workspaceFilter ? { workspaceId: workspaceFilter } : {}) }), [boardFilters, workspaceFilter]);
  if (!authChecked || loggedIn && restoredWorkspace && !lastUpdate) return <main className="login-page"><div className="login-content"><div className="brand"><img className="brand-mark" src="/icon.svg" alt="" width={32} height={32} /> Starchoir</div><h1>Connecting…</h1><p role="status">{authError ? 'Could not verify your saved session. Retrying; your saved input is unchanged.' : 'Checking your saved session…'}</p>{authError && <button type="button" onClick={() => { setAuthError(false); setAuthRetry(value => value + 1); }}>Retry connection</button>}</div></main>;
  if (!loggedIn) return <main className="login-page"><div className="login-content">
    <div className="brand"><img className="brand-mark" src="/icon.svg" alt="" width={32} height={32} /> Starchoir</div>
    <h1>Your sessions, in one place.</h1><p className="login-intro">Read conversations and send messages to Pi, Codex, Antigravity and Claude Code sessions on your machines.</p>
    <form className="login-form" aria-busy={signingIn} onSubmit={async e => { e.preventDefault(); if (signingIn) return; const fields = new window.FormData(e.currentTarget); setSigningIn(true); try { await api('login', { token: String(fields.get('token') ?? ''), ...(fields.get('remember') ? { remember: true } : {}) }); authEpoch.current++; setAuthChecked(true); setLoggedIn(true); setNotice(''); } catch { setNotice('Couldn\'t sign in. Check that the token matches this coordinator.'); } finally { setSigningIn(false); } }}>
      <label htmlFor="credential">Admin credential</label><input id="credential" name="token" type="password" autoComplete="current-password" required aria-describedby="credential-help" />
      <p id="credential-help" className="muted">Read the generated admin-token file in the coordinator’s user-local state directory using a local editor, outside any agent session. Paste it only here, never into a prompt or URL.</p><label className="remember-session"><input type="checkbox" name="remember" />Keep me signed in for 30 days on this device</label><button className="primary" disabled={signingIn}>{signingIn ? 'Signing in…' : 'Log in'}</button>
    </form><p role="alert" className="notice">{notice}</p><footer className="login-footer">Single-user administrative access<br />Connect a computer in Settings &gt; Machines.</footer>
  </div></main>;
  const sharedFiles = session && <SessionFiles access={{ session: session.id, available: available && previewSupported, unavailableReason: previewUnavailable, folderApproval: !!session.folderApproval, sessionGrant: native?.harness === 'agy', largeFileReads: !!session.largeFileReads, reference: path => timelineActions.current.referenceFile(session.id, path) }} content={liveView} online={available} request={api} />;
  const needsYouCount = workSummary.counts.needsYou;
  async function focusDone(target: Session) {
    const inventory = await api('focus/done', { session: target.id }) as Inventory;
    setData(previous => reconcileLabelInventory(previous, { ...inventory, sessions: sessionOrder.sort(inventory.sessions) }));
  }
  async function dismissSuggestion(id: string) {
    const inventory = await api('work/suggestion', { action: 'dismiss', id }) as Inventory;
    applyInventory(inventory);
  }
  async function doneAndEndFromBoard(target: Session) {
    await markSessionReviewed(target);
    await lifecycle('end', target);
  }
  async function dismissAttentionFromBoard(target: Session) {
    await sendControl(target, { kind: 'clear_attention' });
  }
  async function markReportSeenFromBoard(target: Session) {
    await threadMutation({ action: 'seen', session: target.id });
  }
  async function resumeGoalFromBoard(target: Session) {
    await sendControl(target, { kind: 'slash', text: '/goal resume' });
  }
  function discardDraftFromBoard(target: Session) {
    try {
      drafts?.save({ machine: target.machine, localId: target.localId }, { kind: 'composer', text: '', mode: 'prompt' });
      if (session && sameConversation(target, session)) updateComposer('', [], undefined);
      setDraftsTick(value => value + 1);
    } catch { setNotice('Could not discard that draft.'); }
  }
  async function queueSuggestionFromBoard(target: Session, promptText: string, suggestionId: string) {
    const tNative = nativeIdentity(target.localId);
    const deliverMode = acpHarness(tNative?.harness) ? 'prompt' : deliveryModes.read(target, tNative && tNative.harness !== 'claude' ? 'prompt' : 'steer');
    if (!queueMessage(target, crypto.randomUUID(), `Next, work on: ${promptText}`, deliverMode, [], () => undefined)) return;
    await dismissSuggestion(suggestionId);
  }
  function openFromBoard(target: Session, openMode: 'open' | 'split') {
    if (sending) return;
    if (openMode === 'split') {
      if (boardExpanded) setBoardExpanded(false);
      openInPane(target, session ? WORK_BOARD_VIEW_ID : 'main', 'right');
      return;
    }
    selectInlineSession(target);
  }
  function updateBoardLayout(pref: BoardLayoutPref) {
    setBoardLayoutPref(pref);
    writeBoardLayoutPref(pref);
  }
  const boardProject = effectiveBoardFilters.projectId ? projectState.projects.find(item => item.id === effectiveBoardFilters.projectId) : undefined;
  const workOrganization: PaneOrganization | undefined = boardProject
    ? { project: { name: boardProject.name, path: projectPath(boardProject, projectState.projects).join(' / ') } }
    : undefined;
  const workHeader = <WorkBoardHeader counts={workSummary.counts} layoutPref={boardLayoutPref} onLayoutPref={updateBoardLayout} />;
  const workBoardElement = <WorkBoard
    gestures={sessionSwipe}
    sessions={data.sessions}
    suggestions={data.suggestions}
    wakeups={data.wakeups}
    drafts={allDrafts}
    machines={data.machines}
    workspaces={data.workspaces}
    projectState={projectState}
    labels={data.labels}
    filters={effectiveBoardFilters}
    onFilters={next => setBoardFilters(next)}
    layoutPref={boardLayoutPref}
    now={now}
    stale={stale}
    activityFor={activityFor}
    sessionName={sessionName}
    isArchived={isArchived}
    onOpen={openFromBoard}
    onReviewed={markSessionReviewed}
    onDoneAndEnd={doneAndEndFromBoard}
    onDismissAttention={dismissAttentionFromBoard}
    onMarkReportSeen={markReportSeenFromBoard}
    onResumeGoal={resumeGoalFromBoard}
    onDiscardDraft={discardDraftFromBoard}
    onQueueSuggestion={queueSuggestionFromBoard}
    onDismissSuggestion={dismissSuggestion}
    onCancelWakeup={id => cancelWakeups([id])}
  />;
  const familyActions = {
    openAsMain: (row: Session) => { if (sending) return; prepareSessionSelection(row); navigate(sessionPath(machine, row.id)); },
  };
  function familyOf(row: Session) {
    const root = families.rootOf(row);
    const members = families.descendantsOf(root).flatMap(member => sameConversation(member, row) ? [row] : threadHidden(member) ? [] : [member]);
    return { main: sameConversation(row, root) ? row : root, threads: members };
  }
  function openFamilyTab(target: Session, view: string) {
    if (sending) return;
    const existing = conversationView(target);
    if (existing) requestFocus({ view: existing });
    else if ((view === 'main' || view === 'thread') && familyThreads.some(row => sameConversation(row, target))) showThread(target);
    else openInPane(target, view, 'tab');
  }
  function familyMenu(row: Session, view: string) {
    const { main, threads } = familyOf(row);
    const starting = pendingThreads.some(pending => pending.parent === main.id || threads.some(thread => thread.id === pending.parent));
    if (!threads.length && !starting) return;
    const start = () => openThreadForm(row);
    return <ThreadMenu main={main} threads={threads} selected={row.id} starting={starting} activity={activityFor} hasDraft={threadDraft}
      onSelect={target => openFamilyTab(target, view)} onNew={data.launchSessions ? start : undefined} />;
  }
  function paneOutbox(threadSession: Session): ThreadOutbox { return {
    local: outbox.filter(item => sameConversation(item, threadSession)), submitted: queuedHere, sending, modes: deliveryModes, dashboard: !!data.launchSessions, multipart: !!data.multipartUploads,
    queue: (id, text, mode, uploads, handoff) => queueMessage(threadSession, id, text, mode, uploads, handoff) ? '' : 'The message could not be saved on this device. It stays here.',
    redirect: (id, text) => {
      if (queueDispatching.current) return false;
      controlBoundary.current = id;
      return dispatchInputs([{ id, session: threadSession.id, machine: threadSession.machine, localId: threadSession.localId, text, mode: 'prompt', expectedTurnId: threadSession.summary.activeTurnId, state: 'sending' }], threadSession, true);
    },
    recall: (id, draft, mode) => {
      const item = outboxRef.current.find(row => row.id === id && (row.state === 'queued' || row.state === 'uncertain'));
      if (!item || !sameConversation(item, threadSession)) return undefined;
      try {
        if (!followups || !persistenceReady.current) throw new Error('Storage unavailable');
        if (draft.trim()) followups.backup({ id: crypto.randomUUID(), session: threadSession.id, machine: threadSession.machine, localId: threadSession.localId, text: draft, mode, state: 'queued' });
        return setOutbox(previous => previous.filter(row => row.id !== id)) ? item : undefined;
      } catch { setNotice('Could not preserve the current draft. The queued message has not been recalled.'); return undefined; }
    },
    edit: (id, text) => { setOutbox(previous => previous.map(row => row.id === id && row.state === 'queued' ? { ...row, text } : row), true); },
    resend: resendUncertain, remove: dismissQueued,
    slash: async text => {
      if (text === '/quit') { await lifecycle('end', threadSession); return false; }
      if (!window.confirm(`Run ${text} in this Pi session? It may modify files, start model work, disconnect remote access or open a dialog in the original terminal. No automatic retry.`)) return false;
      try { const result = await api('control', { id: crypto.randomUUID(), session: threadSession.id, requestedAt: serverNow(), control: { kind: 'slash', text } }); return ['accepted', 'invoked'].includes(result.status); }
      catch { setNotice(`${text} did not reach the thread.`); return false; }
    },
    startThread: data.launchSessions && !stale ? (brief, latest, done, anchor) => { setThreadForm({ latest, brief, parent: threadSession, done, anchor, key: Date.now() }); } : undefined,
  }; }
  /** A control for a session other than the main one; only failures show. */
  async function sendControl(target: Session, control: Control) {
    controlBoundary.current = crypto.randomUUID();
    try {
      const result = await api('control', { id: crypto.randomUUID(), session: target.id, requestedAt: serverNow(), control });
      if (result.status === 'accepted' || result.status === 'invoked') return true;
      setNotice(`${sessionName(target)} did not take ${control.kind.replaceAll('_', ' ')} (${result.status}).`); return false;
    } catch (error) { setNotice(error instanceof Error && error.message ? error.message : `No answer from the coordinator. Check ${sessionName(target)} before retrying.`); return false; }
  }
  /** Every action of a session or thread pane, in the header menu; `primary` is the main pane. */
  function sessionMenu(t: Session, primary: boolean): MenuGroup[] {
    const tNative = nativeIdentity(t.localId), tAvailable = sessionAvailable(t), blocked = controlsBlocked(t, tAvailable), tHarness = harnessLabel(tNative?.harness);
    const compactable = supportsCompaction(t.localId, t.advancedControls, t.lifecycle);
    const clearBlocked = !tAvailable || sending || !!pendingNavigation || t.summary.state !== 'idle' || t.summary.pending || !!t.question || outbox.some(row => sameConversation(row, t)) || settings.some(row => sameConversation(row, t));
    const copy = (what: string, value: string) => () => { void (async () => { try { await navigator.clipboard.writeText(value); toast(`${what} copied.`, { tone: 'success', timeout: 3500 }); } catch { toast(`Unable to copy the ${what.toLowerCase()}.`, { tone: 'danger' }); } })(); };
    return [
      { label: 'Conversation', entries: [
        renameEntry(t),
        ...(data.launchSessions ? [newThreadEntry(t)] : []),
        ...(t.lifecycle?.clearContext ? [{ id: 'clear', label: 'Clear conversation', icon: 'clear' as const, disabled: clearBlocked, title: 'Clear model context without changing this session', run: () => void clearConversation(t) }] : []),
        ...(tNative && t.lifecycle?.newSession ? [{ label: 'Start new conversation', icon: 'new' as const, disabled: clearBlocked, title: 'Start a separate conversation in this terminal', run: () => void newSessionHere(t) }] : []),
        ...(!tNative || compactable ? [{ id: 'compact', label: 'Compact context', icon: 'compact' as const, disabled: !compactable || !!blocked, title: !compactable ? `Compaction is unavailable for ${tHarness}.` : blocked || 'Compact context', run: () => void sendControl(t, { kind: 'compact' }) }] : []),
      ] },
      { label: ORGANIZE_GROUP, entries: [
        ...(!isDispatcher(t) ? [pinEntry(t)] : []),
        archiveEntry(t),
        { label: 'Move under', icon: 'move' as const, furtherInput: true, disabled: stale, run: () => setMoveUnder(t) },
        ...(families.parentOf(t) ? [{ label: 'Detach from parent', icon: 'detach' as const, disabled: stale, run: () => moveThreadTo(t.id, null) }] : []),
        ...(!primary ? [{ label: 'Open as main session', icon: 'open' as const, run: () => familyActions.openAsMain(t) }] : []),
      ] },
      { label: 'Copy', entries: [
        { label: 'Copy link', icon: 'copy-link' as const, run: copy('Link', window.location.origin + sessionPath(machine, t.id)) },
        { label: 'Copy local session ID', icon: 'copy' as const, title: t.localId, run: copy('Local session ID', t.localId) },
        { label: 'Copy coordinator session path', icon: 'copy-path' as const, title: t.id, run: copy('Coordinator session path', t.id) },
      ] },
      { label: 'Maintenance', entries: [
        ...(!tNative ? [{ label: 'Reload extensions', icon: 'reload' as const, disabled: !!blocked, title: blocked || 'Reload extensions', run: () => { if (window.confirm('Reload extensions in this Pi session? Active extension state will restart.')) void sendControl(t, { kind: 'reload' }); } }] : []),
        ...(tNative && t.bridgeReload ? [{ label: 'Reload bridge', icon: 'reload' as const, disabled: lifecycleBlocked(t), title: `Reload the installed bridge and resume ${t.localId}`, run: () => void lifecycle('reload', t) }] : []),
        ...(tNative && t.bridgeReload ? [{ label: 'Reload bridge now', icon: 'reload' as const, disabled: stale || !t.controllable || t.status !== 'online' || sending, title: 'Reload the bridge now, even mid-turn or with background tasks running', run: () => void reloadNow(t) }] : []),
        ...(t.lifecycle?.detach ? [{ label: 'Detach from dashboard', icon: 'detach' as const, disabled: !tAvailable || sending, title: 'Disconnect remote access; keep the terminal running', run: () => void lifecycle('detach', t) }] : []),
      ] },
      { label: 'Stop', entries: [
        ...endEntries(t),
        ...(t.lifecycle?.end ? [{ label: 'Force quit', icon: 'stop' as const, tone: 'danger' as const, disabled: stale || !t.controllable || t.status !== 'online', title: `Stop ${tHarness} now, even mid-turn; queued messages are dropped, history is kept`, run: () => void forceQuit(t) }] : []),
        ...(primary ? [{ label: 'Delete from coordinator', icon: 'delete' as const, tone: 'danger' as const, disabled: stale || sending || onlineConversations.has(conversationKey(t)), title: `Delete offline conversation and coordinator records; ${tHarness} session files are kept`, run: () => void deleteSession() }] : []),
      ] },
    ];
  }
  // The thread lane's toolbar: the main session's, bound to the thread.
  function paneTools(t: Session, outboxBinding: ThreadOutbox, focus: () => void) {
    const tNative = nativeIdentity(t.localId), tAvailable = sessionAvailable(t);
    const mode = acpHarness(tNative?.harness) ? 'prompt' : deliveryModes.read(t, tNative && tNative.harness !== 'claude' ? 'prompt' : 'steer');
    const deliver = delivery(t, mode, sending, tAvailable);
    return {
      usage: (rows: ContentEntry[] | undefined) => <ProviderUsageReadout rows={rows} harness={tNative?.harness} key={`usage/${t.id}`} session={t.id} summary={t.summary} available={tAvailable} supported={!!t.providerUsage} load={(signal, refresh) => api('provider-usage', { session: t.id, refresh }, signal)} />,
      tools: <>
        <HarnessPicker source={t} target={launchTarget(t.machine)} sessions={data.sessions} modelLists={data.modelLists} api={api} pinnedModels={data.pinnedModels} onPinnedChange={changePinnedModels} disabled={!!outboxBinding.switching && outboxBinding.switching.phase !== 'complete' || stale || sending || startingSwitch || uploadBusy || !!handoff || !!pendingNavigation || !!pendingLaunch} seamless={!!data.harnessSwitches && !!t.advancedControls && !!t.lifecycle?.end} choose={(kind, opener, hold, model) => void chooseHarness(kind, opener, t, hold, model)} />
        <SessionTools key={t.id} session={t} online={!stale && t.status === 'online'} now={now} goalReady={tAvailable && !!t.advancedControls && !sending && t.summary.state === 'idle' && !t.summary.pending && !t.question} run={outboxBinding.slash}
          openWork={{ canSend: deliver.ready, queue: text => { queueMessage(t, crypto.randomUUID(), text, deliver.sendMode, [], () => undefined); },
            reply: focus, done: () => focusDone(t) }} />
      </>,
    };
  }
  const compactPaneHeader = compactBar || visibleWorkspaceViews.length > 1;
  const labelProps = (row: Session): SessionLabelProps => ({ session: row.id, current: data.labels?.find(label => label.id === row.labelId), labels: data.labels ?? [], disabled: stale, mutate: changeLabel });
  /** The stateful maintenance controls of the details drawer; one-shot actions live in the header menu. */
  function maintenanceFor(row: Session, primary: boolean) {
    const rowNative = !!nativeIdentity(row.localId), rowAvailable = sessionAvailable(row) && !sending && !pendingNavigation;
    const latest = (kind: 'reload' | 'restart') => data.reloads?.filter(job => job.session === row.id && (job.kind ?? 'reload') === kind).sort((a, b) => b.created - a.created)[0];
    return <>
      {!rowNative && <span id={`conversation-history-control/${row.id}`} className="sheet-history-control" />}
      {!rowNative && <DeferredReload compact key={`reload/${row.id}`} session={row.id} available={rowAvailable && supportsExtensionReload(row.localId, row.advancedControls)} job={latest('reload')} queue={queueReloads} cancel={cancelReloads} />}
      {row.lifecycle?.restart && <DeferredReload compact kind="restart" key={`restart/${row.id}`} session={row.id} available={rowAvailable} job={latest('restart')} queue={queueReloads} cancel={cancelReloads} />}
      {primary && row.files && !rowNative && <button type="button" className="sheet-action" aria-label="Clean unused uploads" disabled={!available || cleaningUploads || !!attachmentIssue} title="Remove unreferenced uploads from this session. Files linked in sent messages or the current draft are kept; unlinked files expire after 24 hours." onClick={() => void cleanUploads()}><ActionIcon name="clean" /><span>{cleaningUploads ? 'Cleaning' : 'Clean uploads'}</span></button>}
      <WorkflowBoard key={`workflow/${row.machine}/${row.localId}`} machine={row.machine} localId={row.localId} />
    </>;
  }
  function organizeSession(row: Session, ready: boolean) {
    return <><section className="sheet-section" aria-label="Organize"><h3>Organize</h3><div className="sheet-fields">
      <div className="sheet-field"><span className="sheet-field-label" aria-hidden="true">Project</span><ProjectSelect projects={projectState.projects} value={projectState.assignments.find(assignment => sameConversation(assignment, row))?.projectId} disabled={!ready} onChange={value => void changeProjects({ action: 'assign', machine: row.machine, localId: row.localId, projectId: value })} /></div>
      {data.workspaces && <SessionWorkspacePicker session={row} spaces={data.workspaces} move={workspaceId => changeWorkspace({ action: 'assign', session: row.id, previous: row.workspaceId ?? DEFAULT_WORKSPACE, workspaceId }, row).then(() => {})} />}
    </div>
    </section>
    {data.mailVersion !== undefined && <SessionMail key={row.id} session={row.id} api={api} />}</>;
  }
  /** The names of the sessions above a thread, root first; empty for a top-level session. */
  function ancestorRows(row: Session) {
    const rows: Session[] = [];
    for (let parent = row.thread?.parent, seen = 0; parent && seen < 12; seen++) {
      const ref = parent, above = data.sessions.find(item => sameConversation(item, ref)); if (!above) break;
      rows.unshift(above); parent = above.thread?.parent;
    }
    return rows;
  }
  /** The family menu and the linked sessions above `row`, for the line above its composer. */
  function composerFamily(row: Session, view: string) {
    return { menu: familyMenu(row, view), path: ancestorRows(row).map(above => ({ title: sessionName(above), open: () => openFamilyTab(above, view) })) };
  }
  function conversationPane(row: Session, config: { id: string; thread: boolean; placement?: WorkspaceView['placement']; close: () => void }): WorkspaceView {
    const bound = paneOutbox(row);
    const handoff = projection.handoffFor(row.id);
    if (handoff && (handoff.phase !== 'complete' || handoff.hold) && handoff.phase !== 'stopped') bound.switching = handoff;
    const { id, thread, placement, close } = config;
    const title = sessionName(row);
    const rename = stale ? undefined : renameEntry(row).run;
    const focus = () => document.getElementById(tabPanelId(id, row.id))?.querySelector('textarea')?.focus({ preventScroll: true });
    const tools = paneTools(row, bound, thread ? () => threadInput.current?.focus({ preventScroll: true }) : focus);
    const pending = settings.find(item => sameConversation(item, row));
    // The titles above this thread, root first; the tab shows one of them over its own title.
    const threadPath = ancestorRows(row).map(sessionName);
    return { id, title, rename, threadPath: threadPath.length ? threadPath : undefined, kind: thread ? 'thread' : 'session', activity: activityFor(row), placement, close, organization: paneOrganization(row),
      popOut: () => popOut(sessionPath(machine === row.machine ? machine : '', row.id)), popIn: poppedOut ? () => popIn({ kind: 'session', session: row.id }) : undefined,
      header: <SessionPaneHeader key={conversationKey(row)} className="lane-bar" session={row} title={title} kind={thread ? 'thread' : 'session'} activity={activityFor(row)} badges={badgesFor(row)} rename={rename} label={labelProps(row)}
        groups={sessionMenu(row, false)} quick={wideActions && !compactPaneHeader}
        details={<SessionPanel key={row.id} scratchpad={row.scratchpad ? <Scratchpad session={row.id} /> : undefined} info={<SessionFacts session={row} machineName={machineLabel(row.machine)} />} records={<ConversationCards session={row.id} load={requestConversationRecords} />}
          manage={organizeSession(row, sessionAvailable(row))} activity={<SessionActivity session={row} commands={data.commands} available={sessionAvailable(row)} clockOffset={clockOffset} />} maintenance={maintenanceFor(row, false)} />} />,
      body: <ThreadActionsContext.Provider value={actionsForParent(row)}><ThreadPane id={id} session={row} family={composerFamily(row, id)} withHistory={(rows, transcript) => withHistory(row, rows, transcript)} previous={previousFor(row, inventory.sessions, inventory.harnessSwitches ?? [], api)} title={title} sessionTab={!thread} swipe={sessionSwipe} outbox={bound} usage={tools.usage} tools={tools.tools} input={thread ? threadInput : undefined} newThreadRef={start => { if (start) paneNewThread.current.set(id, start); else paneNewThread.current.delete(id); }}
        toolbar={mode => <ComposerSettings session={row} delivery={mode} stale={stale} closing={endRequests.current.has(row.id)} pending={pending} queueSetting={(kind, value) => queueSetting(row, kind, value)} request={api} commands={data.commands}
          send={control => void sendControl(row, control)} modelLists={data.modelLists} pinnedModels={data.pinnedModels} onPinnedChange={changePinnedModels} stageAgySkip={row.agySkip ? enabled => void stageAgySkip(row, enabled) : undefined} />}
        pendingBar={pending && <PendingSettingsBar session={row} pending={pending} available={row.controllable && !stale} clear={() => clearSettings(row)} />} contentCache={contentCache} historyCache={historyCache} drafts={drafts} request={api} stale={stale} inventoryAt={lastUpdate} clockOffset={clockOffset}
        onResume={row.resumable ? requestId => api('resume', { id: requestId, session: row.id }) : undefined} machineName={machineLabel(row.machine)} /></ThreadActionsContext.Provider>,
    };
  }
  const conversationPanes: WorkspaceView[] = [];
  if (boardOpen && session) conversationPanes.push({
    id: WORK_BOARD_VIEW_ID, title: 'Work', kind: 'board',
    header: workHeader, organization: workOrganization,
    expanded: boardExpanded, setExpanded: setBoardExpanded,
    placement: { beside: 'main', where: 'right' },
    close: () => { setBoardExpanded(false); setBoardOpen(false); },
    body: workBoardElement,
  });
  if (usageOpen) conversationPanes.push({
    id: USAGE_VIEW_ID, title: 'Usage', kind: 'board', expanded: usageExpanded, setExpanded: setUsageExpanded,
    placement: { beside: 'main', where: 'right' }, close: () => { setUsageExpanded(false); setUsageOpen(false); },
    body: <UsagePane load={loadSidebarUsage} />,
  });
  if (threadSession) conversationPanes.push(conversationPane(threadSession, { id: 'thread', thread: true, placement: { beside: 'main', where: 'tab' }, close: closeThread }));
  for (const pane of extraByConversation.values()) {
    const row = paneSessions.byKey.get(pane.key)!;
    if (session && sameConversation(session, row) || threadSession && sameConversation(threadSession, row)) continue;
    conversationPanes.push(conversationPane(row, { id: `session/${pane.key}`, thread: false, placement: pane.placement, close: () => setExtraPanes(previous => previous.filter(item => paneSessions.byKey.get(item.key) !== row)) }));
  }
  // Use models and thinking capabilities reported on the target machine, including in secondary panes.
  const threadParent = threadForm && (threadForm.parent ?? session), threadParentHarness = threadParent ? nativeIdentity(threadParent.localId)?.harness ?? 'pi' : undefined;
  const threadHarnesses: ThreadHarness[] | undefined = threadParent ? ['pi', ...(launchTarget(threadParent.machine)?.harnesses ?? [])] : undefined;
  const threadThinking = (kind: ThreadHarness, model: string) => {
    if (!model || !threadParent) return undefined;
    return [threadParent, ...data.sessions].find(row => row.machine === threadParent.machine && row.thinkingControls && row.advancedControls && row.summary.model === model && (nativeIdentity(row.localId)?.harness ?? 'pi') === kind)?.summary.thinkingLevels;
  };
  const threadModels = threadParent ? Object.fromEntries((['pi', ...nativeHarness.options] as ThreadHarness[]).flatMap(kind => { const list = (kind === threadParentHarness ? threadParent.summary.models : undefined) ?? data.modelLists?.[`${threadParent.machine}/${kind}`]; return list?.length ? [[kind, list]] : []; })) as Partial<Record<ThreadHarness, string[]>> : undefined;
  const threadCatalogs = threadParent ? Object.fromEntries((['pi', ...nativeHarness.options] as ThreadHarness[]).flatMap(kind => { const id = kind === threadParentHarness ? threadParent.id : data.sessions.find(row => row.machine === threadParent.machine && row.controllable && (nativeIdentity(row.localId)?.harness ?? 'pi') === kind)?.id; return id ? [[kind, id]] : []; })) as Partial<Record<ThreadHarness, string>> : undefined;
  const layoutGroups: MenuGroup[] = [
          ...(session ? [{ label: 'Work', entries: [{ label: 'Open Work beside this session', icon: 'open-work' as const, run: () => openWorkBoard(true) }] }] : []),
          { label: 'Arrange open panes', iconRow: true, entries: [
            { label: 'Equalize columns', icon: 'layout-equal-columns', run: () => arrangeWorkspace('equalize-columns') },
            { label: 'Equalize rows', icon: 'layout-equal-rows', run: () => arrangeWorkspace('equalize-rows') },
            { label: 'Rearrange into columns', icon: 'layout-columns', run: () => arrangeWorkspace('columns') },
            { label: 'Rearrange into rows', icon: 'layout-rows', run: () => arrangeWorkspace('rows') },
            { label: 'Equal grid', icon: 'layout-grid', run: () => arrangeWorkspace('grid') },
            { label: 'All in one pane as tabs', icon: 'layout-tabs', run: () => arrangeWorkspace('tabs') },
          ] },
          { label: 'Session and its threads', iconRow: true, entries: [
            { label: 'Parent left, threads stacked right', icon: 'layout-family-right', disabled: !session || !familyThreads.length, run: () => arrangeWorkspace('family-right') },
            { label: 'Parent above, threads side by side below', icon: 'layout-family-below', disabled: !session || !familyThreads.length, run: () => arrangeWorkspace('family-below') },
          ] },
        ];
  const dispatcherSession = findDispatcher(data.sessions, data.localLaunchTarget?.id);
  const jumpButton = <IconButton icon="jump" label="Jump to session" title="Jump to session (Cmd/Ctrl+K)" aria-keyshortcuts="Meta+K Control+K" onClick={() => setJumpOpen(true)} />;
  const workButton = <IconButton icon="open-work" label="Work overview" title="Work overview (Cmd/Ctrl+Shift+O or Alt+W)" aria-keyshortcuts="Meta+Shift+O Control+Shift+O Alt+W" aria-description={needsYouCount ? `${needsYouCount} need you` : undefined} count={needsYouCount || undefined} onClick={() => openWorkBoard(false)} />;
  const searchButton = <IconButton icon="search" label="Search sessions" title="Search sessions (Cmd/Ctrl+Shift+K)" aria-keyshortcuts="Meta+Shift+K Control+Shift+K" aria-haspopup="dialog" aria-expanded={searchOpen} onClick={openSearch} />;
  const dispatcherButton = <IconButton icon="dispatcher" label="Ask the Dispatcher" title="Ask the Dispatcher (Cmd/Ctrl+/ or Alt+D)" aria-keyshortcuts="Meta+/ Control+/ Alt+D" onClick={() => setDispatchOpen(true)} />;
  // Narrow screens keep only sidebar, jump, title and details in the bar; files and copy move into the details sheet.
  const sidebarToggle = <button ref={sidebarToggleRef} className="command-icon-button sessions-toggle" data-variant="ghost" data-size="md" type="button" aria-expanded={sidebarOpen} aria-controls="session-sidebar" aria-label={mobileSidebar ? 'Back to workspace' : sidebarOpen ? 'Hide sessions' : 'Show sessions'} aria-description={attentionSummary || undefined} title={mobileSidebar ? 'Back to workspace' : attentionSummary || undefined} onClick={() => toggleSidebar(!sidebarOpen)}>{mobileSidebar ? <ActionIcon name="back" /> : <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" />{sidebarOpen ? <path d="m15 10-2 2 2 2" /> : <path d="m13 10 2 2-2 2" />}</svg>}{!mobileSidebar && attentionDots.length > 0 && <span className="sidebar-attention" aria-hidden="true">{attentionDots.map(item => <span key={item.key} className={`attention-dot ${item.className}`} />)}</span>}</button>;
  // The sidebar footer; with the sidebar collapsed it moves onto the rail as a column of icons.
  const launchSession = <LaunchSession requestApi={api} targets={data.launchTargets} labels={data.labels} spaces={data.workspaces} defaultWorkspace={workspaceFilter || undefined} templatesSupported={!!data.sessionTemplates} localTarget={data.localLaunchTarget} localEnabled={data.localLaunchSessions !== false} enabled={!!data.launchSessions} opened={openedLaunch} onRequest={id => setPendingLaunch(id ? { id, selected, machine, epoch: selectionEpoch, fresh: true } : undefined)} />;
  const workspaceFooter = (
      <footer className="account-footer command-bar" aria-label="Workspace controls">
        <SidebarControl label="Profile" icon="profile" groups={[{ label: 'Account', entries: [
          { label: 'Log out', run: async () => { try { try { await disablePush(); } catch { /* logout revokes server subscriptions */ } await api('logout', {}); writeTabWorkspace(undefined); setRestoredWorkspace(undefined); setExtraPanes([]); setBoardExpanded(false); setBoardOpen(false); sessionOrder.clear(); jumpHistory.clear(); authEpoch.current++; persistenceReady.current = false; setSavedFollowups([]); setLoggedIn(false); setView(undefined); setWorkspaceFilter(''); outboxRef.current = []; updateOutbox([]); setData({ sessions: [], machines: [], commands: [] }); navigate('/', { replace: true }); } catch { setNotice('Logout failed'); } } },
        ] }]} />
        <ReloadManager sessions={data.sessions} jobs={data.reloads ?? []} loadOlder={loadOlderReloads} machine={machine} machineName={machineLabel(machine)}
          available={!stale && !sending} queue={queueReloads} cancel={cancelReloads} inactive={{ onOpenChange: setCleanupOpen,
            panel: <section className="idle-cleanup">
              <div className="idle-cleanup-controls"><label>Idle for at least <CommandInput aria-label="Hours inactive" type="number" min="0.01" step="any" value={idleHours} onChange={e=>setIdleHours(e.target.value)} /> hours</label> <CommandButton variant="danger" disabled={batchActive||stale||!inactiveCandidates.length} onClick={()=>void endInactiveBatch()}>End all {inactiveCandidates.length} eligible sessions</CommandButton></div>
              {inactiveCandidates.length ? inactiveCandidates.map(s=><div className="idle-cleanup-row" key={s.id}><span title={sessionName(s)}>{sessionName(s)}</span><CommandButton variant="danger" disabled={stale||endRequests.current.has(s.id)} onClick={()=>void lifecycle('end',s)}>{endRequests.current.has(s.id)?'Ending…':'End'}</CommandButton></div>) : <small>No idle sessions eligible to end.</small>}
            </section>,
          }} />
        <SidebarControl label="Layout" icon="split-pane" groups={layoutGroups} />
        {mail.trigger}
        <LinksMenu />
        <SettingsButton warning={!!(storageProblem || draftError || followups?.usage().nearLimit)} sections={[
          { id: 'general', label: 'General', icon: 'appearance', content: () => <section className="dialog-stack general-settings"><h3>General</h3><Appearance />
            <div className="settings-group" role="group" aria-label="Sidebar and data"><label className="data-saver-setting"><CommandCheck checked={recentGroups} onChange={event => changeRecentGroups(event.target.checked)} /> Group sessions by recent activity</label><DialogCopy>Splits the Recent list into last hour, today, yesterday and wider periods. Labels view is unchanged.</DialogCopy><label className="data-saver-setting"><CommandCheck checked={dataSaver} onChange={event => { const value = event.target.checked; setDataSaver(value); try { writeDataSaver(window.localStorage, value); } catch { /* Storage may be unavailable. */ } }} /> Reduce data usage</label><DialogCopy>Stops background conversation downloads and checks linked sessions less often. The open conversation still updates.</DialogCopy></div></section> },
          { id: 'notifications', label: 'Notifications', icon: 'notifications', content: () => <PushSettings agentMail={inventory.mailVersion !== undefined} /> },
          { id: 'shortcuts', label: 'Shortcuts', icon: 'shortcuts', content: () => <section className="dialog-stack shortcut-help"><h3>Keyboard shortcuts</h3><dl><dt>Alt+↑ / Alt+↓</dt><dd>Previous / next visible session</dd><dt>Cmd/Ctrl+K</dt><dd>Open Jump by title, ID, directory or machine</dd><dt>Cmd/Ctrl+Shift+K</dt><dd>Focus shared-history Search</dd><dt>Cmd/Ctrl+Shift+Enter</dt><dd>Jump back to the message input</dd><dt>Cmd/Ctrl+M</dt><dd>Open the model picker</dd><dt>Cmd/Ctrl+Shift+M</dt><dd>Open the thinking level menu</dd><dt>Cmd/Ctrl+[ / ]</dt><dd>Show all or pinned models while the picker is open</dd><dt>Cmd/Ctrl+Shift+U</dt><dd>Attach a file</dd><dt>Enter in search</dt><dd>Open the first match</dd><dt>↑ / ↓ in search results</dt><dd>Move focus; Enter opens a session</dd><dt>Escape in search</dt><dd>Clear search and return to the composer</dd><dt>Left / Right in a preview</dt><dd>Previous / next file of the group</dd><dt>2 to 9, G in a preview</dt><dd>Show that many files side by side, or all of them</dd><dt>E, G, Left / Right in a layout</dt><dd>One frame alone, all frames again, move between frames</dd>{threadShortcuts.map(row => <React.Fragment key={row.keys}><dt>{row.keys}</dt><dd>{row.description}</dd></React.Fragment>)}</dl></section> },
          ...(data.workspaces ? [{ id: 'workspaces', label: 'Workspaces', icon: 'workspace-settings' as const, content: () => <>{!!data.workspaceApprovalCount && <CommandButton size="sm" aria-haspopup="dialog" onClick={() => window.dispatchEvent(new window.Event(OPEN_APPROVALS))}>Review approval requests ({data.workspaceApprovalCount})</CommandButton>}<WorkspaceSettings spaces={data.workspaces!} rules={data.workspaceRules} create={createWorkspace} setAccess={async (source, target, access) => { await changeWorkspace({ action: 'set_access', source, target, access }); }} /></> }] : []),
          { id: 'projects', label: 'Projects', icon: 'projects', content: () => <ProjectsPanel state={projectState} mutate={changeProjects} bretto={brettoRequest} onNotice={setNotice} /> },
          ...(data.sessionTemplates ? [{ id: 'templates', label: 'Templates', icon: 'templates' as const, content: () => <TemplatesPanel request={mutation => api('session-templates', mutation)} machineLabel={machineLabel} labels={data.labels ?? []} /> }] : []),
          { id: 'agent-profiles', label: 'Agent profiles', icon: 'profile', content: () => <AgentProfiles key={session?.id} session={session?.id} title={session && sessionName(session)} api={api} /> },
          { id: 'workflows', label: 'Workflows', icon: 'workflow', content: () => <WorkflowLibrary names={{ labels: data.labels ?? [], projects: projectState.projects, workspaces: data.workspaces ?? [], sessions: data.sessions }} current={session && { id: session.id, machine: session.machine, localId: session.localId }} /> },
          { id: 'channels', label: 'Channels', icon: 'notifications', content: () => <ChannelsPanel workspaces={data.workspaces ?? []} sessions={[...new Map(data.sessions.map(row => [`${row.machine}/${row.localId}`, { machine: row.machine, localId: row.localId, name: sessionName(row) }])).values()].sort((a, b) => a.name.localeCompare(b.name))} /> },
          { id: 'links', label: 'Links', icon: 'open', content: () => <LinksPanel /> },
          { id: 'providers', label: 'Providers', icon: 'providers', content: () => <ProviderLoginPanel targets={data.launchTargets} /> },
          { id: 'machines', label: 'Machines', icon: 'machine', content: () => <><VoiceSettings api={api} /><PeerSettings machines={data.machines} update={async (machine, enabled) => { await api('peer-machines', { machine, enabled }); setData(previous => ({ ...previous, machines: previous.machines.map(value => value.id === machine ? { ...value, peers: Number(enabled) } : value) })); }} /></> },
          { id: 'recovery', label: 'Recovery', icon: 'recovery', warning: !!(storageProblem || draftError || followups?.usage().nearLimit), content: () => <section className="dialog-stack recovery-settings"><h3>Recovery</h3>
              <FooterSection className="followup-storage"><summary>Saved messages{savedFollowups.length ? ` · ${savedFollowups.length}` : ''}</summary><p>Messages stay on this device until the session confirms receipt. Logging out does not erase them. Export important text through Saved inputs before clearing copies.</p>{storageProblem && <p role="status">Browser storage needs attention. Messages will not be sent without saving first.</p>}<CommandButton variant="danger" onClick={clearFollowups}>Clear saved messages</CommandButton></FooterSection>
              {session && <FollowupBackups rows={savedFollowups.filter(row => sameConversation(row, session))} restore={restoreFollowup} forget={forgetFollowup} />}
              {savedInputs}
            </section> },
        ]} />
      </footer>
  );
  const renameMain = session && !stale ? renameEntry(session).run : undefined;
  const mainHeader = session ? <SessionPaneHeader key={conversationKey(session)} session={session} title={sessionName(session)} kind="session" activity={activityFor(session)} badges={badgesFor(session)} label={labelProps(session)}
      rename={renameMain}
      groups={sessionMenu(session, true)} quick={wideActions && !compactPaneHeader} files={sharedFiles}
      details={
        <SessionPanel key={session.id} scratchpad={session.scratchpad ? <Scratchpad session={session.id} /> : undefined} records={<ConversationCards session={session.id} load={requestConversationRecords} />} info={<>{jumpConversations(data.sessions.filter(row => row.machine === session.machine && (row.localId === session.handoffFrom || row.handoffFrom === session.localId))).map(row => <p key={row.id}><SessionLink machine={machine} session={row.id} blocked={sending} onNavigate={() => { selectInlineSession(row); return false; }}>{row.localId === session.handoffFrom ? 'Handoff from' : 'Handoff to'} {harnessLabel(nativeIdentity(row.localId)?.harness)}: {sessionName(row)}</SessionLink>{row.localId === session.handoffFrom && supportsHarnessHandoff(nativeIdentity(row.localId)?.harness ?? 'pi', native?.harness ?? 'pi') && <button type="button" disabled={handoffBlocked || !!handoff || !available} onClick={event => {
          const toggle = event.currentTarget.closest('.nav-session-details')?.querySelector<HTMLButtonElement>('.nav-details-toggle') ?? null; if (toggle?.getAttribute('aria-expanded') === 'true') toggle.click();
          reviewHandoff(nativeIdentity(session.localId)?.harness ?? 'pi', toggle, row, session.id);
        }}>Use source archive</button>}</p>)}<SessionFacts session={session} machineName={machineLabel(session.machine)} /></>}
          manage={<>{organizeSession(session, available)}
          {session.agySkip && <section className="sheet-section" role="group" aria-labelledby="session-agy-policy-heading">
            <h3 id="session-agy-policy-heading">Skip tool approvals (native agy)</h3>
            <p className="sheet-note">New Starchoir Antigravity conversations start with this on. It does not answer human questions or credential prompts.</p>
            <p className="sheet-note">Running: {session.agySkip.running === undefined || stale ? 'unconfirmed' : session.agySkip.running ? 'on' : 'off'} · Next exact start: {session.agySkip.requested ? 'on' : 'off'}</p>
            <CommandButton size="sm" disabled={stale || closing || sending || !available && !session.agySkip.requested} onClick={() => void stageAgySkip(session, !session.agySkip!.requested)}>{session.agySkip.requested ? 'Disable' : 'Enable'} Skip tool approvals</CommandButton>
          </section>}
          <WakeupList wakeups={(data.wakeups ?? []).filter(row => row.machine === session.machine && row.localId === session.localId)} available={available} cancel={cancelWakeups} />
          </>}
          activity={(data.commands.some(command => command.session === session.id) || session.content?.mode === 'live' && session.activity.length > 0) && <SessionActivity session={session} commands={data.commands} available={available} clockOffset={clockOffset} />}
          migration={native && !session.migration ? null : <MigrateSession key={`migration/${session.id}`} session={session.id} machine={session.machine} enabled={!!session.migration} suggestedPaths={session.summary.migrationPaths} ready={canManage && !session.question && !outbox.some(row => sameConversation(row, session)) && !settings.some(row => sameConversation(row, session))} targets={data.launchTargets ?? []} call={api} onRequest={id => setPendingLaunch({ id, selected, machine, epoch: selectionEpoch })} />} notes={<>
            {(managementDisabledReason || !session.lifecycle?.end || !session.lifecycle?.newSession) && <div className="sheet-notes">
              {managementDisabledReason && <p>{managementDisabledReason}</p>}
              {(!session.lifecycle?.end || !session.lifecycle?.newSession) && <p id="session-action-help">{native ? `To resume the same conversation, check that ${harnessName} has exited on its host, then use Resume if a launcher is available. New session starts a different conversation.` : 'Missing session actions require a connected, supported Pi extension. Reload it while idle to enable them.'}</p>}
            </div>}
        </>} maintenance={maintenanceFor(session, true)} />} /> : data.sessions.length > 0 ? workHeader : <PaneHeading name="Sessions" />;
  const paneMatches = panePick ? [...new Map(data.sessions.slice().reverse().map(row => [conversationKey(row), row])).values()].reverse().filter(row => `${sessionName(row)} ${machineLabel(row.machine)} ${row.summary.cwd}`.toLowerCase().includes(paneQuery.trim().toLowerCase())) : [];
  const jumpCandidates = mentionCandidates;
  return <OpenSessionLink.Provider value={openLinkStable}><SessionMessageJump.Provider value={messageJump}><SessionMentionSource.Provider value={mentionSource}><SessionHarness.Provider value={native?.harness}><MailCardsContext.Provider value={mailCardsFor}><FileChangesContext.Provider value={data.fileChanges ?? NO_FILE_CHANGES}><PreviewSessionContext.Provider value={previewSessions}><PreviewComments target={previewCommentTarget}><FilePreviewHost tiled initialPreviews={restoredWorkspace?.previews} restorePreview={(preview, close) => {
    const address = sessionIdentity(preview.session);
    const row = address ? sessionForAddress(address, data.sessions) : data.sessions.find(item => item.id === preview.session);
    return <RestoredPreview preview={preview} close={close} context={row && { session: row.id, available: row.controllable && !stale && (row.filePreviews ?? !!row.files), folderApproval: !!row.folderApproval, sessionGrant: nativeIdentity(row.localId)?.harness === 'agy', largeFileReads: !!row.largeFileReads, reference: path => timelineActions.current.referenceFile(row.id, path) }} />;
  }}><div className={`app-shell workspace-shell ${sidebarOpen ? '' : 'sidebar-closed'}`}>
    <a className="skip-link" href={mobileSidebar ? '#session-sidebar' : '#workspace'}>{mobileSidebar ? 'Skip to sessions' : 'Skip to session'}</a>
    {handoff && <HandoffReview returnFocus={handoffTrigger} intent={handoff} sessions={data.sessions} commands={data.commands} disabled={handoffBlocked} modelLists={data.modelLists} pinnedModels={data.pinnedModels} onPinnedChange={changePinnedModels}
      available={!!handoffSource && (!!handoff.destination || !!handoffLauncher && (handoff.kind === 'pi' || !!handoffLauncher.harnesses?.includes(handoff.kind)))}
      request={api} open={openHandoff} close={message => { setHandoff(undefined); if (message) setNotice(message); }} />}
    {renaming && <RenameSession title={sessionName(renaming)} save={title => renameSession(renaming, title)} close={() => setRenaming(undefined)} />}
    {panePick && <CommandDialog title={`Open session: ${sessionDestinations.find(item => item.where === panePick.where)!.label}`} size="md" onClose={() => setPanePick(undefined)}>
      <div className="workspace-session-picker"><CommandInput aria-label="Find a session to open" placeholder="Search by session, host, or directory" data-initial-focus value={paneQuery} onChange={event => setPaneQuery(event.target.value)} />
        <div className="workspace-session-picker-list">{paneMatches.slice(0, 60).map(row => <CommandButton variant="ghost" key={row.id} aria-label={sessionName(row)} onClick={() => openInPane(row, panePick.beside, panePick.where)}>{sessionName(row)}<small>{machineLabel(row.machine)} · {row.summary.cwd}</small></CommandButton>)}</div>
        {!paneMatches.length ? <DialogCopy>No matching sessions.</DialogCopy> : paneMatches.length > 60 && <DialogCopy>Showing 60 of {paneMatches.length} matches. Type to narrow the list.</DialogCopy>}
      </div>
    </CommandDialog>}
    {voicePair && <VoiceApproval request={voicePair} api={api} close={() => setVoicePair(undefined)} />}
    {searchOpen && <CommandDialog title="Search or ask" size="lg" className="search-dialog" onClose={() => { setSearchOpen(false); setSearchQuery(''); }}>
      <div className="search-field"><label className="sr-only" htmlFor="session-search">Search sessions</label><input id="session-search" data-initial-focus type="search" autoComplete="off" maxLength={160} value={searchQuery} placeholder="Search sessions, or ask the Dispatcher…" aria-keyshortcuts="Meta+Shift+K Control+Shift+K" onKeyDown={event => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && searchQuery.trim()) { event.preventDefault(); void askFromSearch(); return; }
        if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === 'Enter' && !sending && !searching && navigableSessions[0]) { event.preventDefault(); setSearchOpen(false); selectInlineSession(navigableSessions[0]); setSearchQuery(''); }
        else if (['ArrowDown', 'ArrowUp'].includes(event.key) && !searching && visibleSessions.length) { event.preventDefault(); const rows = document.querySelectorAll<HTMLAnchorElement>('.search-results .session-row'); rows[event.key === 'ArrowDown' ? 0 : rows.length - 1]?.focus({ preventScroll: true }); }
      }} onChange={event => setSearchQuery(event.target.value)} />{searchQuery && <button type="button" aria-label="Clear search" title="Clear search" onClick={() => { setSearchQuery(''); document.getElementById('session-search')?.focus(); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>}</div>
      {searchQuery.trim() && <div className="search-ask"><CommandButton variant="ghost" size="sm" disabled={!!pendingDispatch} title="Send this to the Dispatcher session (Cmd/Ctrl+Enter)" aria-keyshortcuts="Meta+Enter Control+Enter" onClick={() => void askFromSearch()}><ActionIcon name="dispatcher" />Ask the Dispatcher</CommandButton></div>}
      {query && <p className="search-status" role="status">{searchError ? 'Search unavailable. Retrying…' : searching ? 'Searching shared history…' : searchStatus(searchResults, visibleSessions.length + externalMatches.length)}</p>}
      {query && <div className="search-results">{visibleSessions.map(row => renderSidebarSession(row, true, false, undefined, undefined, true))}<ExternalSearchResults matches={externalMatches} /></div>}
    </CommandDialog>}
    {data.workspaces && <WorkspaceApprovals spaces={data.workspaces} count={data.workspaceApprovalCount ?? 0} call={api} />}
    {moveUnder && <MoveUnderDialog session={moveUnder} sessions={data.sessions.filter(row => !isDispatcher(row))} stale={stale} usage={(row, now) => jumpHistory.score(row, now)} activityFor={activityFor} machineLabel={machineLabel} disabled={sending} close={() => setMoveUnder(undefined)} choose={parent => { const child = moveUnder.id; setMoveUnder(undefined); moveThreadTo(child, parent); }} />}
    {threadForm && threadParent && <ThreadCreateDialog key={threadForm.key} parent={{ session: threadParent.id, harness: threadParentHarness ?? 'pi', model: threadParent.summary.model, branchSessions: !!threadParent.branchSessions && threadParent.controllable && !stale }} request={threadForm} harnesses={threadHarnesses} models={threadModels} catalogSessions={threadCatalogs} thinkingLevels={threadThinking} api={api} pinnedModels={data.pinnedModels} onPinnedChange={changePinnedModels} submit={submitThread} onClose={() => setThreadForm(undefined)} />}
    <ThreadAnnouncer threads={familyThreads} kindOf={row => activityFor(row).kind} visible={[session?.id, threadSession?.id].filter((id): id is string => !!id)} />
    {dispatchOpen && <DispatcherAsk ask={async text => { const sent = await askDispatcher(text); if (sent) setDispatchDraft(''); return sent; }} busy={!!pendingDispatch} initialText={dispatchDraft} close={() => setDispatchOpen(false)} files={dispatcherFiles(findDispatcher(data.sessions, data.localLaunchTarget?.id))} />}
    {jumpOpen && <JumpDialog sessions={jumpCandidates} current={focusedSession?.id ?? selected} stale={stale}
      lastOpened={row => jumpHistory.lastOpened(row)}
      dispatcher={compactBar ? { ask: askDispatcher, busy: !!pendingDispatch, open: () => { setJumpOpen(false); setDispatchOpen(true); } } : undefined}
      usage={(row, now) => jumpHistory.score(row, now)} activityFor={activityFor} machineLabel={machineLabel} disabled={sending} links={jumpLinkEntries.links} openLink={id => { setJumpOpen(false); jumpLinkEntries.open(id); }} close={() => setJumpOpen(false)} choose={id => { const target = data.sessions.find(session => session.id === id); if (!target || sending) return; jumpSelection.current = selectInlineSession(target); setSearchQuery(''); setJumpOpen(false); }} />}
    <aside id="session-sidebar" aria-label="Session sidebar" className={`sidebar ${sidebarOpen ? 'is-open' : ''}`} tabIndex={-1} inert={!sidebarOpen || undefined} {...sidebarSwipe}
      onKeyDown={event => { if (mobileSidebar && event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); setSidebarOpen(false); } }}>
      <header className="workspace-sidebar-header"><div className="nav-brand command-bar">{sidebarOpen && sidebarToggle}<span className="brand" aria-label={coordinatorName}><img src="/icon.svg" alt="" width={24} height={24} /><span className="brand-label">{coordinatorName}</span></span></div></header>
      <div className="sidebar-top"><div className="sidebar-global-tools command-bar">{workButton}{jumpButton}{searchButton}{dispatcherButton}</div><div className="sidebar-panel sidebar-dispatcher"><form className="dispatcher-bar" onSubmit={async event => { event.preventDefault(); const text = dispatchDraft.trim(); if (!text || pendingDispatch) return; if (await askDispatcher(text)) setDispatchDraft(''); }}>
        {dispatcherSession ? <StatusDot status={activityFor(dispatcherSession).kind} title={activityFor(dispatcherSession).hint} /> : <ActionIcon name="dispatcher" />}<div className="dispatcher-entry" data-draft={dispatchDraft}><textarea rows={1} enterKeyHint="send" aria-label="Ask the Dispatcher" placeholder={pendingDispatch ? 'Starting the Dispatcher…' : 'Ask the Dispatcher…'} value={dispatchDraft} disabled={!!pendingDispatch} onChange={event => setDispatchDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} /></div><IconButton icon="open" size="sm" label="Open the Dispatcher session" title={dispatcherSession ? 'Open the Dispatcher session' : 'The Dispatcher starts with your first question'} disabled={!dispatcherSession || sending} onClick={() => dispatcherSession && previewSessions.open(dispatcherSession.id)} />
      </form></div>{windowFocus && <div className="window-focus" role="status"><span>Focused on <strong>{windowFocusName}</strong></span><button type="button" onClick={() => setWindowFocus(undefined)}>Show everything</button></div>}<div className="list-heading command-bar"><div className="list-heading-title"><h2>{query ? 'Results' : 'Sessions'}</h2>{query && <span>{visibleSessions.length + externalMatches.length + linkedCount}{searchResults?.hasMore ? '+' : ''}</span>}</div><Segmented label="Sidebar view" value={sidebarView} onChange={changeSidebarView} options={SIDEBAR_VIEWS} /><div className="list-heading-actions command-bar">{launchSession}</div></div>
        <div className="sidebar-filters command-bar"><div className="quick-filters command-bar" role="group" aria-label="Quick filters">{QUICK_FILTERS.map((quick, index) => { const on = sessionFilters[quick.dimension] === quick.value; return <CommandButton key={quick.value} variant="ghost" size="sm" aria-pressed={on} data-empty={!quickCounts[index] || undefined} disabled={sending} title={on ? 'Show all again' : `Show only ${quick.label.toLowerCase()} sessions`} onClick={() => changeSessionFilters({ ...sessionFilters, [quick.dimension]: on ? '' : quick.value })}>{quick.label}<Count>{quickCounts[index]}</Count></CommandButton>; })}</div><MachineFilter machines={[...data.machines, ...linkedMachines.filter(link => !data.machines.some(local => local.id === link.id))]} value={machine} disabled={sending} change={value => { navigate(sessionPath(value)); setNotice(''); }} filters={sessionFilters} changeFilters={changeSessionFilters} labelsView={sidebarView === 'labels'} workspaces={data.workspaces} workspace={workspaceFilter} changeWorkspace={setWorkspaceFilter} /></div>
      </div>
      {!!uploadAttentionSessions.length && <section className="upload-attention-sessions" aria-label="Uploads need attention"><h2>Uploads need attention <span>{uploadAttentionSessions.length}</span></h2><div className="waiting-sessions-list">{uploadAttentionSessions.map(row => renderSidebarSession(row, true))}</div></section>}
      {!!waitingSessions.length && <section className="waiting-sessions" aria-label="Waiting for input"><h2>Waiting for input <span>{waitingSessions.length}</span></h2><div className="waiting-sessions-list">{waitingSessions.map(row => renderSidebarSession(row, true))}</div></section>}
      <div className="session-list-frame">
      {listScrolled && <button type="button" className="list-top-button" onClick={() => { const list = document.querySelector<HTMLElement>('.session-list'); list?.scrollTo({ top: 0, behavior: 'smooth' }); }}><ActionIcon name="chevron-up" /><span>{pinnedSessions.length ? 'Pinned' : 'Top'}</span></button>}
      <StableSessionList searchKey={query} revision={sidebarRevision} onScroll={event => { const down = event.currentTarget.scrollTop > 240; if (down !== listScrolled) setListScrolled(down); }} className="session-list" aria-label="Sessions" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        const rows = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>('.session-row')];
        const index = rows.indexOf(event.target as HTMLAnchorElement); if (index < 0 || !rows.length) return;
        event.preventDefault();
        rows[event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length].focus({ preventScroll: true });
      }}>{sidebarRows}
      </StableSessionList>
      </div>
      <SidebarUsage visible={sidebarOpen} load={loadSidebarUsage} online={paneSessions.online} busy={paneSessions.busy} openPane={openUsagePane} />
      {(sidebarOpen || compactBar) && workspaceFooter}
    </aside>
    {!sidebarOpen && !compactBar && <div className="sidebar-rail"><div className="sidebar-rail-top">{launchSession}</div><button type="button" className="sidebar-rail-expand" aria-expanded="false" aria-controls="session-sidebar" aria-label="Show sessions" aria-description={attentionSummary || undefined} title={attentionSummary ? `Show sessions · ${attentionSummary}` : 'Show sessions'} onClick={() => toggleSidebar(true)}><ActionIcon name="chevron-right" />{attentionDots.length > 0 && <span className="sidebar-rail-dots" aria-hidden="true">{attentionDots.map(dot => <i key={dot.key} className={`attention-dot ${dot.className}`} />)}</span>}</button>
      <div className="sidebar-rail-tools">{workButton}{jumpButton}{searchButton}{dispatcherButton}</div>{workspaceFooter}</div>}
    {mail.dialog}
    <TiledFileWorkspace onEmpty={session ? () => navigate('/') : undefined} remember={!!lastUpdate} restore={restoredWorkspace} concealed={mobileSidebar} threadRevision={threadSession && projection.logicalFor(threadSession.id)} focusRequest={focusRequest} closeRequest={closeRequest} arrangement={arrangement} onVisible={(views, side, focused) => { focusedPane.current = focused; setFocusedView(focused); setVisibleWorkspaceViews(previous => previous.length === views.length && previous.every((id, i) => id === views[i]) ? previous : views); setWorkspaceMainSide(side); }} onAdd={(beside, where) => { setPaneQuery(''); setPanePick({ beside, where }); }}
      onDropSession={(id, beside, where) => { const row = !sending && data.sessions.find(row => row.id === id); if (row) openInPane(row, beside, where); }}
      navigation={!sidebarOpen && compactBar && <div className="workspace-sidebar-trigger command-bar">{jumpButton}</div>} globalTools={<PreviewTray />}
      notices={() => <InPageAlerts target={document.body} rows={alertRows} shown={alertShown} open={openAlert} extra={data.threadResumeOffers?.length || data.familyEnds?.length ? <>{!!data.threadResumeOffers?.length && <ThreadResumeOffers offers={data.threadResumeOffers} serverOffset={clockOffset} call={api} />}{!!data.familyEnds?.length && <FamilyEnds ends={data.familyEnds} call={api} />}</> : null} standing={[
        ...(notice ? [{ key: 'feedback', title: notice, dismiss: () => setNotice('') }] : []),
        ...(updateReady ? [{ key: 'update', title: 'Starchoir was updated', body: 'Reload to use the new version.', action: { label: 'Reload', run: () => window.location.reload() } }] : []),
        // The count is in the key, so a new request shows the notice again after a dismissal.
        ...(data.workspaceApprovalCount ? [{ key: `approvals:${data.workspaceApprovalCount}`, title: data.workspaceApprovalCount === 1 ? 'A session is waiting for your approval' : `${data.workspaceApprovalCount} requests are waiting for your approval`, action: { label: 'Review', run: () => window.dispatchEvent(new window.Event(OPEN_APPROVALS)) } }] : []),
      ]} />}
      views={[{ id: 'main', ...(session ? { popOut: () => popOut(sessionPath(machine === session.machine ? machine : '', session.id)), popIn: poppedOut ? () => popIn({ kind: 'session', session: session.id }) : undefined } : {}), rename: renameMain, title: session ? sessionName(session) : data.sessions.length ? 'Work' : 'Sessions', kind: session ? 'session' : data.sessions.length ? 'board' : 'session', activity: session && activityFor(session), header: mainHeader, organization: session ? paneOrganization(session) : workOrganization, body: <main id="workspace" className={`workspace lane${session ? ' has-session' : ''}${composerExpanded ? ' composer-expanded' : ''}`} aria-label={session ? `Main session: ${sessionName(session)}` : data.sessions.length ? 'Work overview' : undefined} tabIndex={-1} {...sessionSwipe}>
      {session && <section className="conversation-dock" aria-label="Conversation context">
        <h1 className="sr-only" ref={sessionHeading} tabIndex={-1}>{sessionName(session)}</h1><div className="connection sr-only"><span className={`status-dot ${available ? 'online' : ''}`} aria-hidden="true" />{available ? `Connected to the ${harnessName} process` : native ? 'Offline. Your draft stays on this device until the bridge reconnects.' : 'Offline — sent messages wait on this device'}</div>
        <div className="conversation-controls">
          {showRuntimeControls && <ProviderUsageReadout rows={liveView?.rows} harness={native?.harness} key={`usage/${session.id}`} session={session.id} summary={session.summary} available={available && !stale} supported={!!session.providerUsage} load={(signal, refresh) => api('provider-usage', { session: session.id, refresh }, signal)} />}
          <div className="conversation-filters" ref={setConversationControls} />
          {showRuntimeControls && <><HarnessPicker source={session} target={launchTarget(session.machine)} sessions={data.sessions} modelLists={data.modelLists} api={api} pinnedModels={data.pinnedModels} onPinnedChange={changePinnedModels} disabled={handoffBlocked || !!handoff || inSwitch && switching.phase !== 'complete' || !!pendingSwitchInput} seamless={!!data.harnessSwitches && !!session.advancedControls && !!session.lifecycle?.end} choose={(kind, opener, hold, model) => void chooseHarness(kind, opener, session, hold, model)} />
          <SessionTools key={session.id} session={session} online={!stale && session.status === 'online'} now={now} goalReady={!!slashReady && canManage && !stale} run={runSlash} openWork={{ canSend, queue: queueText, reply: () => messageInput.current?.focus({ preventScroll: true }), done: () => focusDone(session) }} />
          <SessionActionsHere /></>}
        </div></section>}
      <div className="media-mini-slot" aria-hidden="true" />
      {session ? <>
        <WorkspaceNotices />
        <div className="session-scroll" ref={workspaceRef}><div className="session-body"><section className="activity-section" aria-labelledby="activity-heading"><h2 id="activity-heading" className="sr-only">Conversation</h2>
          {session.content?.mode === 'live'
            ? <>{timeline ?? <p className="activity-empty">Loading session content…</p>}</>
            : session.activity.length ? <ActivityTimeline key={session.runtime} rows={session.activity} confirmed={available} clockOffset={clockOffset} /> : null}
        </section>
        {session.summary.needsAttention && <aside className="native-dialog" role="status"><strong>Needs attention</strong><p>The agent flagged this session. The flag clears when you reply or dismiss it.</p><button type="button" disabled={!canManage || sending} onClick={() => void send({ kind: 'clear_attention' })}>Dismiss</button></aside>}
        {session.summary.terminalUi && !session.question?.native && <TerminalUiNotice prompt={session.summary.terminalUi} available={available} />}
        <FileContext.Provider value={{ session: session.id, available: available && previewSupported, unavailableReason: previewUnavailable, folderApproval: !!session.folderApproval, largeFileReads: !!session.largeFileReads }}>
        {session.question && <><button className="question-jump" type="button" onClick={() => questionRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })}>{native && session.question.native && !waitingForForm ? 'Review pending approval ↓' : 'Answer pending question ↓'}</button>{session.question.secret ? <SecretDialog key={`${session.id}/${session.question.id}`} session={session.id} request={session.question} available={available} questionRef={questionRef} cancel={response => api('question-answer', { session: session.id, response })} /> : waitingForForm ? <AgyQuestion key={`${session.id}/${session.question.id}`} session={session.id} request={session.question} available={available} questionRef={questionRef} answer={response => api('question-answer', { session: session.id, response })} /> : session.question.native ? <NativeDialog session={session.id} key={`${session.id}/${session.question.id}`} request={session.question} available={available} questionRef={questionRef} answer={response => api('question-answer', { session: session.id, response })} /> : <Questionnaire key={`${session.machine}/${session.localId}/${session.question.id}/${recoveryRevision}`} request={session.question} session={session.id} available={available} questionRef={questionRef} draftScope={session} drafts={drafts} />}</>}
        </FileContext.Provider>
        {foreignFiles && <p role="status">This draft has references from the previous runtime. Remove them before sending here.</p>}
        {pendingSwitchInput && switching && <div className="switch-receipt" role="status"><span className="queue-meta"><ActionIcon name="warning" /><span>Prompt · Receipt not confirmed</span></span><p className="queue-text">{pendingSwitchInput.text}</p>
          <span className="switch-receipt-actions"><button type="button" disabled={sending} onClick={() => void queueSwitchInput(switching)}>Retry</button><button type="button" disabled={sending} onClick={async () => {
            try {
              const r = await api('switch-inputs', { id: switching.id }); const receipt = r.inputs.find((i: { id: string }) => i.id === pendingSwitchInput.id);
              if (!receipt) { setNotice('No receipt recorded yet. Nothing was sent; the text stays here.'); return; }
              if (textRef.current === pendingSwitchInput.text) updateComposer('', []);
              window.sessionStorage.removeItem(`starchoir-switch-input:${switching.id}`); setPendingSwitchInput(undefined); setNotice(`Switch input: ${receipt.status}.`);
            } catch { setNotice('Receipt lookup unavailable. Nothing resent.'); }
          }}>Check receipt</button><button type="button" disabled={sending} title="Forget this pending input; the text stays in the composer" onClick={() => { window.sessionStorage.removeItem(`starchoir-switch-input:${switching.id}`); setPendingSwitchInput(undefined); }}>Release</button></span></div>}
        {inventory.harnessSwitches?.filter(s => s.phase === 'stopped' && s.source === selected && s.pending > 0).map(s => <SwitchProgress key={s.id} handoff={s} request={api} />)}
        {longRunningTool && <p className="queue-blocked" role="status">{harnessName} reads your newer messages only after the running {longRunningTool.tool} call finishes ({Math.floor((now - longRunningTool.since) / 60_000) < 1 ? 'under a minute' : `${Math.floor((now - longRunningTool.since) / 60_000)} min`} so far). {session?.backgroundTools && ['Bash', 'PowerShell', 'Agent', 'Task'].includes(longRunningTool.tool) ? 'Move it to the background or cancel it' : 'Cancel that tool call'} to deliver them now.</p>}
        <MessageQueue local={outbox.filter(item => sameConversation(item, session))} submitted={submitted} edit={(id, text) => { setOutbox(previous => previous.map(row => row.id === id && row.state === 'queued' ? { ...row, text } : row), true); }} recall={recallQueued} resend={resendUncertain} remove={dismissQueued} />
        </div></div>
        <div className="composer-area">{switching && inSwitch && <SwitchProgress key={switching.id} handoff={switching} request={api} />}<ThreadStartupWarning model={session.thread?.startupModelError} dismiss={() => void threadMutation({ action: 'dismiss_startup', session: session.id }).catch(() => setNotice('Could not dismiss the warning.'))} />{stale && <p className="warning" role="alert">Waiting for a coordinator update. Messages stay on this device.</p>}<ProviderFailureNotice failure={answeredSince(session.summary.providerIssue, liveView?.rows) ? undefined : session.summary.providerIssue} confirmed={available && !stale} usageBelow={!native} errorText={recordedFailure(session.summary.providerIssue, liveView?.rows)} />{!session.controllable && <ResumeSession key={session.id} cwd={session.summary.cwd} localId={session.localId} sessionFile={session.summary.sessionFile} machine={machineLabel(session.machine)} unavailable={session.resumeUnavailable} onRequest={id => setPendingLaunch({ id, selected, machine, epoch: selectionEpoch })} onResume={session.resumable ? id => api('resume', { id, session: session.id }) : undefined} />}{followups?.usage().nearLimit && <p className="warning" role="status">Recovery storage is nearly full. Export input through Recovery → Saved inputs before explicitly forgetting copies. Nothing is deleted without a confirmed session receipt.</p>}{draftError && <p className="warning" role="alert">{draftError}</p>}<ComposerPath family={composerFamily(session, 'main')} title={sessionName(session)} /><form className={`composer${fileDrop.dragging ? ' file-dragging' : ''}`} {...fileDrop.handlers} onSubmit={e => { e.preventDefault(); if (!buttonOnlyComposer()) submitMessage(); }}>
          <LiveComposer store={liveText.current} render={live => <ComposerInput session={session} harnessName={harnessName} native={!!native} value={{ text: live, attachments, reply }} latest={() => ({ text: textRef.current, attachments: attachmentsRef.current, reply: replyRef.current })} update={updateComposer} notify={setNotice} replyExcerpt={composerReplyExcerpt}
            input={messageInput} uploader={uploader} field={{ id: 'message', placeholder: inSwitch ? `Message ${switchTarget(switching)}…` : 'Message…', disabled: !localNextTurn && available && sending && mode !== 'steer' }} dashboard={!!data.launchSessions} slashReady={!!slashReady} previews={!foreignFiles && available && previewSupported}
            uploads={uploadsAvailable} multipart={!!data.multipartUploads && !!session.uploadResume} onUploadBusy={setUploadBusy} current={() => selectedRef.current === session.id} dragging={fileDrop.dragging}
            uploadUnavailable={uploadUnavailableReason(native?.harness, previewSupported, available, session.content?.mode, previewUnavailable)}
            enableUploads={!native && available && !session.files && session.content?.mode === 'live' && !managementDisabledReason && !session.question ? async () => window.confirm('Reload extensions in this idle Pi session to enable file sharing? The terminal stays running.') ? send({ kind: 'reload' }) : false : undefined}
            lead={(composerGrown || composerExpanded) && <button type="button" className="composer-expand icon-button" aria-label={composerExpanded ? 'Restore message input size' : 'Expand message input'} aria-pressed={composerExpanded} title={composerExpanded ? 'Restore message input size' : 'Expand message input'} onPointerDown={event => event.preventDefault()} onClick={() => setComposerExpanded(value => !value)}><ActionIcon name={composerExpanded ? 'restore' : 'expand'} /></button>} submit={() => submitMessage()} escape={() => abort(true)}
            actions={<><button className="abort-button icon-button" data-running={session.summary.state === 'working' || undefined} type="button" aria-label="Abort" title="Abort" disabled={!available || sending || !!native && session.summary.state === 'idle'} onClick={() => abort(false)}><ActionIcon name="stop" /></button>{redirectAvailable && <button type="button" className="redirect-button icon-button" disabled={!canRedirect} aria-label="Interrupt and redirect" title="Interrupt and redirect: stop this turn and send the message as a correction" onClick={() => submitMessage(true)}><ActionIcon name="redirect" /></button>}<button type="submit" className="send-button icon-button" onClick={() => { if (buttonOnlyComposer()) submitMessage(); }} aria-label="Send" aria-busy={sending} title={sendTitle} disabled={!canSend && parseThreadCommand(text) === undefined}><ActionIcon name="send" /></button></>}>
            {pendingSettings && <PendingSettingsBar session={session} pending={pendingSettings} available={available} clear={() => clearSettings(session)} />}
          </ComposerInput>} />
          {attachmentNotice && <p className="attachment-help" role="status">{attachmentNotice}</p>}
          {showRuntimeControls && <ComposerSettings session={session} stale={stale} closing={closing} busy={sending} navigating={!!pendingNavigation} pending={pendingSettings} queueSetting={(kind, value) => queueSetting(session, kind, value)} send={control => void send(control)} request={api} commands={data.commands}
            claudeTarget={claudeTarget} claudeAvailable={!!claudeTarget && !stale && !!claudeTarget.controllable && !!claudeTarget.advancedControls && !endRequests.current.has(claudeTarget.id) && !(closing && claudeTarget.id === session.id)}
            modelLists={data.modelLists} pinnedModels={data.pinnedModels} onPinnedChange={changePinnedModels} stageAgySkip={session.agySkip ? enabled => void stageAgySkip(session, enabled) : undefined}
            delivery={!inSwitch && native?.harness !== 'agy' && <DeliveryMode native={native?.harness} promptOnly={!!native && !nativeQueue} value={mode} disabled={!nativeQueue && available && sending} onChange={setMode} />} />}
        </form></div>
      </> : data.sessions.length > 0 ? workBoardElement : <div className="empty-workspace"><div className="empty-workspace-body"><h1>Your terminal. A little closer.</h1><p className="empty-intro">Connect a machine or start a session to send a prompt.</p><p className="empty-boundary">Pi connects through its coordinator extension. New session starts Pi or an enabled native harness in tmux on the selected host.</p><EnrollmentGuide /></div></div>}
      {!session && !data.sessions.length && <WorkspaceNotices />}
    </main> }, ...conversationPanes]} />
  </div></FilePreviewHost></PreviewComments></PreviewSessionContext.Provider></FileChangesContext.Provider></MailCardsContext.Provider></SessionHarness.Provider></SessionMentionSource.Provider></SessionMessageJump.Provider></OpenSessionLink.Provider>;
}
