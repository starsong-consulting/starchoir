import React from 'react';
import { nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';
import type { SessionLabel } from '../../../packages/protocol/src/labels.ts';
import type { ProjectState } from '../../../packages/protocol/src/projects.ts';
import type { Wakeup } from '../../../packages/protocol/src/wakeups.ts';
import type { SessionSuggestion } from '../../../packages/protocol/src/work.ts';
import type { Workspace } from '../../../packages/protocol/src/workspaces.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { Callout, Chip, CommandButton, CommandInput, Count, EmptyState, IconButton, Popover, Select, StatusDot } from './CommandControls.tsx';
import { CommandMenu } from './CommandMenu.tsx';
import type { InputDraft } from './drafts.ts';
import { HarnessMark } from './HarnessMark.tsx';
import { PaneHeading } from './PaneHeading.tsx';
import { LabelPill } from './SessionLabels.tsx';
import { projectOrder, projectPath } from './project-view.ts';
import { setSessionDrag } from './thread-sidebar.ts';
import { WorkspaceNotices } from './WorkspaceTiles.tsx';
import {
  boardLayoutForWidth,
  buildWorkBoard,
  type BoardLayoutPref,
  type NeedsYouItem,
  type TodoProgress,
  type WorkActivity,
  type WorkBoardFilters,
  type WorkSession,
} from './work-board.ts';

const reasonTone: Record<string, 'attention' | 'accent' | 'info' | 'warn'> = { blocked: 'attention', review: 'accent', report: 'info', goal: 'warn', blocker: 'warn' };

function ProjectChip({ project }: { project: { name: string; path: string } }) {
  return <Chip title={`Project: ${project.path}`}><ActionIcon name="projects" /><span className="sr-only">Project: </span>{project.name}</Chip>;
}

const age = (ms: number) => {
  const safe = Math.max(0, ms);
  if (safe < 60_000) return 'just now';
  if (safe < 3_600_000) return `${Math.round(safe / 60_000)}m`;
  if (safe < 86_400_000) return `${Math.round(safe / 3_600_000)}h`;
  return `${Math.round(safe / 86_400_000)}d`;
};

const remaining = (ms: number) => {
  if (ms <= 0) return 'due now';
  const parts: string[] = [];
  let left = ms;
  for (const [unit, span] of [['w', 604_800_000], ['d', 86_400_000], ['h', 3_600_000], ['m', 60_000]] as const) {
    const count = Math.floor(left / span);
    if (count) { parts.push(`${count}${unit}`); left -= count * span; }
  }
  return parts.slice(0, 2).join(' ') || 'under 1m';
};

const repoName = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).at(-1) || cwd;

const LAYOUT_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'list', label: 'List' },
  { value: 'columns', label: 'Columns' },
] as const;

export interface WorkCounts { needsYou: number; suggestions: number; scheduled: number }
type Zone = 'needs' | 'suggestions' | 'scheduled';
/** Scrolls the board to one of its zones and puts keyboard focus on its heading. */
function jumpToZone(zone: Zone) {
  const target = document.querySelector<HTMLElement>(`.work-board [data-work-zone="${zone}"]`);
  target?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  target?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
}

export function WorkBoardHeader({ counts, layoutPref, onLayoutPref, onNewSession }: {
  counts: WorkCounts;
  layoutPref: BoardLayoutPref;
  onLayoutPref: (pref: BoardLayoutPref) => void;
  onNewSession?: () => void;
}) {
  return <PaneHeading
    name="Work"
    icon={<ActionIcon name="open-work" />}
    meta={counts.needsYou > 0 ? <Count tone="accent">{counts.needsYou}</Count> : undefined}
    actions={<>
      <CommandMenu placement="icon" size="sm" align="end" label="Board layout" title="Board layout" sheet triggerContent={<ActionIcon name="more" />}
        groups={[{ label: 'Layout', entries: LAYOUT_OPTIONS.map(option => ({ id: option.value, label: option.label, checked: layoutPref === option.value, run: () => onLayoutPref(option.value) })) }]} />
      {onNewSession && <CommandButton variant="primary" size="sm" onClick={onNewSession}><ActionIcon name="new" /><span className="work-new-label">New session</span></CommandButton>}
    </>}
  />;
}

/** The zones as links into the board, in the board's own row, where there is room for all of them. */
function WorkSummary({ counts }: { counts: WorkCounts }) {
  const zones: { zone: Zone; count: number; label: string; tone: string }[] = [
    { zone: 'needs', count: counts.needsYou, label: 'need you', tone: 'attention' },
    { zone: 'suggestions', count: counts.suggestions, label: counts.suggestions === 1 ? 'follow-up' : 'follow-ups', tone: 'accent' },
    { zone: 'scheduled', count: counts.scheduled, label: 'scheduled', tone: 'info' },
  ];
  const open = zones.filter(item => item.count > 0);
  return <nav className="work-summary" aria-label="Work summary">
    {open.length ? open.map(item => <button key={item.zone} type="button" className="work-summary-chip" data-tone={item.tone} title={`Jump to ${item.label}`} onClick={() => jumpToZone(item.zone)}><strong>{item.count}</strong> {item.label}</button>)
      : <span className="work-summary-clear"><ActionIcon name="check" /> All caught up</span>}
  </nav>;
}

function ProgressStrip({ progress }: { progress: TodoProgress }) {
  return <div className="work-progress" aria-label={`${progress.completed} of ${progress.total} steps done`}>
    <div className="work-progress-track" aria-hidden="true"><div className="work-progress-fill" style={{ width: `${progress.percent}%` }} /></div>
    <span className="work-progress-text">{progress.completed}/{progress.total}{progress.activeStep ? ` · ${progress.activeStep}` : ''}</span>
  </div>;
}

export interface WorkBoardProps<T extends WorkSession> {
  /** Handlers the surrounding view puts on the board, such as the swipe that opens the sidebar on a phone. */
  gestures?: React.HTMLAttributes<HTMLElement>;
  sessions: T[];
  suggestions?: SessionSuggestion[];
  wakeups?: Wakeup[];
  drafts: InputDraft[];
  machines: { id: string; label: string }[];
  workspaces?: Workspace[];
  projectState?: ProjectState;
  labels?: SessionLabel[];
  filters: WorkBoardFilters;
  onFilters: (next: WorkBoardFilters) => void;
  layoutPref: BoardLayoutPref;
  now: number;
  stale: boolean;
  activityFor: (session: T) => WorkActivity;
  sessionName: (session: T) => string;
  isArchived?: (session: T) => boolean;
  onOpen: (session: T, mode: 'open' | 'split') => void;
  onReviewed: (session: T) => Promise<void>;
  onDoneAndEnd: (session: T) => Promise<void>;
  onDismissAttention: (session: T) => Promise<void>;
  onMarkReportSeen: (session: T) => Promise<void>;
  onResumeGoal: (session: T) => Promise<void>;
  onDiscardDraft: (session: T) => void;
  onQueueSuggestion: (session: T, text: string, suggestionId: string) => Promise<void>;
  onDismissSuggestion: (id: string) => Promise<void>;
  onCancelWakeup: (id: string) => Promise<void>;
}

export function WorkBoard<T extends WorkSession>(props: WorkBoardProps<T>) {
  const {
    gestures, sessions, suggestions, wakeups, drafts, machines, workspaces, projectState, labels,
    filters, onFilters, layoutPref, now, stale, activityFor, sessionName, isArchived,
    onOpen, onReviewed, onDoneAndEnd, onDismissAttention, onMarkReportSeen,
    onResumeGoal, onDiscardDraft, onQueueSuggestion, onDismissSuggestion, onCancelWakeup,
  } = props;

  const container = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(() => typeof window === 'undefined' ? 1200 : window.innerWidth);
  const [showRunning, setShowRunning] = React.useState(false);
  const [busyKeys, setBusyKeys] = React.useState<string[]>([]);
  const [error, setError] = React.useState('');

  React.useLayoutEffect(() => {
    const node = container.current;
    if (!node) return;
    const read = () => {
      const next = node.clientWidth || window.innerWidth;
      setWidth(prev => prev === next ? prev : next);
    };
    read();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const layout = boardLayoutForWidth(width, layoutPref);
  const board = React.useMemo(() => buildWorkBoard({
    sessions, suggestions, wakeups, drafts, projectState, labels, filters, activityFor, sessionName, isArchived,
  }), [sessions, suggestions, wakeups, drafts, projectState, labels, filters, activityFor, sessionName, isArchived]);

  const orderedProjects = React.useMemo(() => projectState ? projectOrder(projectState.projects) : [], [projectState]);

  async function runAction(key: string, work: () => Promise<void>) {
    if (busyKeys.includes(key)) return;
    setBusyKeys(prev => [...prev, key]); setError('');
    try { await work(); }
    catch (reason) { setError(reason instanceof Error && reason.message ? reason.message : 'Action could not be completed. Try again.'); }
    finally { setBusyKeys(prev => prev.filter(item => item !== key)); }
  }

  function renderNeedsCard(item: NeedsYouItem<T>) {
    const { session } = item;
    const title = sessionName(session);
    const activity = activityFor(session);
    const canEnd = !stale && session.status === 'online' && session.controllable && !!session.lifecycle?.end && session.summary.state === 'idle' && !session.summary.pending && !session.question;
    const canResumeGoal = !stale && session.status === 'online' && session.controllable && session.summary.state === 'idle' && !session.summary.pending;
    return <li key={item.key} className="work-card" data-kind={item.kind} draggable onDragStart={event => setSessionDrag(event.dataTransfer, session.id)}>
      <div className="work-card-head">
        <button type="button" className="work-card-session" onClick={() => onOpen(session, 'open')}>
          <StatusDot status={activity.kind} label={activity.label} />
          <HarnessMark harness={nativeIdentity(session.localId)?.harness} />
          <span className="work-card-title">{item.parentName ? `${item.parentName} / ` : ''}{title}</span>
        </button>
        <time className="work-card-time" dateTime={new Date(item.at).toISOString()} title={new Date(item.at).toLocaleString(undefined, { hourCycle: 'h23' })}>{age(now - item.at)}</time>
      </div>
      <div className="work-card-meta">
        <Chip tone={reasonTone[item.kind] ?? 'neutral'}>{item.reason}</Chip>
        {item.extraBadges.map(badge => <Chip key={badge}>{badge}</Chip>)}
        {item.writtenFiles ? <Chip>{item.writtenFiles} {item.writtenFiles === 1 ? 'file' : 'files'}</Chip> : null}
        {item.project && <ProjectChip project={item.project} />}
        {item.label && <LabelPill label={item.label} />}
        <span className="work-card-cwd" title={session.summary.cwd}>{repoName(session.summary.cwd)}</span>
      </div>
      {item.excerpt && <p className="work-card-excerpt">{item.excerpt}</p>}
      {item.progress && <ProgressStrip progress={item.progress} />}
      <div className="work-card-actions">
        <CommandButton size="sm" variant="primary" onClick={() => onOpen(session, 'open')}>
          {item.kind === 'blocked' ? 'Open & reply' : item.kind === 'draft' ? 'Open composer' : item.kind === 'report' ? 'Open thread' : 'Open'}
        </CommandButton>
        <CommandButton size="sm" variant="ghost" onClick={() => onOpen(session, 'split')}>Split</CommandButton>
        {item.kind === 'review' && <>
          <CommandButton size="sm" variant="ghost" disabled={busyKeys.includes(`review:${session.id}`) || busyKeys.includes(`end:${session.id}`)} onClick={() => void runAction(`review:${session.id}`, () => onReviewed(session))}>Reviewed</CommandButton>
          {canEnd && <CommandButton size="sm" variant="ghost" disabled={busyKeys.includes(`review:${session.id}`) || busyKeys.includes(`end:${session.id}`)} title="Mark reviewed and end this idle session" onClick={() => void runAction(`end:${session.id}`, () => onDoneAndEnd(session))}>Done &amp; end</CommandButton>}
        </>}
        {item.kind === 'blocked' && session.summary.needsAttention && !session.question && (
          <CommandButton size="sm" variant="ghost" disabled={busyKeys.includes(`attn:${session.id}`) || stale || !session.controllable} onClick={() => void runAction(`attn:${session.id}`, () => onDismissAttention(session))}>Dismiss</CommandButton>
        )}
        {item.kind === 'report' && (
          <CommandButton size="sm" variant="ghost" disabled={busyKeys.includes(`seen:${session.id}`) || stale} onClick={() => void runAction(`seen:${session.id}`, () => onMarkReportSeen(session))}>Mark seen</CommandButton>
        )}
        {item.kind === 'goal' && canResumeGoal && (
          <CommandButton size="sm" variant="ghost" disabled={busyKeys.includes(`goal:${session.id}`)} onClick={() => void runAction(`goal:${session.id}`, () => onResumeGoal(session))}>Resume goal</CommandButton>
        )}
        {item.kind === 'draft' && (
          <CommandButton size="sm" variant="ghost" onClick={() => {
            if ((item.draftText?.length ?? 0) <= 80 || window.confirm(`Discard the unsent draft in ${title}?`)) onDiscardDraft(session);
          }}>Discard</CommandButton>
        )}
      </div>
    </li>;
  }

  const hasFilters = !!(filters.workspaceId || filters.projectId || filters.machine || filters.query);
  const facets: { key: 'workspaceId' | 'projectId' | 'machine'; label: string; value: string }[] = [];
  if (filters.workspaceId) facets.push({ key: 'workspaceId', label: 'Workspace', value: workspaces?.find(space => space.id === filters.workspaceId)?.name ?? filters.workspaceId });
  if (filters.projectId) { const project = projectState?.projects.find(item => item.id === filters.projectId); facets.push({ key: 'projectId', label: 'Project', value: project ? projectPath(project, projectState!.projects).join(' / ') : filters.projectId }); }
  if (filters.machine) facets.push({ key: 'machine', label: 'Machine', value: machines.find(host => host.id === filters.machine)?.label ?? filters.machine });
  const canFilter = (workspaces?.length ?? 0) > 1 || orderedProjects.length > 0 || machines.length > 1;

  return <section {...gestures} ref={container} className="work-board" data-board-layout={layout} aria-label="Work overview">
    <WorkspaceNotices />
    <WorkSummary counts={board.counts} />
    <div className="work-toolbar">
      <div className="work-filters" role="group" aria-label="Filter work items">
        <label className="work-search"><ActionIcon name="search" /><CommandInput type="search" aria-label="Filter work items" placeholder="Filter" value={filters.query ?? ''} onChange={event => onFilters({ ...filters, query: event.target.value })} /></label>
        {canFilter && <Popover label="Filters" trigger={(props, isOpen) => <CommandButton {...props} variant={facets.length ? 'secondary' : 'ghost'} size="sm" aria-pressed={isOpen}><ActionIcon name="filter" />Filters{facets.length > 0 && <Count tone="accent">{facets.length}</Count>}</CommandButton>}>
          {done => <div className="work-filter-menu">
            {workspaces && workspaces.length > 1 && <label>Workspace<Select aria-label="Filter by workspace" value={filters.workspaceId ?? ''} onChange={event => onFilters({ ...filters, workspaceId: event.target.value || undefined })}>
              <option value="">All workspaces</option>
              {workspaces.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
            </Select></label>}
            {orderedProjects.length > 0 && <label>Project<Select aria-label="Filter by project" value={filters.projectId ?? ''} onChange={event => onFilters({ ...filters, projectId: event.target.value || undefined })}>
              <option value="">All projects</option>
              {orderedProjects.map(({ project }) => <option key={project.id} value={project.id}>{projectPath(project, projectState!.projects).join(' / ')}</option>)}
            </Select></label>}
            {machines.length > 1 && <label>Machine<Select aria-label="Filter by machine" value={filters.machine ?? ''} onChange={event => onFilters({ ...filters, machine: event.target.value || undefined })}>
              <option value="">All machines</option>
              {machines.map(host => <option key={host.id} value={host.id}>{host.label}</option>)}
            </Select></label>}
            <CommandButton size="sm" variant="ghost" onClick={done}>Done</CommandButton>
          </div>}
        </Popover>}
        {hasFilters && <CommandButton size="sm" variant="ghost" onClick={() => onFilters({})}>Clear</CommandButton>}
      </div>
      {board.counts.untrackedRunning > 0 && (
        <CommandButton size="sm" variant={showRunning ? 'secondary' : 'ghost'} aria-expanded={showRunning} onClick={() => setShowRunning(value => !value)}>
          <StatusDot status="busy" />
          <span>{board.counts.untrackedRunning} running</span>
        </CommandButton>
      )}
    </div>
    {facets.length > 0 && <ul className="work-filter-chips" aria-label="Active filters">{facets.map(facet => <li key={facet.key}><button type="button" className="work-filter-chip" aria-label={`Remove ${facet.label} filter: ${facet.value}`} onClick={() => onFilters({ ...filters, [facet.key]: undefined })}><span>{facet.label}: {facet.value}</span><ActionIcon name="close" /></button></li>)}</ul>}

    {error && <Callout tone="danger">{error}</Callout>}

    {showRunning && board.untrackedRunning.length > 0 && (
      <section className="work-running-strip" aria-label="Running sessions">
        <header className="work-zone-head">
          <h2>Running now</h2>
          <Count>{board.untrackedRunning.length}</Count>
          <IconButton icon="close" size="sm" label="Hide running sessions" onClick={() => setShowRunning(false)} />
        </header>
        <ul className="work-running-list">
          {board.untrackedRunning.map(({ session, activity, progress, project, label }) => {
            const title = sessionName(session);
            return <li key={session.id} className="work-card work-card-compact" data-kind="running" draggable onDragStart={event => setSessionDrag(event.dataTransfer, session.id)}>
              <div className="work-card-head">
                <button type="button" className="work-card-session" onClick={() => onOpen(session, 'open')}>
                  <StatusDot status={activity.kind} label={activity.label} />
                  <HarnessMark harness={nativeIdentity(session.localId)?.harness} />
                  <span className="work-card-title">{title}</span>
                </button>
                <div className="work-card-inline-actions">
                  <CommandButton size="sm" variant="ghost" onClick={() => onOpen(session, 'split')}>Split</CommandButton>
                </div>
              </div>
              <div className="work-card-meta">
                {project && <ProjectChip project={project} />}
                {label && <LabelPill label={label} />}
                <span className="work-card-cwd" title={session.summary.cwd}>{repoName(session.summary.cwd)}</span>
              </div>
              {progress && <ProgressStrip progress={progress} />}
            </li>;
          })}
        </ul>
      </section>
    )}

    <div className="work-columns">
      <section className="work-zone work-zone-needs" data-work-zone="needs" aria-label="Needs you">
        <header className="work-zone-head">
          <h2 tabIndex={-1}>Needs you</h2>
          {board.counts.needsYou > 0 && <Count tone="accent">{board.counts.needsYou}</Count>}
        </header>
        {board.needsYou.length > 0
          ? <ul className="work-list">{board.needsYou.map(renderNeedsCard)}</ul>
          : <EmptyState icon="check" title="All caught up">Nothing is waiting on you.</EmptyState>}
      </section>

      <section className="work-zone work-zone-suggestions" data-work-zone="suggestions" aria-label="Agent suggestions">
        <header className="work-zone-head">
          <h2 tabIndex={-1}>Suggested follow-ups</h2>
          {board.counts.suggestions > 0 && <Count>{board.counts.suggestions}</Count>}
        </header>
        {board.suggestions.length > 0 ? <ul className="work-list">
          {board.suggestions.map(({ suggestion, session, project, label }) => {
            const title = session ? sessionName(session) : suggestion.localId;
            const canQueue = !!session && !stale && session.status === 'online' && session.controllable;
            return <li key={suggestion.id} className="work-card work-card-suggestion" data-kind={suggestion.kind} draggable={!!session} onDragStart={event => { if (session) setSessionDrag(event.dataTransfer, session.id); }}>
              <div className="work-card-head">
                {session ? <button type="button" className="work-card-session" onClick={() => onOpen(session, 'open')}>
                  <StatusDot status={activityFor(session).kind} label={activityFor(session).label} />
                  <HarnessMark harness={nativeIdentity(session.localId)?.harness} />
                  <span className="work-card-title">{title}</span>
                </button> : <span className="work-card-session"><span className="work-card-title">{title}</span></span>}
                <time className="work-card-time" dateTime={new Date(suggestion.at).toISOString()}>{age(now - suggestion.at)}</time>
              </div>
              <div className="work-card-meta">
                <Chip tone={reasonTone[suggestion.kind] ?? 'neutral'}>{suggestion.kind === 'blocker' ? 'Blocked' : suggestion.kind === 'headline' ? 'Note' : 'Next up'}</Chip>
                {project && <ProjectChip project={project} />}
                {label && <LabelPill label={label} />}
              </div>
              <p className="work-card-excerpt">{suggestion.text}</p>
              <div className="work-card-actions">
                {session && <CommandButton size="sm" variant="ghost" onClick={() => onOpen(session, 'open')}>Open</CommandButton>}
                {session && suggestion.kind !== 'headline' && canQueue && (
                  <CommandButton size="sm" variant="ghost" disabled={busyKeys.includes(`queue:${suggestion.id}`) || busyKeys.includes(`dismiss:${suggestion.id}`)} onClick={() => void runAction(`queue:${suggestion.id}`, () => onQueueSuggestion(session, suggestion.text, suggestion.id))}>Do next</CommandButton>
                )}
                <CommandButton size="sm" variant="ghost" disabled={busyKeys.includes(`queue:${suggestion.id}`) || busyKeys.includes(`dismiss:${suggestion.id}`)} onClick={() => void runAction(`dismiss:${suggestion.id}`, () => onDismissSuggestion(suggestion.id))}>Dismiss</CommandButton>
              </div>
            </li>;
          })}
        </ul> : <EmptyState title="No follow-ups">Agent follow-ups and notes appear here.</EmptyState>}
      </section>

      <section className="work-zone work-zone-scheduled" data-work-zone="scheduled" aria-label="Scheduled wake-ups">
        <header className="work-zone-head">
          <h2 tabIndex={-1}>Scheduled</h2>
          {board.counts.scheduled > 0 && <Count>{board.counts.scheduled}</Count>}
        </header>
        {board.scheduled.length > 0 ? <ul className="work-list">
          {board.scheduled.map(({ wakeup, session, project, label }) => {
            const title = session ? sessionName(session) : wakeup.localId;
            const cancellable = wakeup.status === 'ending' || wakeup.status === 'waiting' || wakeup.status === 'resuming';
            return <li key={wakeup.id} className="work-card work-card-scheduled" data-kind="scheduled">
              <div className="work-card-head">
                {session ? <button type="button" className="work-card-session" onClick={() => onOpen(session, 'open')}>
                  <HarnessMark harness={nativeIdentity(session.localId)?.harness} />
                  <span className="work-card-title">{title}</span>
                </button> : <span className="work-card-session"><span className="work-card-title">{title}</span></span>}
                <time className="work-card-time" dateTime={new Date(wakeup.dueAt).toISOString()} title={new Date(wakeup.dueAt).toLocaleString(undefined, { hourCycle: 'h23' })}>in {remaining(wakeup.dueAt - now)}</time>
              </div>
              <div className="work-card-meta">
                <Chip>{wakeup.status}</Chip>
                {wakeup.repeat && <Chip>every {remaining(wakeup.repeat.everyMs)}</Chip>}
                {project && <ProjectChip project={project} />}
                {label && <LabelPill label={label} />}
              </div>
              {wakeup.note && <p className="work-card-excerpt">{wakeup.note}</p>}
              <div className="work-card-actions">
                {session && <CommandButton size="sm" variant="ghost" onClick={() => onOpen(session, 'open')}>Open</CommandButton>}
                {cancellable && <CommandButton size="sm" variant="ghost" disabled={busyKeys.includes(`wake:${wakeup.id}`) || stale} onClick={() => void runAction(`wake:${wakeup.id}`, () => onCancelWakeup(wakeup.id))}>Cancel</CommandButton>}
              </div>
            </li>;
          })}
        </ul> : <EmptyState title="Nothing scheduled">Scheduled wake-ups appear here.</EmptyState>}
      </section>
    </div>
  </section>;
}
