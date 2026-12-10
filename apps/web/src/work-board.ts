import { conversationKey } from './conversation-key.ts';
import type { SessionFocus } from '../../../packages/protocol/src/focus.ts';
import type { QuestionRequest, Summary, TodoTask } from '../../../packages/protocol/src/index.ts';
import type { SessionLabel } from '../../../packages/protocol/src/labels.ts';
import type { ProjectState } from '../../../packages/protocol/src/projects.ts';
import type { ThreadInfo } from '../../../packages/protocol/src/threads.ts';
import type { Wakeup } from '../../../packages/protocol/src/wakeups.ts';
import type { SessionReviewState, SessionSuggestion } from '../../../packages/protocol/src/work.ts';
import { DEFAULT_WORKSPACE } from '../../../packages/protocol/src/workspaces.ts';
import type { InputDraft } from './drafts.ts';
import { projectPath } from './project-view.ts';

export const WORK_BOARD_VIEW_ID = 'work-board';
export const WORK_BOARD_LAYOUT_KEY = 'starchoir.work-board.layout.v1';

export type BoardLayoutPref = 'auto' | 'list' | 'columns';
export type BoardLayoutMode = 'columns-3' | 'columns-2' | 'list';

export function readBoardLayoutPref(): BoardLayoutPref {
  try {
    const raw = window.localStorage.getItem(WORK_BOARD_LAYOUT_KEY);
    return raw === 'list' || raw === 'columns' || raw === 'auto' ? raw : 'auto';
  } catch {
    return 'auto';
  }
}

export function writeBoardLayoutPref(value: BoardLayoutPref) {
  try { window.localStorage.setItem(WORK_BOARD_LAYOUT_KEY, value); } catch { /* Storage is optional. */ }
}

export function boardLayoutForWidth(width: number, pref: BoardLayoutPref): BoardLayoutMode {
  if (pref === 'list') return 'list';
  if (pref === 'columns') return width >= 1040 ? 'columns-3' : width >= 620 ? 'columns-2' : 'list';
  return width >= 1040 ? 'columns-3' : width >= 720 ? 'columns-2' : 'list';
}

export interface WorkSession {
  id: string;
  machine: string;
  localId: string;
  status: string;
  lastSeen: number;
  orderAt?: number;
  controllable: boolean;
  resumable?: boolean;
  workspaceId?: string;
  labelId?: string;
  summary: Summary;
  question?: QuestionRequest;
  todos?: TodoTask[];
  review?: SessionReviewState;
  thread?: ThreadInfo;
  lifecycle?: { detach: boolean; end: boolean; newSession?: boolean; restart?: boolean; compact?: boolean };
}

export interface WorkActivity {
  kind: string;
  label: string;
  hint: string;
}

export interface TodoProgress {
  completed: number;
  total: number;
  percent: number;
  activeStep?: string;
}

export function todoProgress(todos: TodoTask[] | undefined): TodoProgress | undefined {
  if (!todos?.length) return undefined;
  const completed = todos.filter(task => task.status === 'completed').length;
  const active = todos.find(task => task.status === 'in_progress') ?? todos.find(task => task.status === 'pending');
  return {
    completed,
    total: todos.length,
    percent: Math.round((completed / todos.length) * 100),
    activeStep: active ? (active.activeForm || active.subject) : undefined,
  };
}

/** True when the session finished an assistant turn after the operator's last review and is currently idle. */
export function isSessionUnread(session: Pick<WorkSession, 'review' | 'summary'>): boolean {
  const review = session.review;
  return !!review && review.lastCompletedAt > review.lastReviewedAt && session.summary.state === 'idle' && !session.summary.pending;
}

export type NeedsYouKind = 'blocked' | 'review' | 'report' | 'goal' | 'draft';

export interface NeedsYouItem<T extends WorkSession = WorkSession> {
  key: string;
  kind: NeedsYouKind;
  priority: number;
  session: T;
  at: number;
  reason: string;
  excerpt: string;
  writtenFiles?: number;
  progress?: TodoProgress;
  project?: { id: string; name: string; path: string };
  label?: SessionLabel;
  parentName?: string;
  extraBadges: string[];
  draftText?: string;
}

export interface WorkSuggestionItem<T extends WorkSession = WorkSession> {
  suggestion: SessionSuggestion;
  session?: T;
  project?: { id: string; name: string; path: string };
  label?: SessionLabel;
}

export interface WorkWakeupItem<T extends WorkSession = WorkSession> {
  wakeup: Wakeup;
  session?: T;
  project?: { id: string; name: string; path: string };
  label?: SessionLabel;
}

export interface WorkRunningItem<T extends WorkSession = WorkSession> {
  session: T;
  activity: WorkActivity;
  progress?: TodoProgress;
  project?: { id: string; name: string; path: string };
  label?: SessionLabel;
}

export interface WorkBoardFilters {
  workspaceId?: string;
  projectId?: string;
  machine?: string;
  query?: string;
}

const convKey = conversationKey;

function dedupeConversations<T extends WorkSession>(sessions: T[]): T[] {
  const byConv = new Map<string, T>();
  for (const row of sessions) {
    const key = convKey(row);
    const prev = byConv.get(key);
    if (!prev) { byConv.set(key, row); continue; }
    const onlineDiff = Number(row.status === 'online') - Number(prev.status === 'online');
    if (onlineDiff > 0 || (onlineDiff === 0 && row.lastSeen > prev.lastSeen)) byConv.set(key, row);
  }
  return [...byConv.values()];
}

function legacyFocusSuggestions(sessions: WorkSession[]): SessionSuggestion[] {
  const result: SessionSuggestion[] = [];
  for (const row of sessions) {
    const focus: SessionFocus | undefined = row.summary.focus;
    if (!focus || focus.state === 'idle') continue;
    const add = (kind: SessionSuggestion['kind'], text: string | undefined, suffix: string) => {
      const clean = text?.trim();
      if (!clean) return;
      result.push({ id: `legacy:${row.machine}:${row.localId}:${suffix}`, machine: row.machine, localId: row.localId, kind, text: clean, at: focus.at });
    };
    if (focus.state === 'working' && row.summary.state !== 'working' && row.summary.state !== 'compacting') add('headline', focus.item, 'headline');
    else if (focus.state === 'waiting_user' || focus.state === 'waiting_external') add('blocker', focus.item, 'blocker');
    else if (focus.state === 'next') add('followup', focus.item, 'next');
    (focus.later ?? []).forEach((item, index) => add('followup', item, `later:${index}`));
  }
  return result;
}

export function buildWorkBoard<T extends WorkSession>(options: {
  sessions: T[];
  suggestions?: SessionSuggestion[];
  wakeups?: Wakeup[];
  drafts?: InputDraft[];
  projectState?: ProjectState;
  labels?: SessionLabel[];
  filters?: WorkBoardFilters;
  activityFor: (session: T) => WorkActivity;
  sessionName: (session: T) => string;
  isArchived?: (session: T) => boolean;
}) {
  const { sessions, wakeups = [], drafts = [], projectState, labels = [], filters = {}, activityFor, sessionName, isArchived } = options;
  const conversations = dedupeConversations(sessions);
  const byConv = new Map(conversations.map(row => [convKey(row), row]));
  const projectsById = new Map((projectState?.projects ?? []).map(p => [p.id, p]));
  const projectByConv = new Map((projectState?.assignments ?? []).map(a => [convKey(a), a.projectId]));
  const labelsById = new Map(labels.map(label => [label.id, label]));
  const query = filters.query?.trim().toLowerCase() ?? '';

  const projectOf = (scope: { machine: string; localId: string }) => {
    const id = projectByConv.get(convKey(scope));
    const project = id ? projectsById.get(id) : undefined;
    return project && projectState ? { id: project.id, name: project.name, path: projectPath(project, projectState.projects).join(' / ') } : undefined;
  };
  const labelOf = (row?: T) => row?.labelId ? labelsById.get(row.labelId) : undefined;

  const matchesFilters = (row: T | undefined, scope: { machine: string; localId: string }, extraText = '') => {
    if (filters.machine && scope.machine !== filters.machine) return false;
    if (filters.workspaceId && ((row?.workspaceId ?? DEFAULT_WORKSPACE) !== filters.workspaceId)) return false;
    const project = projectOf(scope);
    if (filters.projectId && project?.id !== filters.projectId) return false;
    if (!query) return true;
    const hay = [row ? sessionName(row) : scope.localId, row?.summary.cwd ?? '', project?.path ?? '', labelOf(row)?.name ?? '', extraText].join(' ').toLowerCase();
    return hay.includes(query);
  };

  // Composer drafts indexed by conversation lineage (non-empty text only).
  const composerDrafts = new Map<string, { text: string; updated: number }>();
  for (const entry of drafts) {
    if (entry.value.kind !== 'composer') continue;
    const text = entry.value.text.trim();
    if (!text) continue;
    const key = convKey(entry.scope);
    const prev = composerDrafts.get(key);
    if (!prev || entry.updated > prev.updated) composerDrafts.set(key, { text, updated: entry.updated });
  }

  const needsYou: NeedsYouItem<T>[] = [];
  const untrackedRunning: WorkRunningItem<T>[] = [];
  const inNeedsYou = new Set<string>();

  for (const row of conversations) {
    const key = convKey(row);
    const archived = !!row.thread?.archived || !!isArchived?.(row);
    const activity = activityFor(row);
    const project = projectOf(row);
    const label = labelOf(row);
    const progress = todoProgress(row.todos);
    const draft = composerDrafts.get(key);

    const isWaiting = row.status === 'online' && (!!row.question || row.summary.state === 'waiting_for_user' || !!row.summary.needsAttention || (!!row.summary.terminalUi && row.summary.terminalUi.kind !== 'custom'));
    const hasProviderError = row.status === 'online' && !!row.summary.providerIssue && activity.kind !== 'busy';
    const isBlocked = isWaiting || hasProviderError;
    const isUnread = !archived && isSessionUnread(row);
    const hasUnseenReport = !archived && !!row.thread?.report && !row.thread.report.seen;
    const goalPausedOrBlocked = !archived && !!row.summary.goal && (row.summary.goal.status === 'paused' || row.summary.goal.status === 'blocked');
    const hasDraft = !archived && !!draft;

    const candidates: Array<{ kind: NeedsYouKind; priority: number; reason: string; excerpt: string; at: number; writtenFiles?: number; parentName?: string; draftText?: string }> = [];

    if (isBlocked) {
      const reason = row.question?.native ? 'Approval needed'
        : row.question ? 'Question waiting'
        : row.summary.needsAttention ? 'Needs attention'
        : row.summary.providerIssue ? 'Provider issue'
        : 'Waiting for input';
      const excerpt = row.question?.questions[0]?.question
        ?? (row.summary.providerIssue ? (row.summary.providerIssue.detail || row.summary.providerIssue.kind.replaceAll('_', ' ')) : '')
        ?? (row.summary.needsAttention ? 'The agent flagged this session for your attention.' : 'Open the session to respond.');
      candidates.push({ kind: 'blocked', priority: 1, reason, excerpt, at: row.orderAt ?? row.lastSeen });
    }
    if (isUnread && row.review) {
      candidates.push({
        kind: 'review',
        priority: 2,
        reason: 'Ready for review',
        excerpt: row.review.lastExcerpt || progress?.activeStep || 'Finished its last turn.',
        at: row.review.lastCompletedAt,
        writtenFiles: row.review.writtenFiles,
      });
    }
    if (hasUnseenReport && row.thread?.report) {
      const parent = row.thread.parent ? byConv.get(convKey(row.thread.parent)) : undefined;
      candidates.push({
        kind: 'report',
        priority: 3,
        reason: 'Thread report',
        excerpt: row.thread.report.excerpt,
        at: row.thread.report.at,
        parentName: parent ? sessionName(parent) : undefined,
      });
    }
    if (goalPausedOrBlocked && row.summary.goal) {
      candidates.push({
        kind: 'goal',
        priority: 4,
        reason: row.summary.goal.status === 'blocked' ? 'Goal blocked' : 'Goal paused',
        excerpt: row.summary.goal.note || row.summary.goal.objective,
        at: row.orderAt ?? row.lastSeen,
      });
    }
    if (hasDraft && draft) {
      candidates.push({
        kind: 'draft',
        priority: 5,
        reason: 'Unsent draft',
        excerpt: draft.text.replace(/\s+/g, ' ').slice(0, 180),
        at: draft.updated,
        draftText: draft.text,
      });
    }

    if (candidates.length) {
      const [primary, ...rest] = candidates;
      if (matchesFilters(row, row, `${primary.reason} ${primary.excerpt}`)) {
        inNeedsYou.add(key);
        needsYou.push({
          key: `${primary.kind}:${row.id}`,
          kind: primary.kind,
          priority: primary.priority,
          session: row,
          at: primary.at,
          reason: primary.reason,
          excerpt: primary.excerpt,
          writtenFiles: primary.writtenFiles,
          progress,
          project,
          label,
          parentName: primary.parentName,
          extraBadges: rest.map(item => item.reason),
          draftText: primary.draftText,
        });
      }
      continue;
    }

    const isRunning = row.status === 'online' && (activity.kind === 'busy' || activity.kind === 'compacting' || activity.kind === 'background-wait' || activity.kind === 'background');
    if (isRunning && !archived && matchesFilters(row, row, progress?.activeStep ?? '')) {
      untrackedRunning.push({ session: row, activity, progress, project, label });
    }
  }

  needsYou.sort((a, b) => a.priority - b.priority || a.at - b.at);
  untrackedRunning.sort((a, b) => (b.session.orderAt ?? b.session.lastSeen) - (a.session.orderAt ?? a.session.lastSeen));

  const rawSuggestions = options.suggestions !== undefined ? options.suggestions : legacyFocusSuggestions(conversations);
  const suggestions: WorkSuggestionItem<T>[] = [];
  for (const suggestion of rawSuggestions) {
    const row = byConv.get(convKey(suggestion));
    if (row && (row.thread?.archived || isArchived?.(row))) continue;
    // Do not repeat a blocker suggestion if the session is already actively waiting in Needs You.
    if (suggestion.kind === 'blocker' && row && inNeedsYou.has(convKey(row))) continue;
    if (!matchesFilters(row, suggestion, suggestion.text)) continue;
    suggestions.push({ suggestion, session: row, project: projectOf(suggestion), label: labelOf(row) });
  }
  suggestions.sort((a, b) => {
    const rank = (k: SessionSuggestion['kind']) => k === 'blocker' ? 0 : k === 'followup' ? 1 : 2;
    return rank(a.suggestion.kind) - rank(b.suggestion.kind) || a.suggestion.at - b.suggestion.at;
  });

  const scheduled: WorkWakeupItem<T>[] = wakeups
    .map(wakeup => {
      const row = byConv.get(convKey(wakeup));
      return { wakeup, session: row, project: projectOf(wakeup), label: labelOf(row) };
    })
    .filter(item => matchesFilters(item.session, item.wakeup, item.wakeup.note ?? ''))
    .sort((a, b) => a.wakeup.dueAt - b.wakeup.dueAt);

  return {
    needsYou,
    suggestions,
    scheduled,
    untrackedRunning,
    counts: {
      needsYou: needsYou.length,
      suggestions: suggestions.length,
      scheduled: scheduled.length,
      untrackedRunning: untrackedRunning.length,
    },
  };
}
