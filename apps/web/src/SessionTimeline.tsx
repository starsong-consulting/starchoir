import { claudeReceipt } from '../../../packages/protocol/src/claude-receipt.ts';
import { ShieldCheck, ShieldX, ShieldMinus } from 'lucide-react';
import { useMessageBody } from './message-body.ts';
import { SessionMessageJump } from './SessionNavigation.tsx';
import { useHarnessName, SessionHarness } from './SessionHarness.ts';
import { acpHarness } from '../../../packages/protocol/src/native-harness.ts';
import React from 'react';
import { PLOT_TOOL } from '../../../packages/protocol/src/plot.ts';
import { createPortal } from 'react-dom';
import { useOlderMessages } from './useOlderMessages.ts';
import { attachTranscriptScroll, type TranscriptScroll } from './transcript-scroll.ts';
import { CommandMenu, type MenuGroup } from './CommandMenu.tsx';
import { ActionIcon } from './ActionIcon.tsx';
import { Chip } from './CommandControls.tsx';
import type { HistoryCache } from './content-cache.ts';
import { CHANNELS, inChannel, senderLabel, threadRows, type Channel } from './message-channels.ts';
import { SenderName } from './SenderName.tsx';
import { InlineMarkdownPreview, SafeMarkdown } from './SafeMarkdown.tsx';
import { failureLabel } from '../../../packages/protocol/src/usage.ts';
import { BranchSwitcher, MessageHistory, useMessageHistory } from './SessionTree.tsx';
import { CopyNotice, MessageCopy, useMessageCopy } from './MessageCopy.tsx';
import { messageSummary, parseSessionNotice, parseTaskNotifications, type TaskNotification } from './task-notification.ts';
import { messageReplyIdentity, parseMessageReply } from './message-reply.ts';
import { IntercomMessage } from './IntercomMessage.tsx';
import { CopyIdentifier } from './CopyIdentifier.tsx';
import { ThreadActionsContext, ThreadCard, ThreadMarkers, threadRelation, threadStartSlots } from './thread-actions.tsx';
import { MailCardsContext, MailCardView, mailSlots } from './mail-cards.tsx';
import { sessionIdentity } from './session-link.ts';
import { ImagePreview } from './ImagePreview.tsx';
import { JsonMessage, jsonMessage, ToolDetails, toolArguments, type ToolRow } from './ToolDetails.tsx';
import { fileArgument, isFileTool } from '../../../packages/protocol/src/tool-preview.ts';
import { loadToolDetail, loadToolGroup } from './tool-content.ts';
import { ToolClock, ToolTiming, toolTimeout } from './ToolTiming.tsx';
import { ToolGlyph } from './ToolGlyph.tsx';
export { SafeMarkdown } from './SafeMarkdown.tsx';
import type { ActivityEntry, ContentEntry, LiveContent, HistoryPage } from '../../../packages/protocol/src/index.ts';

const COLLAPSE_TOOLS_KEY = 'starchoir-collapse-tools-v1';
/** How tool calls show: every call open, folded into one line per run, or not at all. The older setting held 'true' or 'false'. */
type ToolView = 'expanded' | 'collapsed' | 'hidden';
const parseToolView = (value: string | null): ToolView => value === 'hidden' || value === 'expanded' ? value : value === 'false' ? 'expanded' : 'collapsed';
function readToolView() { try { return parseToolView(window.localStorage.getItem(COLLAPSE_TOOLS_KEY)); } catch { return 'collapsed'; } }
const RELATIONSHIPS = [['all', 'All coordination'], ['peer', 'Peers'], ['worker', 'Workers'], ['supervisor', 'Supervisors']] as const;
function stateLabel(state: string, confirmed: boolean) { return state === 'running' ? (confirmed ? 'running' : 'running (last known)') : state === 'streaming' ? (confirmed ? 'writing' : 'writing (last known)') : state === 'incomplete' ? 'unfinished' : state === 'error' ? 'failed' : state === 'success' ? 'done' : 'complete'; }
function counts(states: string[], confirmed: boolean) {
  const running = states.filter(state => state === 'running').length;
  const errors = states.filter(state => state === 'error').length;
  const incomplete = states.filter(state => state === 'incomplete').length;
  return [running ? `${running} running${confirmed ? '' : ' (last known)'}` : '', errors ? `${errors} failed` : '', incomplete ? `${incomplete} unfinished` : ''].filter(Boolean).join(' · ') || 'done';
}
const clockTime = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format;
const Time = React.memo(function Time({ at }: { at: number }) { const date = new Date(at); return <time dateTime={date.toISOString()} title={date.toLocaleString()}>{clockTime(at)}</time>; });
function names(rows: ContentEntry[]) {
  const unique = [...new Set(rows.map(entry => entry.row.kind === 'tool' ? entry.row.name : ''))].filter(Boolean);
  return unique.length > 3 ? `${unique.slice(0, 3).join(', ')} +${unique.length - 3}` : unique.join(', ');
}
function preview(text: string, limit = 100) {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine.length > limit ? `${singleLine.slice(0, limit - 1)}…` : singleLine;
}
/** The coordinator strips tool input from published rows, so those need the detail endpoint. */
function needsDetail(entry: ContentEntry) { return entry.row.kind === 'tool' && !entry.row.input; }
function toolPreview(row: ToolRow) {
  const file = isFileTool(row.name);
  if (row.preview && !file) return preview(row.preview);
  const args = row.input ? toolArguments(row.input) ?? {} : {};
  if (file) {
    const path = fileArgument(args) || row.preview;
    if (path) return <span className="tool-path" dir="rtl" title={path}><bdi dir="ltr">{path}</bdi></span>;
  }
  const string = (key: string) => typeof args[key] === 'string' ? String(args[key]) : '';
  if (row.name === 'intercom') {
    const action = string('action'); const target = string('to') || string('cwd');
    const message = string('message');
    return preview([action, target ? `→ ${target}` : '', message ? `· ${message}` : ''].filter(Boolean).join(' '));
  }
  const input = ['path', 'command', 'pattern', 'query', 'url', 'to', 'action'].map(string).find(Boolean);
  return preview(input || row.output.split(/\r?\n/, 1)[0] || '');
}
type Receipt = { text: string; tool?: string; outcome?: string };
const ApprovalReceipts = React.createContext<ReadonlyMap<string, Receipt>>(new Map());
/** Moves a running Bash or Agent call to the background (Claude Code); undefined where the session can't. */
export const BackgroundTool = React.createContext<((id: string) => void) | undefined>(undefined);
const BACKGROUNDABLE = new Set(['Bash', 'PowerShell', 'Agent', 'Task']);
const legacyApprovalReceipt = /^Starchoir approval receipt: selected Allow once for [^\n]+ under this conversation's (?:managed read|auto-approve tool requests) policy\.$/;
function ApprovalShield({ receipt, name, position }: { receipt: Receipt; name: string; position?: number }) {
  if (receipt.tool && receipt.tool !== name) return null;
  const Icon = receipt.outcome === 'deny' ? ShieldX : receipt.outcome === 'unsent' ? ShieldMinus : ShieldCheck;
  const label = `${position ? `Call ${position}: ` : ''}${name}. ${receipt.text}`;
  return <span className="approval-shield" role="img" aria-label={label} title={label}><Icon size={13} aria-hidden="true" /></span>;
}
/** One shield for a collapsed group: the most serious outcome, with every call's receipt in its label. */
function GroupShield({ calls }: { calls: { receipt: Receipt; name: string; position: number }[] }) {
  const shown = calls.filter(({ receipt, name }) => !receipt.tool || receipt.tool === name);
  if (!shown.length) return null;
  const outcome = shown.some(call => call.receipt.outcome === 'deny') ? 'deny' : shown.some(call => call.receipt.outcome === 'unsent') ? 'unsent' : 'allow';
  const Icon = outcome === 'deny' ? ShieldX : outcome === 'unsent' ? ShieldMinus : ShieldCheck;
  const label = shown.map(({ receipt, name, position }) => `Call ${position}: ${name}. ${receipt.text}`).join('\n');
  return <span className="approval-shield" role="img" aria-label={label} title={label}><Icon size={13} aria-hidden="true" />{shown.length > 1 && <small className="approval-shield-count">{shown.length}</small>}</span>;
}
function ToolCall({ entry, confirmed, sessionId, media, cancelTools, lazy: needsLookup = false, expanded = false, showApproval = true }: { entry: ContentEntry; confirmed: boolean; sessionId: string; media: Map<string, string>; cancelTools?: (id: string) => void; lazy?: boolean; expanded?: boolean; showApproval?: boolean }) {
  const native = React.useContext(SessionHarness);
  const lazy = needsLookup;
  const { row, at } = entry;
  const receipt = React.useContext(ApprovalReceipts).get(row.id);
  const background = React.useContext(BackgroundTool);
  const [open, setOpen] = React.useState(expanded);
  React.useEffect(() => setOpen(expanded), [expanded]);
  const [detail, setDetail] = React.useState<ToolRow>(); const [error, setError] = React.useState(''); const [retry, setRetry] = React.useState(0);
  const publishedPreview = row.kind === 'tool' ? row.preview : undefined;
  React.useEffect(() => {
    // The summary preview lives in the detail, so load it as soon as the row renders: a collapsed
    // tool row still has to say what the call did.
    if (!lazy || row.kind !== 'tool') { setDetail(undefined); setError(''); return; }
    // A row that already carries a preview needs the detail only when opened; one that does not
    // (older agents publish metadata only) needs it for the summary itself.
    if (!open && publishedPreview) return;
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try { const value = await loadToolDetail(sessionId, row.id, controller.signal); if (!controller.signal.aborted) { setDetail(value); setError(''); } }
      catch (reason) { if (!controller.signal.aborted) setError((reason as Error).message || 'Tool details unavailable.'); }
      finally { if (!controller.signal.aborted && row.state === 'running') timer = setTimeout(refresh, 2000); }
    };
    void refresh(); return () => { controller.abort(); clearTimeout(timer); };
  }, [lazy, open, publishedPreview, row.id, row.state, retry, sessionId]);
  if (row.kind !== 'tool') return null;
  // Lazy tool rows publish metadata only; the command lives in the loaded detail, so prefer it.
  const hint = toolPreview(detail ?? row);
  return <details className={`tool-call${entry.history ? ' history' : ''}`} open={open} onToggle={event => setOpen(event.currentTarget.open)}><summary data-tool-tone={row.state === 'running' && (!confirmed || entry.history) ? undefined : row.state}><ToolGlyph name={row.name} /><code>{row.name}</code>{showApproval && receipt && <ApprovalShield name={row.name} receipt={receipt} />}{hint && <span className="tool-preview">{hint}</span>}{cancelTools && confirmed && !entry.history && row.state === 'running' && <button type="button" className="tool-cancel" aria-label="Cancel this tool" title="Cancel this tool" onClick={event => { event.preventDefault(); event.stopPropagation(); cancelTools(row.id); }}><ActionIcon name="stop" /><span>Cancel</span></button>}{background && confirmed && !entry.history && row.state === 'running' && BACKGROUNDABLE.has(row.name) && <button type="button" className="tool-cancel tool-background" aria-label="Move this tool call to the background" title="Move to the background: the agent continues and gets the result when it finishes" onClick={event => { event.preventDefault(); event.stopPropagation(); background(row.id); }}><ActionIcon name="background" /><span>Background</span></button>}<span className={`tool-state${row.state === 'error' ? ' tool-error' : ''}`}>{stateLabel(row.state, confirmed)}<ToolTiming at={at} running={row.state === 'running' && !entry.history} durationMs={row.durationMs} timeout={toolTimeout(row.name, detail?.kind === 'tool' ? detail.input : row.input)} /></span>{media.has(row.id) && <span className="media-chip"><Chip>image</Chip></span>}<Time at={at} /></summary>{open && <div className="tool-expanded">
    {receipt?.tool === row.name && <p className="tool-permission">{receipt.text}</p>}
    {native && native !== 'agy' ? (detail ?? row).truncated && <p className="preview-warning">Only part of this tool call was shared.</p> : row.truncated && <p className="preview-warning">Shortened here — the terminal has the full text.</p>}
    {media.has(row.id) && <><ImagePreview className="tool-image" src={`/api/media?session=${encodeURIComponent(sessionId)}&row=${encodeURIComponent(row.id)}`} alt={`Preview returned by ${row.name}`} name={`${row.name}.${media.get(row.id)?.split('/')[1] ?? 'png'}`} sessionId={sessionId} /><a href={`/api/media?session=${encodeURIComponent(sessionId)}&row=${encodeURIComponent(row.id)}`} download={`${row.name}.${media.get(row.id)?.split('/')[1] ?? 'png'}`}>Download image</a></>}
    {lazy && detail && error && <p className="tool-empty" role="status">{error} <button type="button" onClick={() => { setError(''); setRetry(value => value + 1); }}>Retry</button></p>}
    {lazy && !detail ? <p className="tool-empty" role={error ? 'status' : undefined}>{error || 'Loading tool details…'}{error && <> <button type="button" onClick={() => { setError(''); setRetry(value => value + 1); }}>Retry</button></>}</p> : native === 'agy' ? <p className="tool-empty">{detail?.input || row.input || row.preview || 'Only the tool name and status were shared.'}</p> : <ToolDetails row={detail ?? row} />}</div>}
  </details>;
}
function CompactToolGroup({ entries, confirmed, sessionId, media, cancelTools, collapse, channel, autoExpand = false, turnEnded = false }: { entries: ContentEntry[]; confirmed: boolean; sessionId: string; media: Map<string, string>; cancelTools?: (id: string) => void; collapse: boolean; channel: Channel; autoExpand?: boolean; turnEnded?: boolean }) {
  const entry = entries[0]; const row = entry.row; const [open, setOpen] = React.useState(autoExpand); React.useEffect(() => { if (autoExpand) setOpen(true); else if (turnEnded) setOpen(false); }, [autoExpand, turnEnded]); const [members, setMembers] = React.useState<ContentEntry[]>(); const [error, setError] = React.useState(''); const [retry, setRetry] = React.useState(0);
  const tools = entries.flatMap(value => value.row.kind === 'tool' && value.row.groupId ? [value.row] : []);
  const receipts = React.useContext(ApprovalReceipts);
  const groups = tools.map(value => value.groupId!).join(',');
  const count = tools.reduce((total, value) => total + (value.groupCount ?? 0), 0);
  const running = tools.reduce((total, value) => total + (value.groupRunning ?? 0), 0);
  const errors = tools.reduce((total, value) => total + (value.groupErrors ?? 0), 0);
  const incomplete = tools.reduce((total, value) => total + (value.groupIncomplete ?? 0), 0);
  React.useEffect(() => {
    if (!groups || collapse && !open) return;
    const controller = new AbortController();
    void Promise.all(groups.split(',').map(group => loadToolGroup(sessionId, group, controller.signal))).then(value => { if (!controller.signal.aborted) { setMembers(value.flat()); setError(''); } }, reason => { if (!controller.signal.aborted) setError((reason as Error).message || 'Tool calls unavailable.'); });
    return () => controller.abort();
  }, [groups, count, running, errors, incomplete, collapse, open, retry, sessionId]);
  if (row.kind !== 'tool' || !groups) return null;
  const items = error ? <p className="tool-empty" role="status">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button></p> : !members ? <p className="tool-empty">Loading tool calls…</p> : <>{count > members.length && <small className="tool-limit">{count - members.length} older tool calls were omitted by the capture limit.</small>}<ol>{members.filter(member => inChannel(member.row, channel)).map(member => <li key={member.row.id}><ToolCall entry={member} confirmed={confirmed} sessionId={sessionId} media={media} cancelTools={cancelTools} lazy={needsDetail(member)} expanded={!collapse} /></li>)}</ol></>;
  if (!collapse) return <div className="tool-group tool-group-expanded">{items}</div>;
  let offset = 0;
  const shields = !open && tools.flatMap(tool => {
    const start = offset; offset += tool.groupCount ?? 0;
    return (tool.groupApprovals ?? []).map(call => {
      const receipt = receipts.get(call.id);
      return receipt && inChannel({ ...tool, groupId: undefined, name: call.name }, channel) && <ApprovalShield key={call.id} name={call.name} position={start + call.position} receipt={receipt} />;
    });
  });
  const states = [running ? `${running} running${confirmed ? '' : ' (last known)'}` : '', errors ? `${errors} failed` : '', incomplete ? `${incomplete} unfinished` : ''].filter(Boolean).join(' · ') || 'done';
  return <details className={`tool-group${entry.history ? ' history' : ''}`} open={open} onToggle={event => setOpen(event.currentTarget.open)}><summary data-tool-tone={errors ? 'error' : confirmed && running ? 'running' : undefined}><ToolGlyph grouped /><code>{count} tool {count === 1 ? 'call' : 'calls'}</code><span className="tool-names">{[...new Set(tools.flatMap(value => value.groupNames ?? []))].slice(0, 8).join(', ')}</span>{shields}<span className={`tool-group-state${errors ? ' tool-error' : ''}`}>{states}{running ? <ToolTiming at={entry.at} running oldest={running > 1} /> : null}</span></summary>{open && items}</details>;
}
function ToolCalls({ rows, confirmed, sessionId, media, cancelTools, collapse, channel, autoExpand = false, turnEnded = false }: { rows: ContentEntry[]; confirmed: boolean; sessionId: string; media: Map<string, string>; cancelTools?: (id: string) => void; collapse: boolean; channel: Channel; autoExpand?: boolean; turnEnded?: boolean }) {
  const receipts = React.useContext(ApprovalReceipts);
  const [groupOpen, setGroupOpen] = React.useState(autoExpand); React.useEffect(() => { if (autoExpand) setGroupOpen(true); else if (turnEnded) setGroupOpen(false); }, [autoExpand, turnEnded]);
  if (rows.every(entry => entry.row.kind === 'tool' && entry.row.groupId)) return <CompactToolGroup entries={rows} confirmed={confirmed} sessionId={sessionId} media={media} cancelTools={cancelTools} collapse={collapse} channel={channel} autoExpand={autoExpand} turnEnded={turnEnded} />;
  if (!collapse) return <ol>{rows.map(entry => <li key={entry.row.id}><ToolCall entry={entry} confirmed={confirmed} sessionId={sessionId} media={media} cancelTools={cancelTools} lazy={needsDetail(entry)} expanded /></li>)}</ol>;
  if (rows.length === 1) return <ToolCall entry={rows[0]} confirmed={confirmed} sessionId={sessionId} media={media} cancelTools={cancelTools} lazy={needsDetail(rows[0])} expanded={rows[0].row.kind === 'tool' && rows[0].row.name === PLOT_TOOL} />;
  const running = rows.filter(entry => entry.row.state === 'running' && !entry.history); const oldest = running.reduce<ContentEntry | undefined>((oldest, entry) => !oldest || entry.at < oldest.at ? entry : oldest, undefined);
  // A collapsed group would hide a long-running call; show the running ones below it until they finish.
  return <><details className={`tool-group${rows[0].history ? ' history' : ''}`} open={groupOpen} onToggle={event => setGroupOpen(event.currentTarget.open)}><summary data-tool-tone={rows.some(entry => entry.row.state === 'error') ? 'error' : confirmed && oldest ? 'running' : undefined}><ToolGlyph grouped /><code>{rows.length} tool calls</code><span className="tool-names">{names(rows)}</span>{!groupOpen && <GroupShield calls={rows.flatMap(({ row }, i) => { const receipt = receipts.get(row.id); return row.kind === 'tool' && receipt ? [{ receipt, name: row.name, position: i + 1 }] : []; })} />}<span className={`tool-group-state${rows.some(entry => entry.row.state === 'error') ? ' tool-error' : ''}`}>{counts(rows.map(entry => entry.row.state), confirmed)}{oldest && <ToolTiming at={oldest.at} running oldest={running.length > 1} timeout={oldest.row.kind === 'tool' ? toolTimeout(oldest.row.name, oldest.row.input) : undefined} />}</span></summary>
    <ol>{rows.map(entry => <li key={entry.row.id}><ToolCall entry={entry} confirmed={confirmed} sessionId={sessionId} media={media} cancelTools={cancelTools} lazy={needsDetail(entry)} showApproval={groupOpen} /></li>)}</ol>
  </details>{!groupOpen && confirmed && running.length > 0 && <ol className="tool-running-callout" aria-label="Running tool calls">{running.map(entry => <li key={entry.row.id}><ToolCall entry={entry} confirmed={confirmed} sessionId={sessionId} media={media} cancelTools={cancelTools} lazy={needsDetail(entry)} /></li>)}</ol>}</>;
}
type MessageRow = Extract<ContentEntry['row'], { kind: 'message' }>;
// Claude Code's background task notices: tagged by the harness host, or untagged user rows from older bridges.
const taskNotices = (row: MessageRow) => !row.failure && (row.provenance ? row.provenance.source === 'harness' && row.provenance.kind === 'task-notification' : row.role === 'user') ? parseTaskNotifications(row.text) : undefined;
function TaskList({ tasks, showLabel = true }: { tasks: TaskNotification[]; showLabel?: boolean }) {
  return <ul className="task-notice-list">{tasks.map((task, index) => {
    const message = task.result ?? task.note ?? task.summary;
    const first = message.split('\n', 1)[0];
    const more = first.length < message.length || !!(task.result && task.note);
    return <li key={`${task.id ?? ''}/${index}`} data-status={task.status}><details className="task-notice">
      <summary className="task-notice-line">
        {index === 0 && showLabel && <span className="task-notice-label">Background tasks</span>}
        <span className="task-status">{task.status ?? 'update'}</span>
        <span className="task-notice-excerpt"><InlineMarkdownPreview text={first} />{more ? '…' : null}</span>
        <ActionIcon name="chevron-right" />
      </summary>
      <div className="task-notice-body">
        <SafeMarkdown text={task.summary} />
        {task.result && <SafeMarkdown text={task.result} />}
        {task.note && <SafeMarkdown text={task.note} />}
        {(task.id || task.output) && <dl>{task.id && <><dt>Task</dt><dd><code>{task.id}</code></dd></>}{task.output && <><dt>Output</dt><dd><code>{task.output}</code></dd></>}</dl>}
      </div>
    </details></li>;
  })}</ul>;
}
const TASK_RUN_SHOWN = 3;
/** Consecutive task notices as one quiet block: the latest few, with the earlier ones folded away. */
function TaskRun({ entries }: { entries: ContentEntry[] }) {
  const tasks = entries.flatMap(entry => entry.row.kind === 'message' ? taskNotices(entry.row)?.notifications ?? [] : []);
  const earlier = tasks.length > TASK_RUN_SHOWN + 1 ? tasks.slice(0, -TASK_RUN_SHOWN) : [];
  return <article className={`message-row custom task-notices task-run${entries[0].history ? ' history' : ''}`}>
    {!!earlier.length && <details className="task-run-earlier"><summary>{earlier.length} earlier background updates</summary><TaskList tasks={earlier} showLabel={false} /></details>}
    <TaskList tasks={tasks.slice(earlier.length)} /><footer className="message-meta"><Time at={entries.at(-1)!.at} /></footer></article>;
}
const Message = React.memo(function Message({ entry, compact, sessionId, online, confirmed, showThread, reply, original, reveal, continued }: { entry: ContentEntry; compact: boolean; sessionId: string; online: boolean; confirmed: boolean; showThread: (id: string) => void; reply?: (entry: ContentEntry) => void; original?: string; reveal: (id: string) => void; continued?: boolean }) {
  const name = useHarnessName();
  const article = React.useRef<HTMLElement>(null);
  const meta = useMetaWidth(article);
  const harness = React.useContext(SessionHarness);
  const { text, notice } = useMessageBody(sessionId, entry.row, online, acpHarness(harness) && entry.row.state === 'complete');
  if (entry.row.kind !== 'message') return null;
  const row = entry.row.body ? { ...entry.row, text, truncated: false } : entry.row;
  const provenance = row.provenance;
  if (row.role === 'user' && !provenance && row.text.startsWith('This conversation continues the ') && row.text.includes(' conversation from another harness. This message is only for orientation:')) {
    const instruction = row.text.split('\n\nInstruction: ')[1]?.split('\n\nThe most recent messages of that conversation, oldest first:')[0];
    return <><details className="injected-body"><summary>Harness handoff · <Time at={entry.at} /></summary><pre>{row.text}</pre></details>
      {instruction && <article className="message-row user plain"><SafeMarkdown text={instruction} /></article>}</>;
  }
  const replyAction = reply && !notice && row.state === 'complete' && !row.failure ? <button className="message-icon" type="button" aria-label="Reply" title="Reference this message in a reply" onClick={() => reply(entry)}><ActionIcon name="reply" /></button> : undefined;
  // Rows the harness added itself: a report or message from another agent, or its own notices.
  const injected = provenance?.source === 'harness' ? provenance.kind : undefined;
  const fromAgent = injected === 'subagent-report' || injected === 'subagent-message' || injected === 'session-message';
  const quiet = !!injected && !fromAgent;
  const tasks = taskNotices(row);
  const sessionNotice = row.role === 'user' && !row.failure && !provenance && !tasks ? parseSessionNotice(row.text) : undefined;
  const reference = row.role === 'user' && !row.failure && !tasks && !sessionNotice ? parseMessageReply(row.text) : undefined;
  const json = row.role !== 'user' && row.state === 'complete' && !row.failure && !tasks ? jsonMessage(row.text) : undefined;
  // Plain input and replies need no name above them (it stays for screen readers); every other sender keeps its label.
  const avatar = !row.failure && !sessionNotice && !injected && !provenance;
  if (provenance?.source === 'intercom' || threadRelation(provenance)) return <><IntercomMessage partial={!!notice} entry={{ ...entry, row }} state={row.state === 'complete' ? undefined : stateLabel(row.state, confirmed)} showThread={showThread} replyAction={replyAction} />{notice && <p role="status">{notice}</p>}<ThreadMarkers row={row} /></>;
  return <><article ref={article} className={`message-row ${tasks ? 'custom task-notices' : sessionNotice ? `custom session-notice${sessionNotice.kind === 'delivery' ? ' warning' : ''}` : row.role}${injected && !tasks ? ` harness-row harness-${injected}` : ''}${row.failure ? ' provider-failed' : ''}${entry.history ? ' history' : ''}${continued ? ' continued' : ''}${avatar ? ' plain' : ''}`}>{!tasks && <header className={(avatar || continued && (!provenance || quiet)) && row.state === 'complete' ? 'sr-only' : undefined}><strong title={row.role === 'user' && !provenance ? 'Human or extension input; authorship is not recorded' : provenance?.sender.id}>{row.failure ? 'Provider error' : sessionNotice ? sessionNotice.kind === 'delivery' ? 'Message not delivered' : 'Session notice' : injected === 'subagent-report' ? 'Subagent report' : injected === 'subagent-message' ? 'Subagent message' : injected === 'session-message' ? 'Message from another session' : provenance && provenance.source !== 'harness' ? <SenderName sender={provenance.sender} link={provenance.source === 'coordinator' && provenance.trust === 'authenticated'} /> : senderLabel(row, name)}</strong>{fromAgent && provenance && <><span className="message-sender" title={provenance.sender.id}>{provenance.sender.name}</span><span className="message-flag" title={`${name} added this to the conversation. It is model output and carries no operator authority.`}>Not operator input</span></>}{provenance && !injected && <span className="message-source">{provenance.origin === 'event' ? 'Alert' : provenance.relationship ?? provenance.origin}</span>}{row.state !== 'complete' && <span>{stateLabel(row.state, confirmed)}</span>}</header>}
    {provenance && !quiet && <div className="message-provenance"><span>{provenance.source === 'harness' ? name : provenance.source}</span>{provenance.operator && <strong title="The coordinator verified that your dashboard input started the Dispatcher's turn">Operator relay</strong>}{provenance.trust === 'unverified' && <strong>Unverified relay</strong>}{provenance.severity && <span>{provenance.severity}</span>}{provenance.expectsReply && <span>Reply requested</span>}{(provenance.threadId || provenance.id) && <button type="button" onClick={() => showThread(`${provenance.source}:${provenance.threadId ?? provenance.id}`)}>Filter replies</button>}<details><summary>Message details</summary><dl><dt>Sender</dt><dd><CopyIdentifier label="Sender ID" value={provenance.sender.id} /></dd><dt>Provenance</dt><dd>{provenance.trust}</dd>{provenance.id && <><dt>Message</dt><dd><CopyIdentifier label="Message ID" value={provenance.id} /></dd></>}{provenance.recipient && <><dt>Recipient</dt><dd><CopyIdentifier label="Recipient ID" value={provenance.recipient} /></dd></>}{provenance.threadId && <><dt>Thread</dt><dd><CopyIdentifier label="Thread ID" value={provenance.threadId} /></dd></>}{provenance.replyTo && <><dt>In reply to</dt><dd><CopyIdentifier label="Reply message ID" value={provenance.replyTo} /></dd></>}</dl></details></div>}
    {row.failure && !row.text.startsWith(failureLabel(row.failure)) && <p className="provider-failure-label">{failureLabel(row.failure)}</p>}{row.failure ? <pre className="provider-error-text">{row.text.replace(/\n{2,}/g, '\n').trim()}</pre> : <>{reference && <div className="message-reply-reference" title={reference.timestamp}>{original ? <button className="internal-ref" type="button" onClick={() => reveal(original)}>In reply to {reference.sender}</button> : <strong>In reply to {reference.sender}</strong>}{reference.excerpt && <p>{reference.excerpt}</p>}</div>}{tasks ? <><TaskList tasks={tasks.notifications} />{tasks.rest && <SafeMarkdown text={tasks.rest} />}</> : json ? <JsonMessage value={json.value} /> : fromAgent && row.text.length > 400 ? <details className="injected-body"><summary>{messageSummary(row.text)}</summary><SafeMarkdown text={row.text} /></details> : <SafeMarkdown text={sessionNotice?.text ?? reference?.body ?? row.text} />}</>}{notice && <p role="status">{notice}</p>}{row.truncated && <p className="preview-warning">{name === 'Pi' ? 'Shortened here — the terminal has the full text.' : 'Only part of this message was shared.'}</p>}<footer ref={meta} className="message-meta">{compact ? <MessageMenu row={row} article={article} disabled={!!notice} reply={reply && !notice && row.state === 'complete' && !row.failure ? () => reply(entry) : undefined} /> : <span className="message-actions">{replyAction}<MessageCopy text={row.text} article={article} disabled={!!notice} /><MessageHistory row={row} /></span>}<Time at={entry.at} /></footer></article><ThreadMarkers row={row} /></>;
});
/** The conversation this session was handed off from; its saved rows show above this session's own history. */
interface PreviousCursor { index: number; before?: number }
export interface PreviousConversation { label: string; seamless: boolean; load(cursor: PreviousCursor | undefined, signal: AbortSignal): Promise<{ rows: ContentEntry[]; cursor?: PreviousCursor }> }
function usePreviousConversation(previous?: PreviousConversation) {
  const [state, setState] = React.useState<{ rows: ContentEntry[]; loaded: boolean; busy: boolean; error: string; cursor?: PreviousCursor }>({ rows: [], loaded: false, busy: false, error: '' });
  const controller = React.useRef<AbortController | undefined>(undefined);
  React.useEffect(() => () => controller.current?.abort(), []);
  const load = () => {
    if (!previous || state.busy || state.loaded && state.cursor === undefined) return;
    const signal = (controller.current = new AbortController()).signal; setState(current => ({ ...current, busy: true, error: '' }));
    // Rows belong to another session: prefix ids so they never collide, and drop lazy bodies that would be fetched from this one.
    const prefix = `previous:${state.cursor?.index ?? 0}:`;
    previous.load(state.loaded ? state.cursor : undefined, signal).then(({ rows, cursor }) => !signal.aborted && setState(current => ({ loaded: true, busy: false, error: '', cursor, rows: [...rows.map(entry => ({ ...entry, history: true, group: entry.group && prefix + entry.group, row: { ...entry.row, id: prefix + entry.row.id, ...(entry.row.kind === 'message' && entry.row.body ? { body: undefined, truncated: true } : {}) } as ContentEntry['row'] })), ...current.rows] })),
      () => { if (!signal.aborted) setState(current => ({ ...current, busy: false, error: 'Could not load the previous conversation.' })); });
  };
  React.useEffect(() => { if (previous?.seamless) load(); }, [previous?.seamless]);
  return { ...state, more: state.cursor !== undefined, load };
}
// Like a messenger, consecutive messages from one sender show the name once. Tool calls between
// them don't break the run; another sender, a provider error or a pause of ten minutes does.
const RENDER_WINDOW = 80;
const CONTINUATION_GAP = 10 * 60_000;
const senderKey = (row: Extract<ContentEntry['row'], { kind: 'message' }>) => row.failure ? undefined : JSON.stringify([taskNotices(row) ? 'tasks' : row.role === 'user' && !row.provenance && parseSessionNotice(row.text) ? 'notice' : row.role, row.provenance?.source, row.provenance?.sender.id]);
export function continuesSender(groups: { entries: ContentEntry[] }[], position: number) {
  const entry = groups[position].entries[0];
  if (entry.row.kind !== 'message' || entry.row.provenance?.source === 'intercom') return false;
  const key = senderKey(entry.row);
  for (let index = position - 1; index >= 0; index--) {
    const previous = groups[index].entries[0];
    if (previous.row.kind === 'tool') continue;
    return !!key && previous.row.kind === 'message' && senderKey(previous.row) === key && !!previous.history === !!entry.history && entry.at - previous.at < CONTINUATION_GAP;
  }
  return false;
}
// The time and actions share the message's last text line when it has room: a spacer of their width ends
// the text (CSS ::after reads --meta-width), and the footer sits in the bottom-right corner.
function useMetaWidth(article: React.RefObject<HTMLElement | null>) {
  const observer = React.useRef<ResizeObserver | undefined>(undefined);
  React.useEffect(() => () => observer.current?.disconnect(), []);
  return React.useCallback((footer: HTMLElement | null) => {
    observer.current?.disconnect(); observer.current = undefined;
    if (!footer || typeof ResizeObserver === 'undefined') return;
    observer.current = new ResizeObserver(([entry]) => article.current?.style.setProperty('--meta-width', `${Math.ceil(entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width)}px`));
    observer.current.observe(footer);
  }, [article]);
}
// Phones show each message's time and one overflow menu instead of a row of action buttons.
const COMPACT_MESSAGES = '(max-width:700px)';
function useCompactMessages() {
  const [compact, setCompact] = React.useState(() => window.matchMedia?.(COMPACT_MESSAGES).matches ?? false);
  React.useEffect(() => { const media = window.matchMedia?.(COMPACT_MESSAGES); if (!media) return; const update = () => setCompact(media.matches); media.addEventListener?.('change', update); return () => media.removeEventListener?.('change', update); }, []);
  return compact;
}
function MessageMenu({ row, article, disabled, reply }: { row: Extract<ContentEntry['row'], { kind: 'message' }>; article: React.RefObject<HTMLElement | null>; disabled: boolean; reply?: () => void }) {
  const { notice, busy, copy, captureSelection } = useMessageCopy(row.text, article);
  const capture = (event: React.PointerEvent | React.KeyboardEvent) => {
    const trigger = (event.target as Element).closest('button[aria-label="Message actions"][aria-expanded=false]');
    if (trigger) captureSelection();
  };
  const history = useMessageHistory(row);
  const entries: MenuGroup['entries'] = [
    ...(reply ? [{ label: 'Reply', icon: 'reply' as const, run: reply }] : []),
    { label: 'Copy text', icon: 'copy', disabled: busy || disabled, run: () => void copy(true) },
    { label: 'Copy Markdown', icon: 'markdown', title: 'Copy the selection or the whole message', disabled: busy || disabled, run: () => void copy(false) },
    ...(history?.rewind ? [{ label: history.rewind.label, icon: 'rewind' as const, disabled: history.rewind.disabled, title: history.rewind.title, run: history.rewind.run }] : []),
    ...(history?.thread ? [{ label: 'Thread from here', icon: 'branch' as const, disabled: history.thread.disabled, title: history.thread.title, run: (trigger: HTMLButtonElement) => history.thread!.run(trigger) }]
      : history?.branch ? [{ label: 'Branch from here', icon: 'branch' as const, disabled: history.branch.disabled, title: history.branch.title, run: history.branch.run }] : []),
  ];
  return <span className="message-actions" onPointerDownCapture={capture} onKeyDownCapture={capture}><BranchSwitcher row={row} /><CommandMenu placement="icon" size="sm" align="end" label="Message actions" triggerContent={<ActionIcon name={notice.startsWith('Copied') ? 'copied' : 'more'} />} groups={[{ label: 'Message', entries }]} /><CopyNotice notice={notice} /></span>;
}
function scrollingParent(node: HTMLElement | null): HTMLElement | null {
  const pane = node?.closest<HTMLElement>('.session-scroll');
  if (pane) return pane;
  for (let current = node?.parentElement ?? null; current; current = current.parentElement) {
    const overflowY = window.getComputedStyle(current).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') return current;
  }
  return (window.document.scrollingElement as HTMLElement | null) ?? null;
}
export function Conversation({ positions, content, confirmed, sessionId, loadHistory, clockOffset = 0, controlsTarget, cancelTools, historyCache, onReply, previous }: { previous?: PreviousConversation; positions?: Map<string, number>; onReply?: (entry: ContentEntry) => void; historyCache?: HistoryCache; controlsTarget?: HTMLElement | null; content: LiveContent; confirmed: boolean; sessionId: string; clockOffset?: number; cancelTools?: (id: string) => void; loadHistory?: (before: string | null, signal: AbortSignal) => Promise<HistoryPage> }) {
  const name = useHarnessName();
  const compact = useCompactMessages();
  const latestReply = React.useRef(onReply); latestReply.current = onReply;
  const reply = React.useCallback((entry: ContentEntry) => latestReply.current?.(entry), []);
  const container = React.useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = React.useState(true);
  const [channel, setChannel] = React.useState<Channel>('All');
  const [toolView, setToolView] = React.useState(readToolView); const collapseTools = toolView !== 'expanded';
  React.useEffect(() => { const sync = (event: StorageEvent) => { if (event.key === COLLAPSE_TOOLS_KEY || event.key === null) setToolView(parseToolView(event.newValue)); }; window.addEventListener('storage', sync); return () => window.removeEventListener('storage', sync); }, []);
  const [thread, setThread] = React.useState<string>();
  const [replyJump, setReplyJump] = React.useState<string>();
  const expandedForJump = React.useRef(false);
  const [shown, setShown] = React.useState(RENDER_WINDOW); const shownTick = shown;
  React.useLayoutEffect(() => {
    if (!replyJump) return;
    const target = Array.from(container.current?.querySelectorAll<HTMLElement>('[data-row-id]') ?? []).find(node => node.dataset.rowId === replyJump);
    // An entry outside the rendered window: render everything, then this effect runs again and finds it.
    if (!target && !expandedForJump.current) { expandedForJump.current = true; setShown(Number.MAX_SAFE_INTEGER); return; }
    expandedForJump.current = false;
    target?.focus({ preventScroll: true }); target?.scrollIntoView?.({ block: 'nearest' });
    // Rows that come into view render at their real height a frame later and can push the target back out.
    if (target) window.requestAnimationFrame(() => window.requestAnimationFrame(() => { if (target.isConnected) target.scrollIntoView?.({ block: 'nearest' }); }));
    setReplyJump(undefined);
  }, [replyJump, shownTick]);
  const [relationship, setRelationship] = React.useState<typeof RELATIONSHIPS[number][0]>('all');
  const [initialTop] = React.useState(() => positions?.get(sessionId));
  const following = React.useRef(initialTop === undefined);
  const contentVersion = React.useMemo(() => content.rows.map(({ row }) => `${row.id}:${row.state}:${row.kind === 'message' ? row.text.length : row.output.length}`).join('|'), [content.rows]);
  const scroller = React.useCallback(() => scrollingParent(container.current), []);
  React.useLayoutEffect(() => {
    const pane = scroller();
    if (initialTop !== undefined && pane) { pane.scrollTop = initialTop; setAtBottom(false); }
  }, [initialTop, scroller]);
  const older = useOlderMessages(scroller, content.historyAvailable === true && content.connected, following, loadHistory, confirmed && channel === 'All' && !thread, historyCache, JSON.stringify([sessionId, content.generation]), !content.rows.some(entry => entry.row.kind === 'message'));
  // A predecessor page must not fill the viewport ahead of unrequested current-session history.
  const currentPending = content.historyAvailable && loadHistory && older.more;
  const earlier = usePreviousConversation(currentPending ? undefined : previous);
  const liveIds = new Set(content.rows.map(entry => entry.row.id));
  const harness = React.useContext(SessionHarness);
  const audit: string[] = [];
  const receipts = new Map<string, Receipt>();
  const rows = [...(currentPending ? [] : earlier.rows), ...older.rows.filter(entry => !liveIds.has(entry.row.id)), ...content.rows].filter(({ row }) => {
    if (harness === 'claude' && row.kind === 'message') {
      const known = claudeReceipt(row);
      if (known) {
        audit.push(row.text);
        if (row.approvalToolId) receipts.set(row.approvalToolId, { ...known, text: row.text });
        return false;
      }
    }
    if (!acpHarness(harness) || row.kind !== 'message' || row.role !== 'custom' || row.provenance || row.failure || row.state !== 'complete') return true;
    if (row.approvalToolId) { receipts.set(row.approvalToolId, { text: row.text }); return false; }
    // Older audit messages have no call identity. Hide them without guessing a tool.
    return !legacyApprovalReceipt.test(row.text);
  });
  const control = React.useRef<TranscriptScroll | undefined>(undefined);
  const jump = React.useCallback(() => {
    const element = scroller(); if (!element) return;
    following.current = true;
    try { if (typeof element.scrollTo === 'function') element.scrollTo({ top: element.scrollHeight, behavior: 'instant' }); else element.scrollTop = element.scrollHeight; }
    catch { element.scrollTop = element.scrollHeight; }
    if (control.current) control.current.follow(); else setAtBottom(element.scrollHeight - element.scrollTop - element.clientHeight < 64);
  }, [scroller]);
  const starts = React.useContext(ThreadActionsContext)?.starts;
  React.useLayoutEffect(() => { if (following.current) jump(); }, [content.generation, contentVersion, starts?.length, jump]);
  React.useEffect(() => {
    const element = scroller(); if (!element) return;
    const attached = attachTranscriptScroll(element, { state: following, onChange: bottom => {
      if (positions) {
        positions.delete(sessionId);
        if (!bottom) positions.set(sessionId, element.scrollTop);
        if (positions.size > 25) positions.delete(positions.keys().next().value!);
      }
      setAtBottom(bottom);
    } });
    control.current = attached;
    return () => { control.current = undefined; attached.dispose(); };
  }, [scroller, content.generation, sessionId, positions]);
  const threadIds = thread ? threadRows(rows, thread) : undefined;
  const filtered = rows.filter(entry => (toolView !== 'hidden' || entry.row.kind !== 'tool') && inChannel(entry.row, channel) && (!threadIds || threadIds.has(entry.row.id)) && (channel !== 'Coordination' || relationship === 'all' || entry.row.kind === 'message' && entry.row.provenance?.relationship === relationship));
  const showThread = React.useCallback((id: string) => { following.current = false; setChannel('All'); setThread(id); }, []);
  const groups: { key: string; entries: ContentEntry[]; turnEnded: boolean; tasks?: boolean }[] = [];
  const lastMessage = filtered.findLastIndex(entry => entry.row.kind === 'message');
  for (let index = 0; index < filtered.length; index++) {
    const entry = filtered[index];
    if (entry.row.kind === 'message' && !entry.row.body && !entry.row.text.trim()) continue;
    const previous = groups.at(-1);
    // Messages and history boundaries separate runs; elapsed time and call count do not.
    const previousEntry = previous?.entries[0];
    const graphEntry = entry.row.kind === 'tool' && entry.row.name === PLOT_TOOL;
    const previousGraph = previousEntry?.row.kind === 'tool' && previousEntry.row.name === PLOT_TOOL;
    const pageBoundary = (entry.group?.startsWith('older:') || previousEntry?.group?.startsWith('older:')) && entry.group !== previousEntry?.group;
    const sameEra = !!entry.history === !!previousEntry?.history && !pageBoundary;
    const previousTool = previousEntry?.row.kind === 'tool' ? previousEntry.row : undefined;
    const synthetic = entry.row.kind === 'tool' && !!entry.row.groupId && !!previousTool?.groupId;
    // A run of task notices reads as one block.
    const notices = entry.row.kind === 'message' && !entry.row.body ? taskNotices(entry.row) : undefined;
    if (notices && !notices.rest && sameEra && previous?.tasks) { previous.entries.push(entry); continue; }
    if (!graphEntry && !previousGraph && entry.row.kind === 'tool' && previousTool && (synthetic ? !!entry.history === !!previousEntry?.history : !entry.row.groupId && !previousTool.groupId && sameEra)) previous!.entries.push(entry);
    else groups.push({ key: entry.row.kind === 'tool' ? `tool-${entry.row.id}` : entry.row.id, entries: [entry], turnEnded: entry.row.kind === 'tool' && index < lastMessage, ...(notices && !notices.rest ? { tasks: true } : {}) });
  }
  // A row with no text carries nothing to read: it is dropped rather than rendered as an empty block.
  const visible = groups.filter(group => group.entries[0].row.kind === 'tool' || !!group.entries[0].row.text);
  const showStarts = !thread && (channel === 'All' || channel === 'Coordination' && relationship === 'all');
  const slots = threadStartSlots(showStarts && starts || [], visible, currentPending ? rows[0]?.at ?? 0 : 0);
  const identity = sessionIdentity(sessionId);
  const mail = React.useContext(MailCardsContext)(identity ? `${identity.machine}/${identity.localId}` : '');
  const mailSlotted = mailSlots(showStarts ? mail : [], visible, currentPending ? rows[0]?.at ?? 0 : 0);
  const cards = (position: number) => <>{slots.get(position)?.map(start => <li key={`start:${start.session}`} className="thread-start"><ThreadCard marker={start} /><Time at={start.at} /></li>)}
    {mailSlotted.get(position)?.map(card => <li key={card.key} className="thread-start"><MailCardView card={card} /><Time at={card.at} /></li>)}</>;
  // Opening a session renders its latest entries first; older ones join as the reader scrolls up.
  // Laying out a long transcript at once made switching sessions slow, most of all on a phone.
  React.useEffect(() => { setShown(RENDER_WINDOW); }, [sessionId]);
  const hidden = Math.max(0, visible.length - shown); const rendered = hidden ? visible.slice(hidden) : visible;
  const sentinel = React.useRef<HTMLLIElement>(null); const anchor = React.useRef<{ height: number; top: number } | undefined>(undefined);
  React.useEffect(() => {
    const node = sentinel.current, pane = scroller(); if (!node || !pane || typeof IntersectionObserver !== 'function') return;
    const observer = new IntersectionObserver(found => { if (!found.some(item => item.isIntersecting)) return; anchor.current = { height: pane.scrollHeight, top: pane.scrollTop }; setShown(count => count + RENDER_WINDOW); }, { root: pane instanceof HTMLElement ? pane : null, rootMargin: '600px 0px 0px 0px' });
    observer.observe(node); return () => observer.disconnect();
  }, [hidden > 0, scroller, sessionId]);
  React.useLayoutEffect(() => {
    const saved = anchor.current, pane = scroller(); anchor.current = undefined;
    // Keep the entry under the reader in place while earlier ones are added above it.
    if (saved && pane) pane.scrollTop = saved.top + pane.scrollHeight - saved.height;
  }, [shown, scroller]);
  const messageIds = new Set<string>(); const historyIds = new Map<string, string>();
  const timestampIds = new Map<string, string | null>();
  for (const entry of rows) {
    const { row } = entry;
    if (row.kind !== 'message' || !row.text.trim()) continue;
    messageIds.add(row.id); if (row.entryId) historyIds.set(row.entryId, row.id);
    const identity = messageReplyIdentity(entry, name)!;
    if (identity.timestamp) {
      const key = `${identity.sender}:${identity.timestamp}`;
      timestampIds.set(key, timestampIds.has(key) ? null : row.id);
    }
  }
  const reveal = React.useCallback((id: string) => { following.current = false; setChannel('All'); setThread(undefined); setReplyJump(id); }, []);
  const linkedMessage = React.useContext(SessionMessageJump);
  const linkedRow = linkedMessage?.session === sessionId ? messageIds.has(linkedMessage.row) ? linkedMessage.row : historyIds.get(linkedMessage.row) : undefined;
  React.useEffect(() => {
    if (!linkedMessage || !linkedRow) return;
    reveal(linkedRow); linkedMessage.done();
  }, [linkedMessage, linkedRow, reveal]);
  // Row id -> mime, for previews the coordinator is holding for this capture.
  const media = new Map((content.media ?? []).map(entry => [entry.row, entry.mime]));
  const chooseChannel = (value: Channel) => { following.current = false; setThread(undefined); setChannel(value); };
  const changeToolView = (value: ToolView) => { setToolView(value); try { window.localStorage.setItem(COLLAPSE_TOOLS_KEY, value); } catch { /* The preference still applies in this tab. */ } };
  const viewGroups: MenuGroup[] = [{ label: 'Messages', entries: CHANNELS.map(value => ({ id: value, label: `${value} ${rows.filter(entry => inChannel(entry.row, value)).length}`, checked: channel === value && !thread, run: () => chooseChannel(value) })) }];
  if (channel === 'Coordination') viewGroups.push({ label: 'Relationship', entries: RELATIONSHIPS.map(([value, label]) => ({ id: `relationship-${value}`, label, checked: relationship === value, run: () => { following.current = false; setRelationship(value); } })) });
  const toolCount = rows.filter(entry => entry.row.kind === 'tool').length;
  viewGroups.push({ label: 'Tool calls', entries: ([['expanded', 'Show every call'], ['collapsed', 'Fold into one line'], ['hidden', `Hide${toolCount ? ` (${toolCount})` : ''}`]] as const).map(([value, label]) => ({ id: `tools-${value}`, label, checked: toolView === value, run: () => changeToolView(value) })) });
  const viewLabel = thread ? 'Thread' : channel === 'Conversation' ? 'Chat' : channel === 'Coordination' ? 'Peers' : channel === 'Reply requests' ? 'Replies' : channel;
  const relationshipLabel = channel === 'Coordination' && relationship !== 'all' ? RELATIONSHIPS.find(([value]) => value === relationship)?.[1] : undefined;
  const controls = <div className="conversation-view"><CommandMenu placement="toolbar" label="View" title={`View: ${thread ? 'thread' : channel}${relationshipLabel ? ` · ${relationshipLabel}` : ''}${toolView === 'hidden' ? ' · tools hidden' : collapseTools ? ' · tools collapsed' : ''}`}
    triggerContent={<><ActionIcon name="filter" /><span className="conversation-view-label">{viewLabel}{relationshipLabel && ` · ${relationshipLabel}`}{toolView === 'hidden' && ' · no tools'}</span><ActionIcon name="chevron-down" /></>} groups={viewGroups} /></div>;
  return <ApprovalReceipts.Provider value={receipts}><ToolClock active={confirmed && content.connected && rows.some(entry => entry.row.kind === 'tool' && entry.row.state === 'running' && !entry.history)} offset={clockOffset}><div className="conversation" ref={container}>
    {!!audit.length && <details className="permission-audit"><summary>Permission audit · {audit.length}</summary><ul>{audit.map((text, index) => <li key={index}>{text}</li>)}</ul></details>}
    {controlsTarget ? createPortal(controls, controlsTarget) : controls}
    {previous && !earlier.loaded && (earlier.error || !previous.seamless) && !(content.historyAvailable && loadHistory && older.more) && <div className="older-messages"><button type="button" disabled={earlier.busy} onClick={() => { following.current = false; earlier.load(); }}>{earlier.busy ? 'Loading the previous conversation…' : `Show the previous ${previous.label} conversation`}</button>{earlier.error && <p role="status">{earlier.error}</p>}</div>}
    {!currentPending && earlier.loaded && earlier.more && <div className="older-messages"><button type="button" disabled={earlier.busy} onClick={() => { following.current = false; earlier.load(); }}>{earlier.busy ? 'Loading…' : previous?.seamless ? 'Load earlier messages' : `Load earlier ${previous?.label} messages`}</button>{earlier.error && <p role="status">{earlier.error}</p>}</div>}
    {!currentPending && earlier.loaded && previous && !previous.seamless && <p className="history-boundary previous-boundary" role="separator"><span>{earlier.rows.length ? `Previous ${previous!.label} conversation` : `The previous ${previous!.label} conversation has no saved messages`}</span></p>}
    {content.historyAvailable && loadHistory && <div className="older-messages"><button type="button" disabled={older.busy || !older.more || !content.connected} onClick={() => { following.current = false; void older.fetchPage(); }}>{older.busy ? 'Loading older messages…' : older.more ? 'Load older messages' : 'No more older messages'}</button>{older.notice && <p role="status">{older.notice}</p>}</div>}
    {(channel !== 'All' || thread) && <p className="channel-notice">Filtering loaded entries only.{channel === 'Reply requests' && ' Requests may already be answered; this is not a live pending queue.'}{thread && <> Thread view. <button type="button" onClick={() => setThread(undefined)}>Show all messages</button></>}</p>}
    {!!content.gaps && <p className="preview-warning" role="status">{content.gaps} updates were dropped, so some entries may be incomplete.</p>}
    {/* With history loading, evicted rows come back through Load older messages. */}
    {!!content.evicted && !(content.historyAvailable && loadHistory) && <p className="preview-warning">{content.evicted} older entries were dropped to stay within the memory limit.</p>}
    {!content.connected && !!visible.length && <p className="activity-empty">Disconnected. Entries reload when the session reconnects.</p>}
  {!visible.length && !slots.size ? <p className="activity-empty">{channel !== 'All' || thread ? 'No matching messages in the loaded entries.' : content.connected ? 'Nothing new yet.' : 'Disconnected. Entries reload when the session reconnects.'}</p> : <ol className="conversation-rows">{<>{hidden > 0 && <li ref={sentinel} className="history-boundary"><button type="button" className="link-button" onClick={() => { const pane = scroller(); if (pane) anchor.current = { height: pane.scrollHeight, top: pane.scrollTop }; setShown(count => count + RENDER_WINDOW); }}>Show {Math.min(hidden, RENDER_WINDOW)} earlier entries</button></li>}{rendered.map((group, index) => { const position = hidden + index;
      const entry = group.entries[0]; const row = entry.row;
      // History rows were captured before this connection; one divider marks where live entries start.
      const before = visible[position - 1]?.entries[0];
      const handedOff = !!before?.row.id.startsWith('previous:') && !row.id.startsWith('previous:');
      const boundary = handedOff || !entry.history && !!before?.history;
      const reference = row.kind === 'message' && row.role === 'user' ? parseMessageReply(row.text) : undefined;
      const continued = row.kind === 'message' && !boundary && !slots.has(position) && continuesSender(visible, position);
      const original = reference && (messageIds.has(reference.rowId) ? reference.rowId : reference.entryId ? historyIds.get(reference.entryId) : reference.timestamp ? timestampIds.get(`${reference.sender}:${reference.timestamp}`) ?? undefined : undefined);
      return <React.Fragment key={group.key}>{cards(position)}<li id={row.kind === 'message' ? `message-${row.id}` : undefined} data-row-id={row.id} tabIndex={row.kind === 'message' ? -1 : undefined} className={row.kind === 'tool' ? 'tool-run' : undefined}>{boundary && <p className="history-boundary" role="separator"><span>{handedOff ? 'Continued in this session' : 'Earlier entries above'}</span></p>}{row.kind === 'tool' ? <ToolCalls rows={group.entries} confirmed={confirmed} sessionId={sessionId} media={media} cancelTools={cancelTools} collapse={collapseTools} channel={channel} autoExpand={group.entries.some(entry => entry.row.kind === 'tool' && entry.row.state === 'running' && !entry.history)} turnEnded={group.turnEnded} /> : group.entries.length > 1 ? <TaskRun entries={group.entries} /> : <Message entry={entry} compact={compact} sessionId={sessionId} online={content.connected} confirmed={confirmed} showThread={showThread} reply={onReply ? reply : undefined} original={original === row.id ? undefined : original} reveal={reveal} continued={continued} />}</li></React.Fragment>;
    })}{cards(visible.length)}</>}</ol>}
    {atBottom ? null : <button type="button" className="jump-latest" onClick={jump}>Jump to latest ↓</button>}
  </div></ToolClock></ApprovalReceipts.Provider>;
}
export function ActivityTimeline({ rows, confirmed, flat = false, clockOffset = 0 }: { rows: ActivityEntry[]; confirmed: boolean; flat?: boolean; clockOffset?: number }) {
  const groups: { key: string; rows: ActivityEntry[] }[] = [];
  for (const row of rows) {
    const previous = groups.at(-1);
    if (row.tool && previous?.rows[0].tool) previous.rows.push(row);
    else groups.push({ key: row.toolGroup ?? row.id ?? `${row.at}-${groups.length}`, rows: [row] });
  }
  return <ToolClock active={confirmed && rows.some(entry => entry.tool?.phase === 'started' && !entry.incomplete && entry.startObserved !== false)} offset={clockOffset}><ol className="activity" aria-label="Activity">{groups.map(group => {
    const row = group.rows[0];
    if (!row.tool) return <li key={group.key}><Time at={row.at} /><span>{row.event.replaceAll('_', ' ')}{row.event.startsWith('tool_') && <small> · legacy event; call details unavailable</small>}</span></li>;
    const states = group.rows.map(entry => entry.tool!.phase === 'ended' ? (entry.tool as Extract<NonNullable<ActivityEntry['tool']>, { phase: 'ended' }>).outcome : entry.incomplete ? 'incomplete' : 'running');
    const items = <ol>{group.rows.map((entry, i) => <li key={entry.id}><Time at={entry.at} /><span><code>{entry.tool!.name}</code> · {stateLabel(states[i], confirmed)}<ToolTiming at={entry.at} running={states[i] === 'running' && entry.startObserved !== false} durationMs={entry.tool!.phase === 'ended' ? entry.tool!.durationMs : undefined} />{entry.tool!.phase === 'ended' && !entry.startObserved && ' · start not observed'}</span></li>)}</ol>;
    const running = group.rows.filter(entry => entry.tool?.phase === 'started' && !entry.incomplete && entry.startObserved !== false); const oldest = running.reduce<ActivityEntry | undefined>((oldest, entry) => !oldest || entry.at < oldest.at ? entry : oldest, undefined);
    return <li className="activity-tools" key={group.key}>{flat ? items : <details className="tool-group"><summary data-tool-tone={states.includes('error') ? 'error' : confirmed && oldest ? 'running' : undefined}><ToolGlyph grouped />{group.rows.length} tool {group.rows.length === 1 ? 'call' : 'calls'} <span>{counts(states, confirmed)}{oldest && <ToolTiming at={oldest.at} running oldest={running.length > 1} />}</span></summary>{items}</details>}</li>;
  })}</ol></ToolClock>;
}
