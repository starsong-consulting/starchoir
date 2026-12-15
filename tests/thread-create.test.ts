import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import type { ContentEntry, ContentRow, LiveContent } from '../packages/protocol/src/index.ts';
import type { ThreadCreate } from '../packages/protocol/src/threads.ts';
import { parseThreadCommand } from '../apps/web/src/SlashCommands.tsx';
import { forkAvailable, threadRequest, type ThreadParent } from '../apps/web/src/ThreadCreate.tsx';
import { threadRelation, threadRowLabel, type ThreadMarker, type ThreadSource } from '../apps/web/src/thread-actions.tsx';

type Message = Extract<ContentRow, { kind: 'message' }>;
const id = '6f0c1a52-5d0e-4a3b-9c58-2f6f6c1f7a10';
const parent: ThreadParent = { session: 'parent-session', harness: 'pi', model: 'anthropic/claude', branchSessions: true };
const source: ThreadSource = { target: 'entry-1', marker: 'entry-1', text: 'Why does the upload test fail\nonly on CI? '.repeat(4) };
const values = { id, title: '', mode: 'fork' as const, brief: '', harness: 'pi' as const, model: '' };
const noCatalog = async () => ({});

async function dom<T>(run: (window: JSDOM['window']) => Promise<T>) {
  const jsdom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: jsdom.window, document: jsdom.window.document, HTMLElement: jsdom.window.HTMLElement });
  const { cleanup } = await import('@testing-library/react');
  try { return await run(jsdom.window); }
  finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); jsdom.window.close(); Object.assign(globalThis, original); }
}

test('/thread is parsed with an optional brief and nothing else is taken for it', () => {
  assert.equal(parseThreadCommand('/thread'), '');
  assert.equal(parseThreadCommand('  /thread   Check the flaky upload test\nand report back  '), 'Check the flaky upload test\nand report back');
  for (const text of ['/threads', '/threading now', 'see /thread', '/Thread x', '/thread-x', '']) assert.equal(parseThreadCommand(text), undefined);
});

test('fork needs branch support and a tree entry in the same harness; any other harness takes it over through the handoff', () => {
  assert.equal(forkAvailable(parent, { source }, 'pi'), true);
  assert.equal(forkAvailable(parent, {}, 'pi'), true);
  assert.equal(forkAvailable({ ...parent, branchSessions: false }, { source }, 'pi'), false);
  assert.equal(forkAvailable({ ...parent, branchSessions: false }, { source }, 'claude'), true);
  assert.equal(forkAvailable({ ...parent, branchSessions: false }, { source: { marker: 'row-1', text: 'x' } }, 'codex'), true);
  assert.equal(forkAvailable(parent, { source: { marker: 'row-1', text: 'x' } }, 'pi'), false);

  const fork = threadRequest(parent, { source }, values)!;
  assert.deepEqual(fork, { id, session: 'parent-session', mode: 'fork', title: 'Why does the upload test fail only on CI? Why does the uploa', at: 'entry-1', marker: 'entry-1' });
  assert.equal(fork.title!.length, 60);
  assert.deepEqual(threadRequest(parent, { source }, { ...values, title: ' Flaky upload ', brief: ' Start with the logs. ' }),
    { id, session: 'parent-session', mode: 'fork', title: 'Flaky upload', at: 'entry-1', marker: 'entry-1', brief: 'Start with the logs.' });
  // Without a message the fork starts at the latest entry: no target, the latest row carries the marker and title.
  assert.deepEqual(threadRequest(parent, { latest: { marker: 'row-9', text: 'Done.' } }, values), { id, session: 'parent-session', mode: 'fork', title: 'Done.', marker: 'row-9' });

  assert.equal(threadRequest(parent, { source }, { ...values, mode: 'brief' }), undefined);
  assert.equal(threadRequest(parent, { source }, { ...values, mode: 'brief', brief: '   ' }), undefined);
  assert.deepEqual(threadRequest(parent, { source }, { ...values, mode: 'brief', brief: 'Check the CI logs', model: 'openai/gpt' }),
    { id, session: 'parent-session', mode: 'brief', title: 'Check the CI logs', marker: 'entry-1', brief: 'Check the CI logs', model: 'openai/gpt' });
  assert.deepEqual(threadRequest(parent, { source }, { ...values, harness: 'codex' }), { id, session: 'parent-session', mode: 'fork', title: 'Why does the upload test fail only on CI? Why does the uploa', at: 'entry-1', marker: 'entry-1', harness: 'codex' });
  assert.deepEqual(threadRequest(parent, { source }, { ...values, harness: 'claude', brief: 'Review it' }),
    { id, session: 'parent-session', mode: 'fork', title: 'Why does the upload test fail only on CI? Why does the uploa', at: 'entry-1', marker: 'entry-1', brief: 'Review it', harness: 'claude' });
  // A Claude parent forks into Claude through its own branch support, not the handoff.
  const claude = { ...parent, harness: 'claude' as const, branchSessions: false };
  assert.equal(forkAvailable(claude, { source }, 'claude'), false); assert.equal(forkAvailable(claude, { source }, 'pi'), true);
});

test('thread provenance is read defensively and labels reports, parent and thread messages', () => {
  assert.equal(threadRelation(undefined), undefined);
  assert.equal(threadRelation({ source: 'coordinator' }), undefined);
  assert.equal(threadRelation({ thread: { relation: 'cousin' } }), undefined);
  assert.deepEqual(threadRelation({ thread: { relation: 'child', report: true, title: 'Flaky upload test', extra: 1 } }), { relation: 'child', report: true, title: 'Flaky upload test' });
  assert.deepEqual(threadRowLabel({ relation: 'child', report: true, title: 'Flaky upload test' }, 'worker'), { label: 'Report', name: 'Flaky upload test' });
  assert.deepEqual(threadRowLabel({ relation: 'parent', title: 'Main' }, 'Main session'), { label: 'From parent', name: 'Main session' });
  assert.deepEqual(threadRowLabel({ relation: 'sibling' }, 'Other thread'), { label: 'From thread', name: 'Other thread' });
});

test('the form disables fork without branch support, requires a brief, submits the request and reports a failed start', async () => {
  await dom(async () => {
    const React = await import('react'); const { render, fireEvent, waitFor } = await import('@testing-library/react');
    const { ThreadCreateDialog } = await import('../apps/web/src/ThreadCreate.tsx');
    const sent: ThreadCreate[] = []; let closed = 0; let fail = true;
    const submit = async (request: ThreadCreate) => { sent.push(request); if (fail) throw new Error('rejected'); };
    const ui = render(React.createElement(ThreadCreateDialog, { parent: { ...parent, branchSessions: false }, request: { source }, harnesses: ['pi', 'claude'], api: noCatalog, submit, onClose: () => { closed++; } }));
    assert.ok(ui.getByRole('dialog', { name: 'New thread' }));
    const fork = ui.getByRole('radio', { name: 'Fork from this message' }), brief = ui.getByRole('radio', { name: 'New thread with brief' });
    assert.equal(fork.getAttribute('aria-disabled'), 'true'); assert.equal(brief.getAttribute('aria-checked'), 'true');
    assert.ok(ui.getByText('This session cannot fork here. Start from a brief instead.'));
    fireEvent.click(fork); assert.equal(brief.getAttribute('aria-checked'), 'true');
    const create = ui.getByRole('button', { name: 'Create thread' }) as HTMLButtonElement;
    assert.equal(create.disabled, true);
    const text = ui.getByLabelText('Brief') as HTMLTextAreaElement;
    assert.equal(text.required, true);
    const title = ui.getByPlaceholderText('Untitled thread');
    fireEvent.keyDown(title, { key: 'Enter' }); assert.equal(document.activeElement, text); assert.equal(sent.length, 0);
    fireEvent.change(text, { target: { value: 'Find out why the upload test is flaky' } });
    assert.equal(create.disabled, false);
    fireEvent.keyDown(text, { key: 'Enter', ctrlKey: true });
    await waitFor(() => assert.equal(ui.getByRole('alert').textContent, 'Could not start the thread. Nothing was changed in this session.'));
    assert.equal(closed, 0);
    fail = false; fireEvent.click(create);
    await waitFor(() => assert.equal(closed, 1));
    assert.equal(sent.length, 2); assert.notEqual(sent[0].id, sent[1].id); // the coordinator remembers a failed start by its id
    const { id: sentId, ...rest } = sent[1];
    assert.match(sentId, /^[0-9a-f-]{36}$/);
    assert.deepEqual(rest, { session: 'parent-session', mode: 'brief', title: 'Find out why the upload test is flaky', marker: 'entry-1', brief: 'Find out why the upload test is flaky' });
  });
});

test('the form opens as a modal dialog, forks by default and forks into Claude Code through the handoff', async () => {
  await dom(async () => {
    const React = await import('react'); const { render, fireEvent, waitFor } = await import('@testing-library/react');
    const { ThreadCreateDialog } = await import('../apps/web/src/ThreadCreate.tsx');
    const anchor = document.body.appendChild(document.createElement('button'));
    const sent: ThreadCreate[] = []; let closed = 0;
    const ui = render(React.createElement(ThreadCreateDialog, { parent, request: { anchor }, harnesses: ['pi', 'claude'], models: { pi: ['anthropic/claude', 'openai/gpt'] }, api: noCatalog, submit: async (request: ThreadCreate) => { sent.push(request); }, onClose: () => { closed++; } }));
    const dialog = ui.getByRole('dialog', { name: 'New thread' });
    assert.equal(dialog.tagName, 'DIALOG');
    assert.equal(ui.getByRole('radio', { name: 'Fork from latest message' }).getAttribute('aria-checked'), 'true');
    assert.ok(ui.getByLabelText('First message (optional)')); assert.ok(ui.getByRole('combobox', { name: 'Model' }));
    fireEvent.click(ui.getByRole('combobox', { name: 'Harness' })); fireEvent.click(ui.getByRole('option', { name: 'Claude Code' }));
    const handoff = ui.getByRole('radio', { name: 'Fork into Claude Code with the whole conversation' });
    assert.equal(handoff.getAttribute('aria-checked'), 'true'); assert.equal(handoff.getAttribute('aria-disabled'), null);
    assert.equal(ui.queryByRole('combobox', { name: 'Model' }), null);
    fireEvent.click(ui.getByRole('button', { name: 'Create thread' }));
    await waitFor(() => assert.equal(closed, 1));
    assert.equal(sent.length, 1); assert.deepEqual({ ...sent[0], id: undefined }, { id: undefined, session: 'parent-session', mode: 'fork', harness: 'claude' });
  });
});

test('the model chooser offers the full catalog of the chosen harness with typeahead, and the choice goes into the request', async () => {
  await dom(async () => {
    const React = await import('react'); const { render, fireEvent, waitFor, within } = await import('@testing-library/react');
    const { ThreadCreateDialog } = await import('../apps/web/src/ThreadCreate.tsx');
    // Summaries carry at most 80 models; the catalog has all of them.
    const piCatalog = Array.from({ length: 150 }, (_, index) => `openrouter/model-${String(index).padStart(3, '0')}`);
    const codexCatalog = ['openai/gpt-5.1-codex', 'openai/gpt-5.1-codex-max'];
    const asked: string[] = [];
    const api = async (path: string) => { asked.push(path); return { models: path.endsWith('parent-session') ? piCatalog : codexCatalog, complete: true, available: true, omitted: 0 }; };
    const sent: ThreadCreate[] = []; let closed = 0;
    const ui = render(React.createElement(ThreadCreateDialog, { parent, request: { brief: 'Check the logs' }, harnesses: ['pi', 'codex'], models: { pi: piCatalog.slice(0, 80) },
      catalogSessions: { pi: 'parent-session', codex: 'codex-session' }, thinkingLevels: (kind, model) => kind === 'codex' && model === codexCatalog[1] ? ['medium', 'high'] : undefined, api, submit: async (request: ThreadCreate) => { sent.push(request); }, onClose: () => { closed++; } }));
    const model = () => ui.getByRole('combobox', { name: 'Model' }) as HTMLInputElement;
    assert.equal(model().placeholder, 'Same as parent');
    fireEvent.focus(model());
    await waitFor(() => assert.equal(ui.getByRole('tab', { name: /^All/ }).textContent, 'All 150'));
    assert.deepEqual(asked, ['models?session=parent-session']);
    fireEvent.change(model(), { target: { value: 'model-149' } });
    const options = within(ui.getByRole('listbox', { name: 'Available models' })).getAllByRole('option');
    assert.deepEqual(options.map(option => option.querySelector('strong')!.textContent), ['model-149']);
    fireEvent.click(options[0]);
    assert.equal(model().value, 'openrouter/model-149');
    // "Same as parent" stays a choice.
    fireEvent.click(ui.getByRole('button', { name: 'Same as parent' })); assert.equal(model().value, '');
    fireEvent.focus(model()); fireEvent.change(model(), { target: { value: 'model-120' } }); fireEvent.keyDown(model(), { key: 'Enter' });
    assert.equal(model().value, 'openrouter/model-120');

    // Another harness brings its own list and resets the choice.
    fireEvent.click(ui.getByRole('combobox', { name: 'Harness' })); fireEvent.click(ui.getByRole('option', { name: 'Codex' }));
    assert.equal(model().value, ''); assert.equal(model().placeholder, 'Harness default');
    assert.equal(ui.queryByRole('combobox', { name: 'Thinking' }), null);
    fireEvent.focus(model());
    await waitFor(() => assert.equal(ui.getByRole('tab', { name: /^All/ }).textContent, 'All 2'));
    assert.equal(asked.at(-1), 'models?session=codex-session');
    fireEvent.change(model(), { target: { value: 'codex max' } }); fireEvent.keyDown(model(), { key: 'Enter' });
    fireEvent.click(ui.getByRole('combobox', { name: 'Thinking' }));
    assert.equal(ui.queryByRole('option', { name: 'max' }), null);
    fireEvent.click(ui.getByRole('option', { name: 'high' }));
    fireEvent.click(ui.getByRole('button', { name: 'Create thread' }));
    await waitFor(() => assert.equal(closed, 1));
    assert.deepEqual({ ...sent[0], id: undefined }, { id: undefined, session: 'parent-session', mode: 'brief', title: 'Check the logs', brief: 'Check the logs', harness: 'codex', model: 'openai/gpt-5.1-codex-max', thinking: 'high' });
  });
});

test('the transcript offers "Thread from here", shows markers at the fork point and labels thread reports', async () => {
  await dom(async () => {
    const React = await import('react'); const { render, fireEvent, waitFor } = await import('@testing-library/react');
    const { Conversation } = await import('../apps/web/src/SessionTimeline.tsx'); const { ThreadActionsContext } = await import('../apps/web/src/thread-actions.tsx');
    const message = (row: Partial<Message> & { id: string }): ContentEntry => ({ at: Date.now(), row: { kind: 'message', role: 'assistant', text: 'The upload test fails on CI.', state: 'complete', truncated: false, ...row } });
    const report = { source: 'coordinator', origin: 'agent', relationship: 'peer', trust: 'authenticated', id: 'message-one', sender: { id: 'child-session', name: 'starchoir/worker' }, thread: { relation: 'child', report: true, title: 'Flaky upload test' } } as unknown as Message['provenance'];
    const rows = [message({ id: 'row-a', entryId: 'entry-a' }), message({ id: 'row-b', role: 'custom', text: 'The test races the temp directory cleanup.', provenance: report }), message({ id: 'row-c', text: 'Unrelated.' })];
    const content: LiveContent = { generation: 'g', since: 1, mode: 'live', connected: true, gaps: 0, evicted: 0, rows };
    const marker = (session: string, title: string, extra: Partial<ThreadMarker> = {}): ThreadMarker => ({ session, title, kind: 'busy', ended: false, archived: false, ...extra });
    const markers = new Map([['entry-a', [marker('child-1', 'Flaky upload test'), marker('child-2', 'Old attempt', { ended: true, kind: 'offline' }), marker('child-3', 'Hidden', { archived: true })]]]);
    const created: { source: ThreadSource; anchor: HTMLElement | null }[] = []; const opened: string[] = [];
    const tree = (value?: object) => React.createElement(ThreadActionsContext.Provider, { value: value as never }, React.createElement(Conversation, { content, confirmed: true, sessionId: 's' }));
    const ui = render(tree({ markers, open: (session: string) => opened.push(session), createFrom: (source: ThreadSource, anchor: HTMLElement | null) => created.push({ source, anchor }) }));

    const found = [...ui.container.querySelectorAll<HTMLButtonElement>('.thread-marker')];
    assert.deepEqual(found.map(node => node.getAttribute('aria-label')), ['Open thread Flaky upload test', 'Open thread Old attempt']);
    assert.equal(found[0].closest('li')!.getAttribute('data-row-id'), 'row-a');
    assert.equal(found[0].textContent, 'Thread: Flaky upload testOpen'); assert.ok(found[0].querySelector('.status-dot.busy'));
    assert.equal(found[0].hasAttribute('data-ended'), false); assert.equal(found[1].hasAttribute('data-ended'), true);
    fireEvent.click(found[1]); assert.deepEqual(opened, ['child-2']);

    const actions = ui.getAllByRole('button', { name: 'Thread from here' });
    assert.equal(ui.queryByRole('button', { name: 'Branch off a new separate session from here' }), null);
    fireEvent.click(actions[0]);
    assert.deepEqual(created.map(item => item.source), [{ marker: 'entry-a', text: 'The upload test fails on CI.' }]); assert.equal(created[0].anchor, actions[0]);

    const disclosure = ui.container.querySelector<HTMLDetailsElement>('.intercom-message')!;
    assert.match(disclosure.querySelector('summary')!.textContent!, /^ReportFlaky upload testThe test races the temp directory cleanup\./);
    disclosure.open = true; fireEvent(disclosure, new window.Event('toggle'));
    await waitFor(() => assert.ok(ui.getByRole('button', { name: 'Open thread' })));
    fireEvent.click(ui.getByRole('button', { name: 'Open thread' })); assert.deepEqual(opened, ['child-2', 'child-session']);

    const { SessionMentionSource } = await import('../apps/web/src/SessionMentionInput.tsx');
    const { OpenSessionLink } = await import('../apps/web/src/SessionNavigation.tsx');
    const peer = { ...report!, sender: { id: 'm/old/worker', name: 'Old name' }, thread: undefined };
    content.rows = [{ ...rows[0], at: 1 }, { ...message({ id: 'from-worker', role: 'custom', provenance: peer }), at: 4 }];
    const starts = [{ ...marker('child-1', 'Flaky upload test'), at: 1, forkPoint: 'entry-a' },
      { ...marker('m/new/worker', 'Investigate'), at: 2, details: 'Pi · provider/test · Thinking: high · busy' },
      { ...marker('m/r/done', 'Short task', { ended: true, archived: true }), at: 5 }];
    const source = { sessions: [{ id: 'm/new/worker', machine: 'm', localId: 'worker', controllable: true }], name: () => 'Investigate' };
    ui.rerender(React.createElement(SessionMentionSource.Provider, { value: source as never }, React.createElement(OpenSessionLink.Provider, { value: href => { opened.push(href); return true; } }, tree({ markers, starts, open: (id: string) => opened.push(id) }))));
    assert.deepEqual([...ui.container.querySelectorAll('.conversation-rows > li')].map(li => li.getAttribute('data-row-id') ?? li.querySelector('button')?.getAttribute('aria-label')), ['row-a', 'Open thread Investigate', 'from-worker', 'Open thread Short task']);
    const start = ui.getByRole('button', { name: 'Open thread Investigate' });
    assert.match(start.textContent!, /Thinking: high/); fireEvent.click(start); assert.equal(opened.at(-1), 'm/new/worker');
    fireEvent.click(ui.getByRole('link', { name: 'Investigate' }));
    assert.equal(new URL(opened.at(-1)!, 'https://example.org').searchParams.get('conversation'), 'starchoir-session:m/worker');
    fireEvent.click(ui.getByRole('button', { name: 'Filter replies' }));
    assert.equal(ui.container.querySelector('.thread-start'), null);

    // Without thread actions the timeline has no thread entry point and no markers.
    ui.rerender(tree(undefined));
    assert.equal(ui.queryByRole('button', { name: 'Thread from here' }), null); assert.equal(ui.container.querySelector('.thread-marker'), null);
  });
});
