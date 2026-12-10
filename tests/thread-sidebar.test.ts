import './dom-safety.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { threadFamilies, type ThreadSession } from '../apps/web/src/threads.ts';
import { canMoveUnder, familyRows } from '../apps/web/src/thread-sidebar.ts';
import { ANNOUNCE_INTERVAL_MS, announceThrottle, dueAnnouncements, threadAnnouncements, type ThreadAnnounceState } from '../apps/web/src/thread-announce.ts';
import { laneFocusTarget, laneRegions } from '../apps/web/src/useSessionKeyboard.ts';

let clock = 0;
function row(name: string, parent?: string, extra: Partial<ThreadSession> & { archived?: boolean; report?: boolean } = {}): ThreadSession {
  const { archived = false, report, ...rest } = extra;
  return { id: `m/run-${name}/${name}`, machine: 'm', localId: name, status: 'online', controllable: true, lastSeen: 1, summary: { name, cwd: '/work' },
    ...(parent ? { thread: { parent: { machine: 'm', localId: parent }, creator: 'operator' as const, archived, createdAt: ++clock, ...(report === undefined ? {} : { report: { id: `r-${name}`, at: 1, excerpt: '', seen: !report } }) } } : {}), ...rest };
}
const shape = (rows: ReturnType<typeof familyRows<ThreadSession>>) => rows.map(item => `${item.muted ? '(' : ''}${item.root.localId}${item.muted ? ')' : ''}${item.children.length ? `[${item.children.map(child => `${child.prefix ? `${child.prefix} / ` : ''}${child.session.localId}`).join(', ')}]` : ''}`);

test('sidebar families nest threads under their root at the first listed member', () => {
  const root = row('root'), other = row('other'), first = row('first', 'root'), second = row('second', 'root'), deep = row('deep', 'first'), orphan = row('orphan', 'gone');
  const hidden = row('hidden', 'root', { archived: true, status: 'offline' }), resumed = row('resumed', 'root', { archived: true });
  const all = [root, other, first, second, deep, orphan, hidden, resumed]; const families = threadFamilies(all);
  // Recent order: the newest activity is a deep thread, so its family leads.
  const rows = familyRows([deep, other, hidden, second, root, orphan, first, resumed], families);
  assert.deepEqual(shape(rows), ['root[first, second, first / deep, resumed]', 'other', 'orphan']);
  assert.deepEqual(rows[0].threads.map(item => item.localId), ['first', 'second', 'deep', 'resumed']);
  // Filters matched one thread only: the root stays as muted context and lists just that thread.
  const filtered = familyRows([other, second], families);
  assert.deepEqual(shape(filtered), ['other', '(root)[second]']);
  assert.equal(filtered[1].threads.length, 4);
  assert.deepEqual(shape(familyRows([hidden], families)), []);
});

test('a session cannot move under itself, its descendants, an archived thread or its current parent', () => {
  const root = row('root'), child = row('child', 'root'), grandchild = row('grandchild', 'child'), other = row('other'), archived = row('archived', 'other', { archived: true, status: 'offline' });
  const families = threadFamilies([root, child, grandchild, other, archived]);
  const targets = (moved: ThreadSession) => [root, child, grandchild, other, archived].filter(target => canMoveUnder(families, moved, target)).map(target => target.localId);
  assert.deepEqual(targets(child), ['other']);
  assert.deepEqual(targets(root), ['other']);
  assert.deepEqual(targets(grandchild), ['root', 'other']);
  assert.deepEqual(targets(other), ['root', 'child', 'grandchild']);
});

test('thread announcements follow state changes of threads that are not visible', () => {
  const state = (kind: string, extra: Partial<ThreadAnnounceState> = {}): ThreadAnnounceState => ({ title: 'Upload test', kind, visible: false, creator: 'operator', createdAt: 0, ...extra });
  const say = (before: ThreadAnnounceState | undefined, after: ThreadAnnounceState, now = 100_000) => threadAnnouncements(new Map(before ? [['t', before]] : []), new Map([['t', after]]), now).map(item => item.text);
  assert.deepEqual(threadAnnouncements(undefined, new Map([['t', state('waiting', { creator: 'agent', createdAt: 99_000 })]]), 100_000), []);
  assert.deepEqual(say(state('busy'), state('waiting')), ['Thread Upload test is waiting for input.']);
  assert.deepEqual(say(state('busy'), state('idle')), ['Thread Upload test finished.']);
  assert.deepEqual(say(state('busy'), state('idle', { report: 'r1' })), ['Thread Upload test sent a report.']);
  assert.deepEqual(say(state('idle', { report: 'r1' }), state('idle', { report: 'r1' })), []);
  assert.deepEqual(say(state('busy'), state('provider-error')), ['Thread Upload test stopped with an error.']);
  assert.deepEqual(say(state('limited'), state('provider-error')), []);
  assert.deepEqual(say(state('idle'), state('busy')), []);
  assert.deepEqual(say(state('busy'), state('waiting', { visible: true })), []);
  assert.deepEqual(say(undefined, state('busy', { creator: 'agent', createdAt: 99_000 })), ['Thread Upload test started.']);
  assert.deepEqual(say(undefined, state('busy', { creator: 'agent', createdAt: 1 })), []);
  assert.deepEqual(say(undefined, state('busy', { createdAt: 99_000 })), []);
});

test('a thread is announced at most once per interval and the latest queued change wins', () => {
  const throttle = announceThrottle();
  assert.deepEqual(dueAnnouncements(throttle, [{ id: 'a', text: 'a1' }, { id: 'b', text: 'b1' }], 1000), { texts: ['a1', 'b1'], next: undefined });
  assert.deepEqual(dueAnnouncements(throttle, [{ id: 'a', text: 'a2' }], 3000), { texts: [], next: 1000 + ANNOUNCE_INTERVAL_MS });
  assert.deepEqual(dueAnnouncements(throttle, [{ id: 'a', text: 'a3' }, { id: 'c', text: 'c1' }], 5000), { texts: ['c1'], next: 1000 + ANNOUNCE_INTERVAL_MS });
  assert.deepEqual(dueAnnouncements(throttle, [], 1000 + ANNOUNCE_INTERVAL_MS), { texts: ['a3'], next: undefined });
  assert.deepEqual(dueAnnouncements(throttle, [], 60_000), { texts: [], next: undefined });
});

test('F6 cycles the sidebar, the visible lanes and a docked preview', () => {
  const dom = new JSDOM(`<a id="skip" href="#workspace">Skip</a><aside id="session-sidebar"><span>Sessions</span><button id="side" hidden>x</button><input id="filter"></aside>
    <div class="preview-workspace"><main id="workspace" class="lane"><a id="dock" href="/s">Dock</a><textarea></textarea></main>
    <section class="thread-lane lane" id="thread"><button id="tab" tabindex="-1">Tab</button><button id="lane-action">New</button></section>
    <div class="preview-windows"><section class="file-preview docked"><button id="preview">Close</button></section></div></div>`);
  const doc = dom.window.document; const ids = () => laneRegions(doc).map(region => region.id || region.className);
  const press = (direction: -1 | 1) => { const next = laneFocusTarget(doc, direction)!; if (next.tabIndex < 0) next.tabIndex = -1; next.focus(); return next.id || next.className; };
  assert.deepEqual(ids(), ['session-sidebar', 'workspace', 'thread', 'preview-windows']);
  assert.deepEqual([press(1), press(1), press(1), press(1), press(1)], ['filter', 'dock', 'lane-action', 'preview', 'filter']);
  assert.deepEqual([press(-1), press(-1)], ['preview', 'lane-action']);
  doc.getElementById('thread')!.style.visibility = 'hidden'; doc.querySelector('.file-preview')!.classList.add('minimized');
  assert.deepEqual(ids(), ['session-sidebar', 'workspace']);
  doc.getElementById('skip')!.focus();
  assert.equal(press(-1), 'dock');
  doc.getElementById('workspace')!.replaceChildren();
  doc.getElementById('filter')!.focus();
  assert.equal(laneFocusTarget(doc, 1)!.id, 'workspace');
  dom.window.close();
});

test('dragging a pinned row onto another pinned row places it before or after by pointer half; other drops still reparent', async () => {
  const { sessionDragProps } = await import('../apps/web/src/ThreadSidebar.tsx');
  const { SESSION_DRAG } = await import('../apps/web/src/thread-sidebar.ts');
  const saved = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { matchMedia: () => ({ matches: true }) };
  try {
    const placed: Array<[string, boolean]> = [], moved: Array<[string, string | null]> = [];
    const props = (id: string, pinned: boolean) => sessionDragProps({ id, title: id, thread: false, accepts: () => true, move: (child, parent) => moved.push([child, parent]),
      ...(pinned ? { reorder: { accepts: (dragged: string) => dragged !== 'loose', place: (dragged: string, before: boolean) => placed.push([dragged, before]) } } : {}) });
    const event = (clientY: number) => ({ clientY, dataTransfer: { types: [SESSION_DRAG], setData() {}, effectAllowed: '', dropEffect: '' }, currentTarget: { dataset: {} as Record<string, string>, getBoundingClientRect: () => ({ top: 0, height: 20 }) }, preventDefault() {} }) as never;
    const drag = async (id: string) => { props(id, true).onDragStart!(event(0)); await new Promise(resolve => setTimeout(resolve)); };
    await drag('a');
    const over = event(15); props('b', true).onDragOver!(over);
    assert.equal((over as { currentTarget: { dataset: Record<string, string> } }).currentTarget.dataset.dropZone, 'after');
    props('b', true).onDrop!(event(5));
    await drag('loose');
    props('b', true).onDrop!(event(5));
    assert.deepEqual(placed, [['a', true]]);
    assert.deepEqual(moved, [['loose', 'b']]);
  } finally { (globalThis as { window?: unknown }).window = saved; }
});
