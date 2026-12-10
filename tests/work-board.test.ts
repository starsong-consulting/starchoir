import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { chooseOption } from './conversation-controls.ts';
import { Store } from '../apps/coordinator/src/store.ts';
import { WorkPulse } from '../apps/coordinator/src/work-pulse.ts';
import { ClaudeTaskTracker, nativeTodos } from '../packages/harness-host/native-tasks.ts';
import { buildWorkBoard, boardLayoutForWidth, isSessionUnread, type WorkSession } from '../apps/web/src/work-board.ts';

test('WorkPulse persists todos, records unread turn completions, and reconciles set_focus against live state', () => {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-work-pulse-'));
  const store = new Store(dir);
  try {
    const pulse = new WorkPulse(store);
    const machine = '11111111-1111-4111-8111-111111111111';
    const localId = 'claude:sess-1';
    store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)').run(`${machine}/rt/${localId}`, machine, 'rt', localId, '{}', 1000, 'online');

    // Persist native todos across snapshots
    pulse.saveTodos(machine, localId, [
      { id: 1, subject: 'Inspect store', status: 'completed' },
      { id: 2, subject: 'Add review tracking', status: 'in_progress', activeForm: 'Adding review tracking' },
    ], 1000);
    assert.equal(pulse.todosSnapshot().get(JSON.stringify([machine, localId]))?.length, 2);

    // Turn completion captures assistant excerpt + written file count
    pulse.noteRunStarted(machine, localId);
    pulse.noteWrittenFiles(machine, localId, ['/repo/a.ts', '/repo/b.ts']);
    pulse.noteAssistantMessage(machine, localId, {
      id: '22222222-2222-4222-8222-222222222222',
      kind: 'message', role: 'assistant', state: 'complete', truncated: false,
      text: 'Finished updating [store.ts](file:///repo/store.ts) and tests pass.',
    });
    pulse.observeSummary(machine, localId, {
      localId, cwd: '/repo', state: 'idle', pending: false,
      focus: { state: 'working', item: 'Old working item', later: ['Follow up on benchmarks', 'Clean up dead CSS'], at: 2000 },
    }, true, 2500);

    const review = pulse.reviewsSnapshot().get(JSON.stringify([machine, localId]));
    assert.ok(review);
    assert.equal(review.lastCompletedAt, 2500);
    assert.equal(review.lastReviewedAt, 0);
    assert.equal(review.writtenFiles, 2);
    assert.match(review.lastExcerpt, /Finished updating store\.ts and tests pass\./);

    // Reconciling `working` on an idle session downgrades it to a headline + preserves individual later follow-ups
    const initialSuggestions = pulse.suggestionsSnapshot();
    assert.equal(initialSuggestions.length, 3);
    assert.equal(initialSuggestions.filter(item => item.kind === 'headline').length, 1);
    assert.equal(initialSuggestions.filter(item => item.kind === 'followup').length, 2);

    // Dismissing one follow-up keeps the other alive even when focus re-arrives on heartbeats
    const firstFollowup = initialSuggestions.find(item => item.kind === 'followup')!;
    assert.equal(pulse.dismissSuggestion(firstFollowup.id), true);
    pulse.reconcileFocus(machine, localId, { state: 'working', item: 'Old working item', later: ['Follow up on benchmarks', 'Clean up dead CSS'], at: 2000 }, 'idle');
    const afterDismiss = pulse.suggestionsSnapshot();
    assert.equal(afterDismiss.length, 2);
    assert.ok(!afterDismiss.some(item => item.id === firstFollowup.id));

    // Marking reviewed advances lastReviewedAt monotonically
    const reviewed = pulse.markReviewed(machine, localId, 3000);
    assert.equal(reviewed.lastReviewedAt, 3000);
    assert.equal(reviewed.lastCompletedAt, 2500);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ClaudeTaskTracker and nativeTodos handle TodoWrite, TaskCreate/TaskUpdate, and Antigravity update_steps', () => {
  const agySteps = nativeTodos([
    { title: 'Trace protocol', status: 'done' },
    { title: 'Build UI', status: 'in_progress' },
    { title: 'Verify build', status: 'pending' },
  ]);
  assert.deepEqual(agySteps.map(t => [t.id, t.subject, t.status]), [
    [1, 'Trace protocol', 'completed'],
    [2, 'Build UI', 'in_progress'],
    [3, 'Verify build', 'pending'],
  ]);

  const tracker = new ClaudeTaskTracker();
  tracker.apply('TaskCreate', { subject: 'Write migration', activeForm: 'Writing migration' });
  tracker.apply('TaskCreate', { subject: 'Run tests' });
  const updated = tracker.apply('TaskUpdate', { taskId: '2', status: 'in_progress', addBlockedBy: ['1'] });
  assert.equal(updated?.length, 2);
  assert.equal(updated?.[1].status, 'in_progress');
  assert.deepEqual(updated?.[1].blockedBy, [1]);

  const afterDelete = tracker.apply('TaskUpdate', { taskId: '1', status: 'deleted' });
  assert.equal(afterDelete?.length, 1);
  assert.equal(afterDelete?.[0].subject, 'Run tests');
});

test('buildWorkBoard prioritizes Needs You, merges multi-signal sessions, excludes untracked busy sessions from Needs You, and maps adaptive widths', () => {
  assert.equal(boardLayoutForWidth(1200, 'auto'), 'columns-3');
  assert.equal(boardLayoutForWidth(820, 'auto'), 'columns-2');
  assert.equal(boardLayoutForWidth(540, 'auto'), 'list');
  assert.equal(boardLayoutForWidth(1400, 'list'), 'list');

  const mkSession = (id: string, overrides: Partial<WorkSession> = {}): WorkSession => ({
    id: `m1/r1/${id}`,
    machine: 'm1',
    localId: id,
    status: 'online',
    lastSeen: 10_000,
    orderAt: 10_000,
    controllable: true,
    summary: { localId: id, cwd: '/src/starchoir', name: id, state: 'idle', pending: false },
    ...overrides,
  });

  const waiting = mkSession('s-waiting', {
    summary: { localId: 's-waiting', cwd: '/src/starchoir', name: 'Waiting session', state: 'waiting_for_user', pending: false },
    question: { id: '33333333-3333-4333-8333-333333333333', questions: [{ question: 'Ship now?', header: 'Ship', multiSelect: false, options: [{ label: 'Yes', description: '' }] }] },
    review: { lastCompletedAt: 9000, lastReviewedAt: 1000, lastExcerpt: 'Done earlier' },
  });
  const unread = mkSession('s-unread', {
    review: { lastCompletedAt: 9500, lastReviewedAt: 2000, lastExcerpt: 'All unit tests passed', writtenFiles: 3 },
    todos: [{ id: 1, subject: 'Implement API', status: 'completed' }, { id: 2, subject: 'Verify', status: 'completed' }],
  });
  const busy = mkSession('s-busy', {
    summary: { localId: 's-busy', cwd: '/src/starchoir', name: 'Busy worker', state: 'working', pending: false },
    todos: [{ id: 1, subject: 'Compile', status: 'in_progress', activeForm: 'Compiling bundle' }],
  });
  const goalPaused = mkSession('s-goal', {
    summary: { localId: 's-goal', cwd: '/src/starchoir', name: 'Goal session', state: 'idle', pending: false, goal: { objective: 'Migrate DB', status: 'paused', source: 'user', note: 'Paused at step 2', remaining: 3 } },
  });
  const drafted = mkSession('s-draft', { summary: { localId: 's-draft', cwd: '/src/starchoir', name: 'Drafted session', state: 'idle', pending: false } });

  assert.equal(isSessionUnread(unread), true);
  assert.equal(isSessionUnread(busy), false);

  const board = buildWorkBoard({
    sessions: [drafted, goalPaused, busy, unread, waiting],
    suggestions: [
      { id: 'sug-1', machine: 'm1', localId: 's-unread', kind: 'followup', text: 'Check staging logs', at: 9600 },
      // Suppressed because s-waiting is already in Needs You
      { id: 'sug-2', machine: 'm1', localId: 's-waiting', kind: 'blocker', text: 'Waiting on user', at: 9100 },
    ],
    drafts: [{ version: 1, scope: { machine: 'm1', localId: 's-draft' }, value: { kind: 'composer', text: 'Follow up on PR comments', mode: 'prompt' }, updated: 8000 }],
    wakeups: [{ id: 'w1', machine: 'm1', localId: 's-unread', session: unread.id, dueAt: 20_000, end: false, status: 'waiting', note: 'Check canary', created: 1000, updated: 1000 }],
    activityFor: row => ({ kind: row.summary.state === 'working' ? 'busy' : row.summary.state === 'waiting_for_user' ? 'waiting' : 'idle', label: row.summary.state, hint: '' }),
    sessionName: row => row.summary.name ?? row.localId,
  });

  // Strict priority order: blocked -> review -> goal -> draft; busy is NOT in needsYou
  assert.deepEqual(board.needsYou.map(item => [item.kind, item.session.localId]), [
    ['blocked', 's-waiting'],
    ['review', 's-unread'],
    ['goal', 's-goal'],
    ['draft', 's-draft'],
  ]);
  assert.equal(board.untrackedRunning.length, 1);
  assert.equal(board.untrackedRunning[0].session.localId, 's-busy');
  assert.equal(board.untrackedRunning[0].progress?.activeStep, 'Compiling bundle');
  assert.equal(board.suggestions.length, 1);
  assert.equal(board.suggestions[0].suggestion.id, 'sug-1');
  assert.equal(board.scheduled.length, 1);
});

test('WorkBoard renders Needs You, Suggestions, Scheduled, and dispatches Reviewed and Dismiss actions', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const old = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { WorkBoard } = await import('../apps/web/src/WorkBoard.tsx');
  try {
    const reviewed: string[] = [];
    const dismissed: string[] = [];
    const opened: Array<[string, string]> = [];
    const session: WorkSession = {
      id: 'm1/r1/s1', machine: 'm1', localId: 's1', status: 'online', lastSeen: 10_000, controllable: true,
      summary: { localId: 's1', cwd: '/src/starchoir', name: 'Refactor auth', state: 'idle', pending: false },
      review: { lastCompletedAt: 9500, lastReviewedAt: 1000, lastExcerpt: 'Updated middleware tests', writtenFiles: 2 },
      lifecycle: { detach: false, end: true },
    };
    const ui = render(React.createElement(WorkBoard, {
      sessions: [session],
      suggestions: [{ id: 'sug-a', machine: 'm1', localId: 's1', kind: 'followup', text: 'Verify rate limit edge case', at: 9600 }],
      wakeups: [],
      drafts: [],
      machines: [{ id: 'm1', label: 'workstation' }],
      filters: {},
      onFilters: () => {},
      layoutPref: 'auto',
      now: 12_000,
      stale: false,
      activityFor: () => ({ kind: 'idle', label: 'Idle', hint: '' }),
      sessionName: row => row.summary.name ?? row.localId,
      onOpen: (row, mode) => { opened.push([row.id, mode]); },
      onReviewed: async row => { reviewed.push(row.id); },
      onDoneAndEnd: async () => {},
      onDismissAttention: async () => {},
      onMarkReportSeen: async () => {},
      onResumeGoal: async () => {},
      onDiscardDraft: () => {},
      onQueueSuggestion: async () => {},
      onDismissSuggestion: async id => { dismissed.push(id); },
      onCancelWakeup: async () => {},
    }));

    assert.ok(ui.getByText('Updated middleware tests'));
    assert.ok(ui.getByText('2 files'));
    assert.ok(ui.getByText('Verify rate limit edge case'));

    fireEvent.click(ui.getByRole('button', { name: 'Reviewed' }));
    await waitFor(() => assert.deepEqual(reviewed, ['m1/r1/s1']));

    fireEvent.click(ui.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => assert.deepEqual(dismissed, ['sug-a']));

    fireEvent.click(ui.getByRole('button', { name: 'Split' }));
    assert.deepEqual(opened, [['m1/r1/s1', 'split']]);
    await waitFor(() => assert.equal((ui.getByRole('button', { name: 'Dismiss' }) as HTMLButtonElement).disabled, false));
  } finally {
    await new Promise(resolve => setTimeout(resolve, 25));
    cleanup();
    Object.assign(globalThis, old);
    dom.window.close();
  }
});

test('the Work header shows the open count and sets the layout from a menu; the board links its zones', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const old = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, cleanup } = await import('@testing-library/react');
  const { WorkBoard, WorkBoardHeader } = await import('../apps/web/src/WorkBoard.tsx');
  try {
    const layouts: string[] = [];
    const header = render(React.createElement(WorkBoardHeader, { counts: { needsYou: 3, suggestions: 2, scheduled: 0 }, layoutPref: 'auto', onLayoutPref: value => layouts.push(value) }));
    assert.equal(header.container.querySelector('.pane-heading-meta')?.textContent, '3');
    assert.equal(header.container.querySelector('.work-summary'), null);
    fireEvent.click(header.getByRole('button', { name: 'Board layout' }));
    assert.equal(header.getByRole('menuitemcheckbox', { name: 'Auto' }).getAttribute('aria-checked'), 'true');
    fireEvent.click(header.getByRole('menuitemcheckbox', { name: 'Columns' }));
    assert.deepEqual(layouts, ['columns']);
    cleanup();

    const props = {
      sessions: [], suggestions: [{ id: 'sug', machine: 'm', localId: 's', kind: 'followup' as const, text: 'Check it', at: 1 }], drafts: [], machines: [{ id: 'm', label: 'workstation' }], filters: {}, onFilters: () => {},
      layoutPref: 'auto' as const, now: 2, stale: false, activityFor: () => ({ kind: 'idle', label: 'Idle', hint: '' }), sessionName: (row: { localId: string }) => row.localId,
      onOpen: () => {}, onReviewed: async () => {}, onDoneAndEnd: async () => {}, onDismissAttention: async () => {}, onMarkReportSeen: async () => {}, onResumeGoal: async () => {}, onDiscardDraft: () => {}, onQueueSuggestion: async () => {}, onDismissSuggestion: async () => {}, onCancelWakeup: async () => {},
    };
    const board = render(React.createElement(WorkBoard, props));
    const zone = board.container.querySelector<HTMLElement>('[data-work-zone="suggestions"]')!;
    const scrolled: string[] = []; zone.scrollIntoView = () => { scrolled.push('suggestions'); };
    assert.deepEqual([...board.getByRole('navigation', { name: 'Work summary' }).querySelectorAll('button')].map(button => button.textContent), ['1 follow-up']);
    fireEvent.click(board.getByRole('button', { name: '1 follow-up' }));
    assert.deepEqual(scrolled, ['suggestions']);
    assert.equal(dom.window.document.activeElement, zone.querySelector('h2'));
  } finally { cleanup(); Object.assign(globalThis, old); dom.window.close(); }
});

test('Work filters live in one popover, and active ones show as chips that remove themselves', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const old = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react');
  const { render, fireEvent, cleanup } = await import('@testing-library/react');
  const { WorkBoard } = await import('../apps/web/src/WorkBoard.tsx');
  try {
    const changes: unknown[] = [];
    const props = {
      sessions: [], drafts: [], machines: [{ id: 'a', label: 'workstation' }, { id: 'b', label: 'laptop' }], filters: {}, onFilters: (next: unknown) => { changes.push(next); },
      layoutPref: 'auto' as const, now: 1, stale: false, activityFor: () => ({ kind: 'idle', label: 'Idle', hint: '' }), sessionName: (row: { localId: string }) => row.localId,
      onOpen: () => {}, onReviewed: async () => {}, onDoneAndEnd: async () => {}, onDismissAttention: async () => {}, onMarkReportSeen: async () => {}, onResumeGoal: async () => {}, onDiscardDraft: () => {}, onQueueSuggestion: async () => {}, onDismissSuggestion: async () => {}, onCancelWakeup: async () => {},
    };
    const ui = render(React.createElement(WorkBoard, props));
    assert.equal(ui.queryAllByRole('combobox', { name: 'Filter by machine' }).length, 0);
    fireEvent.click(ui.getByRole('button', { name: 'Filters' }));
    await chooseOption(ui.getByRole('combobox', { name: 'Filter by machine' }), 'b');
    assert.deepEqual(changes, [{ machine: 'b' }]);
    ui.rerender(React.createElement(WorkBoard, { ...props, filters: { machine: 'b' } }));
    fireEvent.click(ui.getByRole('button', { name: 'Remove Machine filter: laptop' }));
    assert.deepEqual(changes.at(-1), { machine: undefined });
    assert.ok(ui.getByRole('button', { name: /Filters/ }).textContent!.includes('1'));
  } finally { cleanup(); Object.assign(globalThis, old); dom.window.close(); }
});
