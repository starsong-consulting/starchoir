import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { visibleWindow } from './dom-safety.ts';
import type { HarnessSwitch } from '../apps/web/src/HarnessSwitch.tsx';
import type { ProjectState } from '../packages/protocol/src/projects.ts';
import type { SessionLabel } from '../packages/protocol/src/labels.ts';

async function mount(url: string, { pins, extra = [], desktop = false, phone = false, overrides = {}, filters, harnessSwitches, organization }: { organization?: { projectState: ProjectState; labels: SessionLabel[] } | { harnessHandoff: true; launchTargets: { id: string; harnesses: string[] }[]; modelLists: Record<string, string[]> }; harnessSwitches?: HarnessSwitch[]; pins?: { machine: string; localId: string }[]; extra?: [string, string, string][]; desktop?: boolean; phone?: boolean; overrides?: Record<string, { transcript?: string; forkEntries?: boolean; orderAt?: number; state?: string; summary?: Record<string, unknown>; fields?: Record<string, unknown> }>; filters?: { connection?: string; activity?: string } } = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url });
  if (filters) dom.window.localStorage.setItem('starchoir-session-filters-v1', JSON.stringify(filters));
  visibleWindow(dom.window as unknown as Window & typeof globalThis);
  if (phone) {
    Object.defineProperty(dom.window, 'innerWidth', { value: 390, configurable: true });
    dom.window.matchMedia = ((query: string) => ({ matches: /max-width:(\d+)px/.test(query) && 390 <= Number(/max-width:(\d+)px/.exec(query)![1]), addEventListener() {}, removeEventListener() {} })) as never;
  }
  if (desktop) dom.window.matchMedia = ((query: string) => ({ matches: ['(pointer:fine)', '(min-width:1450px)'].includes(query), addEventListener() {}, removeEventListener() {} })) as never;
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, HTMLDialogElement: globalThis.HTMLDialogElement, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLDialogElement: dom.window.HTMLDialogElement });
  const React = await import('react');
  const library = await import('@testing-library/react');
  const { App } = await import('../apps/web/src/App.tsx');
  const requests: { path: string; body: any }[] = [];
  const row = (id: string, localId: string, name: string, extra: object = {}) => ({ id, machine: 'm', runtime: `r-${id}`, localId, status: 'online', controllable: true, summary: { cwd: '/work', name, state: 'idle', pending: false }, lastSeen: Date.now(), activity: [], content: { mode: 'live', connected: true, generation: '11111111-2222-4333-8444-555555555555', since: 0, gaps: 0, evicted: 0, rowCount: 1 }, ...extra });
  const thread = (title: string) => ({ thread: { parent: { machine: 'm', localId: 'root-local' }, title, creator: 'operator', archived: false, createdAt: 1 } });
  const titles = new Map<string, string>();
  const archives = new Map<string, boolean>();
  const inventory = () => {
    const sessions = [row('root', 'root-local', 'Upload pipeline'), row('child', 'child-local', 'child session', thread('Flaky test')), row('second', 'second-local', 'second session', thread('Retry logic')), row('other', 'other-local', 'Unrelated'), ...extra.map(([id, localId, name]) => row(id, localId, name))]
      .map(session => { const { orderAt, state, summary, fields } = overrides[session.id] ?? {}; return { ...session, ...fields, ...(orderAt ? { orderAt } : {}), summary: { ...session.summary, ...summary, ...(state ? { state } : {}) } }; })
      .map(session => titles.has(session.id) ? { ...session, thread: { creator: 'operator', createdAt: 1, archived: false, ...(session as { thread?: object }).thread, title: titles.get(session.id) } } : session)
      .map(session => archives.has(session.id) ? { ...session, thread: { creator: 'operator', createdAt: 1, ...(session as { thread?: object }).thread, archived: archives.get(session.id) } } : session);
    return Response.json({ sessions, machines: [], commands: [], launchSessions: true, harnessSwitches, ...(pins ? { pins } : {}), ...organization });
  };
  globalThis.fetch = async (path, init) => {
    const target = String(path);
    if (target.includes('/workflows')) return Response.json({ workflows: [] });
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)); requests.push({ path: target, body });
      if (target.endsWith('/search')) return Response.json({ matches: [{ session: 'other', source: 'title', excerpt: 'Unrelated', at: 1 }], external: [], hasMore: false });
      if (target.endsWith('/tree') && overrides[body.session]?.forkEntries) return Response.json({ page: { leaf: 'latest', revision: 'a'.repeat(64), total: 2, offset: 0, truncated: false, nodes: ['earlier', 'latest'].map((id, i) => ({ id, parent: i ? 'earlier' : null, depth: i, type: 'assistant', at: '', label: '', excerpt: i ? 'Transcript of child' : 'Earlier response', messageAt: 10 + i, forkable: false })) } });
      if (target.endsWith('/switch-input')) return Response.json({ id: body.id, status: 'queued' });
      if (target.endsWith('/switch-inputs')) return Response.json({ inputs: [] });
      if (target.endsWith('/session-files')) return Response.json({ files: [{ path: `/work/${body.session}.txt` }], next: null });
      if (target.endsWith('/threads') && body.action === 'end_archive') return inventory();
      if (target.endsWith('/files')) return Response.json({ name: 'guide.md', total: 4, offset: 4, complete: true, data: btoa('Read'), version: 'v1', mime: 'text/plain' });
      if (target.endsWith('/threads') && body.action === 'rename') { titles.set(body.session, body.title); return inventory(); }
      if (target.endsWith('/threads') && body.action === 'archive') { archives.set(body.session, body.archived); return inventory(); }
      return Response.json(target.endsWith('/pins') ? { pins: body.pins } : { status: 'accepted' });
    }
    if (target.includes('/content')) { const session = new URL(target, url).searchParams.get('session'); return Response.json({ content: { generation: '11111111-2222-4333-8444-555555555555', since: 0, mode: 'live', connected: true, gaps: 0, evicted: 0, rows: [...(overrides[session ?? '']?.forkEntries ? [{ at: 0, row: { id: 'early-row', messageAt: 10, kind: 'message', role: 'assistant', text: 'Earlier response', state: 'complete', truncated: false } }] : []), { at: 1, row: { id: `row-${session}`, kind: 'message', role: 'assistant', text: overrides[session ?? '']?.transcript ?? `Transcript of ${session}${session === 'root' && overrides.root?.fields?.filePreviews ? '\n\n[Open guide](/work/guide.md)' : ''}`, state: 'complete', truncated: false } }] } }); }
    return inventory();
  };
  const ui = library.render(React.createElement(App));
  const reload = () => { ui.rerender(React.createElement(React.Fragment)); ui.rerender(React.createElement(App)); };
  return { ui, dom, requests, reload, ...library, restore: async () => { library.cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, original); dom.window.close(); } };
}

test('Voice pairing strips public link data, matches the local fingerprint and waits for explicit approval', async () => {
  const { prepareVoice } = await import('../packages/pi-extension/src/voice.ts');
  const pair = prepareVoice('https://coordinator.example', 'https://voice.example', 'Laptop');
  const { ui, dom, requests, fireEvent, restore } = await mount(pair.link);
  try {
    await ui.findByText(pair.code);
    assert.equal(dom.window.location.hash, '');
    const approvals = () => requests.filter(r => r.path.endsWith('/voice/approve'));
    assert.equal(approvals().length, 0);
    fireEvent.click(ui.getByRole('button', { name: 'Codes match, pair computer' }));
    await ui.findByText(/Check Voice on your computer/);
    assert.deepEqual(approvals().map(r => r.body), [pair.request]);
  } finally { await restore(); }
});

function threadTrigger(lane: Element) {
  assert.equal(lane.querySelector('.thread-strip, [role=tablist][aria-label=Threads]'), null);
  const trigger = lane.querySelector<HTMLButtonElement>('.composer-path > button[aria-label=Threads]');
  assert.ok(trigger, 'the thread picker leads the family line above the composer');
  assert.ok(trigger.nextElementSibling?.matches('nav[aria-label="Thread path"]'));
  return trigger;
}

test('a family thread opens as a tab and can split beside the main session on request', async () => {
  const { ui, dom, requests, waitFor, fireEvent, within, restore } = await mount('https://coordinator.example/s/root?thread=child');
  try {
    const input = await waitFor(() => ui.getByLabelText('Message thread Flaky test')) as HTMLTextAreaElement;
    const lane = input.closest('.thread-lane')!; const main = dom.window.document.getElementById('workspace')!;
    assert.equal(lane.getAttribute('aria-label'), 'Thread pane: Flaky test'); assert.equal(main.contains(lane), false);
    assert.equal(main.getAttribute('aria-label'), 'Main session: Upload pipeline');
    const threadPane = lane.closest('.workspace-view')!, mainPane = main.closest('.workspace-view')!;
    assert.equal(threadPane.parentElement === mainPane.parentElement, true);
    assert.equal(threadPane.matches('[hidden]'), false);
    assert.equal(mainPane.matches('[hidden]'), true);
    assert.equal(ui.queryByRole('separator'), null);
    assert.equal(within(ui.getByRole('tablist', { name: 'Pane tabs' })).getByRole('tab', { name: /^Upload pipeline\s*Flaky test$/ }).getAttribute('aria-selected'), 'true');
    assert.equal(dom.window.document.querySelector('.sidebar-pane-mark'), null);
    fireEvent.click(ui.getByRole('button', { name: 'Open or arrange sessions: Flaky test' }));
    fireEvent.click(await ui.findByRole('menuitem', { name: 'Move tab right' }));
    await waitFor(() => assert.equal(mainPane.matches('[hidden]'), false));
    assert.equal((threadPane as HTMLElement).style.top, (mainPane as HTMLElement).style.top);
    await waitFor(() => { assert.match(lane.querySelector('.session-scroll')!.textContent ?? '', /Transcript of child/); assert.match(main.querySelector('.session-scroll')!.textContent ?? '', /Transcript of root/); });
    assert.notEqual(lane.querySelector('.session-scroll'), main.querySelector('.session-scroll'));
    threadTrigger(lane); threadTrigger(main);
    const header = threadPane.querySelector('header.pane-heading')!;
    assert.ok(mainPane.querySelector('header.pane-heading .pane-heading-identity')); assert.equal(header.getAttribute('aria-label'), 'Thread: Flaky test');
    const tools = threadPane.querySelector<HTMLElement>('.workspace-pane-tools')!;
    assert.ok(tools.querySelector('button[aria-label="Thread actions: Flaky test"]')); assert.match(header.textContent ?? '', /Flaky test/);
    // Identity reads like the sidebar row: status, harness, name; every action sits in the one menu.
    assert.deepEqual([...header.querySelector('.pane-heading-identity')!.children].map(child => child.className.split(' ')[0]), ['pane-heading-status', 'pane-heading-icon', 'nav-session-name', 'pane-heading-meta']);
    fireEvent.click(tools.querySelector<HTMLButtonElement>('button[aria-label="Thread actions: Flaky test"]')!);
    assert.ok(await ui.findByRole('menuitem', { name: 'Open as main session' }));
    assert.equal(tools.querySelector('button[aria-label="Copy local session ID"]')?.getAttribute('title'), 'Copy local session ID: child-local');
    fireEvent.keyDown(ui.getByRole('menu'), { key: 'Escape' });
    fireEvent.click(within(tools).getByRole('button', { name: 'Session details' }));
    const details = ui.getByRole('complementary', { name: 'Session details panel' });
    assert.ok(details.parentElement?.matches('[data-view="thread"] > .workspace-pane-body'));
    assert.equal(within(details).getByRole('button', { name: 'Local session ID' }).getAttribute('aria-description'), 'child-local');
    assert.equal(within(details).getByRole('button', { name: 'Coordinator session ID' }).getAttribute('aria-description'), 'child');
    // The drawer is a details panel: one-shot actions live only in the header menu.
    assert.equal(within(details).queryByRole('button', { name: 'Compact context' }), null);
    fireEvent.click(within(details).getByRole('button', { name: 'Close session details' }));
    assert.ok(lane.firstElementChild?.matches('.conversation-dock'));
    assert.equal(tools.lastElementChild?.getAttribute('aria-label'), 'Close tab: Flaky test');
    // Family grouping stays in the sidebar, with each thread linked independently.
    const group = await waitFor(() => ui.getByRole('group', { name: 'Threads of Upload pipeline' }));
    assert.equal(dom.window.document.querySelector('.session-list button[aria-label^="Threads of"]'), null);
    assert.deepEqual([...group.querySelectorAll('a.session-row')].map(link => link.getAttribute('href')), ['/s/child', '/s/second']);
    assert.equal(group.querySelector('a.session-row.selected')?.getAttribute('href'), '/s/child');
    const splitMark = (side: string) => dom.window.document.querySelector(`.session-list [aria-label="Open in ${side} pane"]`)?.closest('a')?.getAttribute('href');
    await waitFor(() => assert.deepEqual([splitMark('left'), splitMark('right')], ['/s/root', '/s/child']));
    fireEvent.change(input, { target: { value: 'why does it fail on CI?' } });
    fireEvent.click(lane.querySelector<HTMLButtonElement>('button.send-button')!);
    await waitFor(() => assert.ok(requests.some(request => request.path.endsWith('/control'))));
    const sent = requests.filter(request => request.path.endsWith('/control'));
    assert.deepEqual(sent.map(request => [request.body.session, request.body.control.text]), [['child', 'why does it fail on CI?']]);
    fireEvent.click(threadTrigger(lane));
    fireEvent.click(within(ui.getByRole('dialog')).getByRole('button', { name: /Retry logic/ }));
    await waitFor(() => assert.equal(dom.window.location.search, '?thread=second'));
    await waitFor(() => ui.getByLabelText('Message thread Retry logic'));
    await waitFor(() => assert.equal(splitMark('right'), '/s/second'));
    const bounds = (threadPane as HTMLElement).style.cssText;
    fireEvent.focusIn(ui.getByLabelText('Message thread Retry logic'));
    fireEvent.click(dom.window.document.querySelector('.session-list a[href="/s/other"]')!);
    const replacement = (await ui.findByText('Transcript of other')).closest<HTMLElement>('.workspace-view')!;
    assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/root?thread=second');
    assert.equal(threadPane.hasAttribute('hidden'), true);
    assert.ok(replacement.querySelector('[aria-label="Close tab: Retry logic"]'));
    assert.equal(replacement.style.cssText, bounds);
  } finally { await restore(); }
});

test('Thread from here resolves an earlier reply against the active child, not the main session or latest turn', async () => {
  const { ui, fireEvent, requests, within, waitFor, restore } = await mount('https://coordinator.example/s/root?thread=child', { phone: true, overrides: { child: { forkEntries: true, fields: { tree: true, branchSessions: true } } } });
  try {
    const article = (await ui.findByText('Earlier response')).closest('article')!;
    fireEvent.click(within(article).getByRole('button', { name: 'Message actions' }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'Thread from here' }));
    const form = within(await ui.findByRole('dialog', { name: 'New thread' }));
    assert.equal(form.getByRole('radio', { name: 'Fork from this message' }).getAttribute('aria-checked'), 'true');
    fireEvent.click(form.getByRole('button', { name: 'Create thread' }));
    await waitFor(() => assert.deepEqual(requests.filter(r => r.path.endsWith('/threads/create')).map(({ body }) => [body.session, body.mode, body.at, body.marker]), [['child', 'fork', 'earlier', 'early-row']]));
  } finally { await restore(); }
});

test('top-tab close removes only that tab; pane close removes its group and returns to Work when last', async () => {
  const { dom, ui, fireEvent, within, waitFor, restore } = await mount('https://coordinator.example/s/root?thread=child');
  try {
    const tabs = await ui.findByRole('tablist', { name: 'Pane tabs' });
    fireEvent.click(within(tabs).getByRole('button', { name: 'Close tab: Upload pipeline' }));
    assert.equal(ui.queryByRole('tablist', { name: 'Pane tabs' }), null);
    assert.ok(ui.getByLabelText('Message thread Flaky test')); assert.ok(dom.window.document.querySelector('[data-view="main"][hidden]'));
    fireEvent.click(dom.window.document.querySelector('.session-list a[href="/s/root"]')!);
    await waitFor(() => assert.ok(ui.getByRole('tablist', { name: 'Pane tabs' })));
    fireEvent.click(ui.getByRole('button', { name: /^Close pane:/ }));
    await waitFor(() => assert.equal(dom.window.location.pathname + dom.window.location.search, '/'));
  } finally { await restore(); }
});

test('a panel maximizes with its tabs, restores its original split, and opens only its own shared files', async () => {
  const { dom, ui, fireEvent, within, waitFor, requests, restore } = await mount('https://coordinator.example/s/root?thread=child');
  try {
    fireEvent.click(await ui.findByRole('button', { name: 'Open or arrange sessions: Flaky test' }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'Move tab right' }));
    const child = (await ui.findByText('Transcript of child')).closest<HTMLElement>('.workspace-view')!;
    const main = dom.window.document.querySelector<HTMLElement>('[data-view="main"]')!;
    const bounds = child.style.cssText;
    fireEvent.click(within(child).getByRole('button', { name: 'Shared media, files and links' }));
    const drawer = within(child).getByRole('complementary', { name: 'Shared media, files and links' });
    assert.ok(drawer.parentElement?.matches('.workspace-pane-body'));
    await within(drawer).findByText('child.txt');
    assert.deepEqual(requests.filter(r => r.path.endsWith('/session-files')).map(r => r.body.session), ['child']);
    assert.equal(within(main).queryByRole('complementary', { name: 'Shared media, files and links' }), null);
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close shared files' }));
    fireEvent.focusIn(child.querySelector('textarea')!);
    fireEvent.click(dom.window.document.querySelector('.session-list a[href="/s/other"]')!);
    const other = (await ui.findByText('Transcript of other')).closest<HTMLElement>('.workspace-view')!;
    fireEvent.click(within(other).getByRole('button', { name: 'Maximize pane: Unrelated' }));
    assert.ok(main.hidden);
    assert.equal(ui.queryByRole('separator'), null);
    fireEvent.click(within(other).getByRole('tab', { name: /^Upload pipeline\s*Flaky test$/ }));
    assert.ok(main.hidden && !child.hidden);
    fireEvent.click(within(child).getByRole('button', { name: 'Restore pane: Flaky test' }));
    await waitFor(() => assert.equal(child.style.cssText, bounds));
    assert.equal(main.hidden, false);
    assert.ok(ui.getByRole('separator', { name: 'Resize side-by-side panes' }));
    assert.ok(within(child).getByRole('tab', { name: 'Unrelated' }));
  } finally { await restore(); }
});

test('clearing a conflicting draft removes the warning in both conversation composers without deleting the other draft', async () => {
  const { DraftStore } = await import('../apps/web/src/drafts.ts');
  const { dom, ui, fireEvent, waitFor, within, restore } = await mount('https://coordinator.example/s/root?thread=child');
  try {
    const other = new DraftStore(dom.window.localStorage);
    for (const id of ['child', 'root']) {
      if (id === 'root') fireEvent.click(within(ui.getByRole('tablist', { name: 'Pane tabs' })).getByRole('tab', { name: 'Upload pipeline' }));
      const field = await ui.findByRole('textbox', { name: id === 'root' ? /^Message$/ : 'Message thread Flaky test' });
      const composer = within(field.closest<HTMLElement>('.composer-area')!);
      const scope = { machine: 'm', localId: `${id}-local` };
      fireEvent.change(field, { target: { value: 'typing' } });
      // The thread composer writes its draft once typing pauses.
      await waitFor(() => assert.match(JSON.stringify(new DraftStore(dom.window.localStorage).read(scope, 'composer')?.value), /"text":"typing"/), { timeout: 2000 });
      const remote = { kind: 'composer' as const, text: 'keep in other tab', mode: 'steer' as const };
      other.save(scope, remote);
      fireEvent.change(field, { target: { value: 'unsaved edit' } });
      await waitFor(() => assert.ok(composer.getByText(/This input changed in another tab/)), { timeout: 2000 });
      fireEvent.change(field, { target: { value: '' } });
      assert.equal(composer.queryByText(/Your latest input is not saved/), null);
      assert.deepEqual(new DraftStore(dom.window.localStorage).read(scope, 'composer')?.value, remote);
    }
  } finally { await restore(); }
});

test('Claude /thread stays in the dashboard and Alt+T uses the focused thread draft', async () => {
  const { ui, requests, fireEvent, waitFor, within, restore } = await mount('https://coordinator.example/s/root?thread=child', {
    overrides: { root: { fields: { localId: 'claude:770a1b31-03ab-43c0-87ed-747d262c79c7', branchSessions: true, slashCommands: [{ name: 'thread', description: '', source: 'extension' }] } },
      child: { fields: { thread: { parent: { machine: 'm', localId: 'claude:770a1b31-03ab-43c0-87ed-747d262c79c7' }, title: 'Flaky test', creator: 'operator', archived: false, createdAt: 1 } } } },
  });
  try {
    fireEvent.click(within(await ui.findByRole('tablist', { name: 'Pane tabs' })).getByRole('tab', { name: 'Upload pipeline' }));
    const main = await ui.findByRole('textbox', { name: /^Message$/ });
    fireEvent.change(main, { target: { value: '/thr' } });
    await ui.findByRole('option', { name: /\/thread/ });
    fireEvent.change(main, { target: { value: '/thread check the logs' } });
    fireEvent.keyDown(main, { key: 'Enter', ctrlKey: true });
    assert.equal((ui.getByRole('textbox', { name: 'Brief' }) as HTMLTextAreaElement).value, 'check the logs');
    assert.equal(requests.some(item => item.path.endsWith('/control')), false);
    fireEvent.click(ui.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(ui.getByRole('tablist', { name: 'Pane tabs' })).getByRole('tab', { name: /^Upload pipeline\s*Flaky test$/ }));
    const child = await ui.findByRole('textbox', { name: 'Message thread Flaky test' }) as HTMLTextAreaElement;
    fireEvent.change(child, { target: { value: 'Compare the traces' } });
    fireEvent.keyDown(child, { key: 't', code: 'KeyT', altKey: true });
    assert.equal((ui.getByRole('textbox', { name: 'Brief' }) as HTMLTextAreaElement).value, 'Compare the traces');
    fireEvent.click(ui.getByRole('button', { name: 'Create thread' }));
    await waitFor(() => assert.equal(child.value, ''));
    assert.deepEqual(requests.filter(item => item.path.endsWith('/threads/create')).map(item => [item.body.session, item.body.brief]), [['child', 'Compare the traces']]);
    assert.equal((main as HTMLTextAreaElement).value, '/thread check the logs');
  } finally { await restore(); }
});

test('session mentions are atomic in the composer, send a stable address, and link from the transcript', async () => {
  const mention = '[Unrelated](starchoir-session:m/other-local)';
  const { dom, ui, requests, fireEvent, waitFor, within, restore } = await mount('https://coordinator.example/s/root', { overrides: { root: { transcript: mention } } });
  try {
    const field = await ui.findByRole('textbox', { name: /^Message$/ }) as HTMLTextAreaElement;
    const transcript = within(field.closest('.workspace')!.querySelector('.session-scroll') as HTMLElement);
    const mentionLink = await transcript.findByRole('link', { name: 'Unrelated' });
    const query = () => fireEvent.change(field, { target: { value: 'Ask @unrel' } });
    query();
    const option = await ui.findByRole('option', { name: /Unrelated/ });
    assert.equal(field.getAttribute('aria-activedescendant'), option.id);
    fireEvent.keyDown(field, { key: 'Enter' });
    assert.equal(field.value, 'Ask @Unrelated ');
    assert.equal(ui.container.querySelector('.composer-mention-pill')?.textContent, '@Unrelated');
    assert.equal(requests.some(item => item.path.endsWith('/control')), false);
    field.setSelectionRange(8, 8);
    fireEvent.keyDown(field, { key: 'Backspace' });
    assert.equal(field.value, 'Ask  ');
    assert.equal(ui.container.querySelector('.composer-mention-pill'), null);
    query();
    fireEvent.click(await ui.findByRole('option', { name: /Unrelated/ }));
    fireEvent.change(field, { target: { value: `${field.value}for context` } });
    field.setSelectionRange(6, 9);
    const clipboard = new Map<string, string>();
    fireEvent.copy(field, { clipboardData: { setData: (type: string, value: string) => clipboard.set(type, value) } });
    assert.equal(clipboard.get('text/plain'), mention);
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    await waitFor(() => assert.deepEqual(requests.filter(item => item.path.endsWith('/control')).map(item => item.body.control.text), [`Ask ${mention} for context`]), { timeout: 3000 });
    fireEvent.click(mentionLink);
    const pane = (await ui.findByText('Transcript of other')).closest('.workspace-view')!;
    assert.ok(pane.querySelector('[aria-label="Close tab: Upload pipeline"]'));
    assert.equal(dom.window.location.pathname, '/s/root');
  } finally { await restore(); }
});

test('the phone message menu copies the selected Markdown even after menu focus clears the selection', async () => {
  const { dom, ui, act, fireEvent, within, restore } = await mount('https://coordinator.example/s/root', { phone: true, overrides: { root: { transcript: '> Prefix **selected phrase** suffix' } } });
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  try {
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => { copied.push(value); } } });
    const bold = await ui.findByText('selected phrase');
    const selection = dom.window.getSelection()!;
    selection.setBaseAndExtent(bold.firstChild!, 0, bold.firstChild!, 8);
    const trigger = within(bold.closest('article')!).getByRole('button', { name: 'Message actions' });
    fireEvent.pointerDown(trigger); selection.removeAllRanges(); fireEvent.click(trigger);
    await act(async () => fireEvent.click(ui.getByRole('menuitem', { name: 'Copy Markdown' })));
    assert.deepEqual(copied, ['> **selected**']);
  } finally {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard); else Reflect.deleteProperty(navigator, 'clipboard');
    await restore();
  }
});

test('sidebar controls share order and shortcuts, and rail search opens a pane tab', async () => {
  const { dom, ui, fireEvent, waitFor, restore } = await mount('https://coordinator.example/s/root', { desktop: true });
  try {
    await ui.findByRole('button', { name: 'Hide sessions' });
    const labels = ['Work overview', 'Jump to session', 'Search sessions', 'Ask the Dispatcher'];
    const keys = ['Meta+Shift+O Control+Shift+O Alt+W', 'Meta+K Control+K', 'Meta+Shift+K Control+Shift+K', 'Meta+/ Control+/ Alt+D'];
    const titles = ['Work overview (Cmd/Ctrl+Shift+O or Alt+W)', 'Jump to session (Cmd/Ctrl+K)', 'Search sessions (Cmd/Ctrl+Shift+K)', 'Ask the Dispatcher (Cmd/Ctrl+/ or Alt+D)'];
    const controls = (selector: string) => [...dom.window.document.querySelectorAll(`${selector} button`)] as HTMLButtonElement[];
    const check = (selector: string) => {
      const buttons = controls(selector);
      assert.deepEqual(buttons.map(button => button.getAttribute('aria-label')), labels);
      assert.deepEqual(buttons.map(button => button.getAttribute('aria-keyshortcuts')), keys);
      assert.deepEqual(buttons.map(button => button.title), titles);
    };
    check('.sidebar-global-tools');
    const icons = controls('.sidebar-global-tools').map(button => button.querySelector('svg')?.innerHTML);
    const inline = dom.window.document.querySelector<HTMLTextAreaElement>('.sidebar-dispatcher textarea')!;
    assert.equal(dom.window.document.querySelector('.sidebar-global-tools')?.nextElementSibling?.classList.contains('sidebar-dispatcher'), true);
    fireEvent.change(inline, { target: { value: 'Keep this draft' } });
    fireEvent.click(controls('.sidebar-global-tools')[3]);
    const dialogInput = await ui.findByLabelText('Message to the Dispatcher') as HTMLTextAreaElement;
    assert.equal(dialogInput.value, 'Keep this draft');
    fireEvent.click(ui.getByRole('button', { name: 'Close dialog' }));
    assert.equal(inline.value, 'Keep this draft');
    fireEvent.click(ui.getByRole('button', { name: 'Hide sessions' }));
    check('.sidebar-rail-tools');
    assert.deepEqual(controls('.sidebar-rail-tools').map(button => button.querySelector('svg')?.innerHTML), icons);
    fireEvent.click(dom.window.document.querySelector<HTMLButtonElement>('.sidebar-rail-tools [aria-label="Search sessions"]')!);
    const search = await waitFor(() => { const input = dom.window.document.querySelector<HTMLInputElement>('#session-search'); assert.ok(input); return input; });
    fireEvent.change(search, { target: { value: 'Unrelated' } });
    const result = await waitFor(() => { const link = dom.window.document.querySelector<HTMLAnchorElement>('.search-results a.session-row'); assert.ok(link); return link; });
    fireEvent.click(result);
    await waitFor(() => assert.ok(ui.getByRole('tab', { name: /Unrelated/ })));
    assert.equal(dom.window.location.pathname, '/s/root');
    assert.equal(dom.window.document.getElementById('session-sidebar')!.hasAttribute('inert'), true);
  } finally { await restore(); }
});

test('the desktop sidebar stays closed or open across reloads', async () => {
  const { dom, ui, fireEvent, waitFor, reload, restore } = await mount('https://coordinator.example/s/root', { desktop: true });
  try {
    const sidebar = () => dom.window.document.getElementById('session-sidebar')!;
    await waitFor(() => assert.equal(sidebar().hasAttribute('inert'), false));
    fireEvent.click(await ui.findByRole('button', { name: 'Hide sessions' }));
    assert.equal(sidebar().hasAttribute('inert'), true);
    assert.equal(dom.window.localStorage.getItem('starchoir.sidebar-open.v1'), 'closed');
    const rail = ui.getByRole('button', { name: 'Show sessions' });
    assert.ok(rail.classList.contains('sidebar-rail-expand'));
    assert.equal(rail.closest('.workspace-pane-header'), null);
    // The expand button heads the collapsed rail, which sits beside the panes in the shell.
    assert.equal(rail.closest('.sidebar-rail')?.parentElement?.classList.contains('workspace-shell'), true);
    reload();
    await waitFor(() => assert.equal(sidebar().hasAttribute('inert'), true));
    fireEvent.click(await ui.findByRole('button', { name: 'Show sessions' }));
    reload();
    await waitFor(() => assert.equal(sidebar().hasAttribute('inert'), false));
  } finally { await restore(); }
});

test('a message typed while a Claude question form is open waits in the queue until the form is answered', async () => {
  const fields: Record<string, unknown> = { localId: 'claude:770a1b31-03ab-43c0-87ed-747d262c79c7', question: { id: crypto.randomUUID(), native: { kind: 'form', since: 0, notes: true }, questions: [{ question: 'Which?', header: '', multiSelect: false, options: [{ label: 'A', description: '' }] }] } };
  const root = { state: 'waiting_for_user', summary: { nativeQueue: true }, fields };
  const { dom, ui, requests, fireEvent, waitFor, restore } = await mount('https://coordinator.example/s/root', { overrides: { root } });
  try {
    const field = await ui.findByRole('textbox', { name: /^Message$/ }) as HTMLTextAreaElement;
    await ui.findByRole('region', { name: 'Claude Code question' });
    fireEvent.change(field, { target: { value: 'Do this next' } });
    const send = ui.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    assert.equal(send.disabled, false);
    fireEvent.click(send);
    await waitFor(() => assert.equal(field.value, ''));
    assert.match(ui.getByText('Do this next').textContent!, /Do this next/);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(requests.filter(item => item.path.endsWith('/control')).length, 0);
    delete fields.question; root.state = 'idle';
    dom.window.dispatchEvent(new dom.window.Event('online'));
    await waitFor(() => assert.deepEqual(requests.filter(item => item.path.endsWith('/control')).map(item => item.body.control.text), ['Do this next']), { timeout: 5000 });
  } finally { await restore(); }
});

test('phone Jump lists every online session in recency order and sends only the chosen query to the Dispatcher', async () => {
  const extra: [string, string, string][] = [['extra0', 'dispatcher-local', 'Dispatcher']];
  const { dom, ui, fireEvent, requests, waitFor, within, restore } = await mount('https://coordinator.example/s/root', {
    phone: true, extra, overrides: {
      other: { fields: { status: 'offline', controllable: false } }, child: { orderAt: 900 }, second: { orderAt: 800 },
      extra0: { fields: { tags: { role: 'dispatcher' } } },
    },
  });
  try {
    await ui.findByRole('textbox', { name: /^Message$/ });
    const open = async () => {
      fireEvent.click(dom.window.document.querySelector<HTMLButtonElement>('.workspace-sidebar-trigger [aria-label="Jump to session"]')!);
      return ui.findByRole('combobox', { name: 'Jump to session' });
    };
    const dismissReceipt = async () => {
      const alerts = within(await ui.findByRole('region', { name: 'Session alerts' }));
      assert.ok(alerts.getByText('Sent to the Dispatcher.'));
      fireEvent.click(alerts.getByRole('button', { name: 'Dismiss' }));
    };
    const field = await open();
    const dialog = within(field.closest('dialog')!);
    const grid = dialog.getByRole('grid', { name: 'Matching sessions' });
    const ids = () => [...grid.querySelectorAll<HTMLElement>('[data-session]')].map(row => row.dataset.session);
    assert.deepEqual(ids(), ['root', 'child', 'second', 'extra0']);
    assert.ok(!ids().includes('other'));
    fireEvent.change(field, { target: { value: 'Unrelated' } });
    assert.deepEqual(ids(), ['other']);
    fireEvent.change(field, { target: { value: 'Upload pipeline' } });
    assert.ok(within(grid).getByText('Upload pipeline'));
    const explicit = dialog.getByRole('button', { name: 'Send to Dispatcher' });
    assert.equal(explicit.dataset.variant, 'secondary'); fireEvent.click(explicit);
    await waitFor(() => assert.ok(!field.isConnected));
    await dismissReceipt();
    const again = await open();
    const unmatched = 'Which tasks did I leave unfinished yesterday?';
    fireEvent.change(again, { target: { value: unmatched } });
    assert.equal(within(again.closest('dialog')!).getByRole('button', { name: 'Send to Dispatcher' }).dataset.variant, 'primary');
    fireEvent.keyDown(again, { key: 'Enter', isComposing: true });
    assert.equal(requests.filter(r => r.path.endsWith('/control')).length, 1);
    fireEvent.keyDown(again, { key: 'Enter' });
    await waitFor(() => assert.ok(!again.isConnected));
    await dismissReceipt();
    const sends = requests.filter(r => r.path.endsWith('/control')).map(r => r.body);
    assert.deepEqual(sends.map(r => [r.session, r.control.text.split('\n\n[Starchoir Dispatcher request ')[0]]), [['extra0', 'Upload pipeline'], ['extra0', unmatched]]);
    for (const send of sends) assert.ok(send.control.text.includes(`request ${send.id}.`) && send.control.text.includes('dispatcher_result'));
    const empty = await open(); fireEvent.click(within(empty.closest('dialog')!).getByRole('button', { name: 'Ask the Dispatcher' }));
    await ui.findByRole('textbox', { name: 'Message to the Dispatcher' });
  } finally { await restore(); }
});

test('Alt+W opens Work; Alt+D and Cmd+/ open a field that asks the Dispatcher straight away', async () => {
  const { dom, ui, requests, fireEvent, waitFor, restore } = await mount('https://coordinator.example/s/root');
  try {
    const field = await ui.findByRole('textbox', { name: /^Message$/ });
    fireEvent.keyDown(field, { key: 'w', code: 'KeyW', altKey: true });
    await waitFor(() => assert.ok(dom.window.document.querySelector('.workspace-view[data-view="work"], .workspace-view[data-kind=board]')));
    fireEvent.keyDown(dom.window.document.body, { key: 'd', code: 'KeyD', altKey: true });
    const first = await ui.findByRole('textbox', { name: 'Message to the Dispatcher' });
    fireEvent.keyDown(first, { key: 'Escape' });
    await waitFor(() => assert.equal(ui.queryAllByRole('textbox', { name: 'Message to the Dispatcher' }).length, 0));
    // Cmd+/ reaches the same field without opening Search.
    fireEvent.keyDown(dom.window.document.body, { key: '/', metaKey: true });
    const ask = await ui.findByRole('textbox', { name: 'Message to the Dispatcher' }) as HTMLTextAreaElement;
    assert.equal(ui.queryAllByRole('combobox', { name: /Search/ }).length, 0);
    assert.equal(dom.window.document.activeElement, ask);
    ask.getBoundingClientRect = () => new dom.window.DOMRect(80, 490, 360, 100);
    let shown: HTMLElement | undefined;
    dom.window.HTMLElement.prototype.showPopover = function () { shown = this; };
    fireEvent.change(ask, { target: { value: '@unrel' } });
    const option = await ui.findByRole('option', { name: /Unrelated/ });
    const panel = option.closest<HTMLElement>('.session-mention-suggestions')!;
    assert.ok(shown === panel && panel.popover === 'manual');
    assert.equal(panel.style.position, 'fixed'); assert.equal(panel.style.width, '360px');
    Object.defineProperty(panel, 'offsetHeight', { value: 100 });
    dom.window.dispatchEvent(new dom.window.Event('resize'));
    assert.equal(panel.style.top, '386px');
    ask.getBoundingClientRect = () => new dom.window.DOMRect(80, 20, 360, 100);
    dom.window.dispatchEvent(new dom.window.Event('resize'));
    assert.equal(panel.style.top, '124px');
    fireEvent.click(option); assert.equal(ask.value, '@Unrelated ');
    fireEvent.change(ask, { target: { value: 'Open the build report' } });
    fireEvent.keyDown(ask, { key: 'Enter', ctrlKey: true });
    await waitFor(() => assert.ok(requests.some(item => item.path.endsWith('/launch') || item.path.endsWith('/control'))));
  } finally { await restore(); }
});

test('the page title leads with a bullet while an open conversation waits for attention', async () => {
  const state = { state: 'idle' };
  const { dom, ui, waitFor, restore } = await mount('https://coordinator.example/s/root', { overrides: { root: state } });
  try {
    await ui.findByRole('textbox', { name: /^Message$/ });
    await waitFor(() => assert.match(dom.window.document.title, /^Upload pipeline · /));
    state.state = 'waiting_for_user';
    dom.window.dispatchEvent(new dom.window.Event('online'));
    await waitFor(() => assert.match(dom.window.document.title, /^\u25cf Upload pipeline · /));
  } finally { await restore(); }
});

test('a linked transcript message opens an inline tab and focuses the referenced row', async () => {
  const { dom, ui, fireEvent, waitFor, restore } = await mount('https://coordinator.example/s/root', { overrides: { root: { transcript: '[Inspect message](/m/m/other#message-row-other)' } } });
  try {
    fireEvent.click(await ui.findByRole('link', { name: /Inspect message/ }));
    const message = (await ui.findByText('Transcript of other')).closest('li')!;
    await waitFor(() => assert.equal(dom.window.document.activeElement?.id, message.id));
    assert.ok(message.closest('.workspace-view[data-focused]')?.querySelector('[aria-label="Close tab: Upload pipeline"]'));
    assert.equal(dom.window.location.pathname, '/s/root');
  } finally { await restore(); }
});

test('session alerts float in the window and open the alerted conversation in an inline tab of the focused pane', async () => {
  const other = { state: 'idle' };
  const { dom, ui, fireEvent, waitFor, within, restore } = await mount('https://coordinator.example/s/root?thread=child', { overrides: { other } });
  try {
    fireEvent.click(await ui.findByRole('button', { name: 'Open or arrange sessions: Flaky test' }));
    fireEvent.click(await ui.findByRole('menuitem', { name: 'Move tab right' }));
    const main = await ui.findByRole('textbox', { name: /^Message$/ });
    const thread = await ui.findByRole('textbox', { name: 'Message thread Flaky test' });
    fireEvent.focusIn(main);
    other.state = 'waiting_for_user';
    dom.window.dispatchEvent(new dom.window.Event('online'));
    const sheet = dom.window.document.createElement('style'); sheet.textContent = readFileSync(new URL('../apps/web/src/workspace-tiles.css', import.meta.url), 'utf8'); dom.window.document.head.append(sheet);
    // Alerts belong to the browser tab, not to a pane: they float at the top right of the window whichever pane has focus.
    function checkAlerts() {
      const alerts = ui.getByRole('region', { name: 'Session alerts' });
      assert.equal(alerts.parentElement, dom.window.document.body); assert.ok(alerts.matches('.window-alerts'));
      assert.equal(dom.window.getComputedStyle(alerts).position, 'fixed');
      assert.ok(dom.window.getComputedStyle(alerts).top); assert.equal(dom.window.getComputedStyle(alerts).bottom, 'auto');
      assert.equal(alerts.closest('.workspace-view'), null);
      assert.match(alerts.textContent!, /Unrelated needs input/);
      return alerts;
    }
    const first = await waitFor(checkAlerts);
    fireEvent.focusIn(thread);
    const alerts = await waitFor(checkAlerts);
    assert.equal(alerts, first);
    fireEvent.click(within(alerts).getByRole('button', { name: /Unrelated needs input/ }));
    const pane = (await ui.findByText('Transcript of other')).closest('.workspace-view')!;
    assert.ok(pane.querySelector('[aria-label="Close tab: Flaky test"]'));
    assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/root?thread=child');
    assert.ok(!ui.queryByRole('region', { name: 'Session alerts' }));
  } finally { await restore(); }
});

test('a file tab can split beside both conversations, and another session can join the main pane as a tab', async () => {
  const project = { id: '00000000-0000-4000-8000-000000000001', parentId: null, name: 'Platform', description: '', revision: 1, updated: 1, source: 'manual' as const };
  const uploads = { ...project, id: '00000000-0000-4000-8000-000000000002', parentId: project.id, name: 'Uploads' };
  const label = { id: '00000000-0000-4000-8000-000000000003', name: 'Work label', color: '#a03d20', revision: 1 };
  const assignments = [{ machine: 'm', localId: 'root-local', projectId: uploads.id, source: project.source, updated: 1 }, { machine: 'm', localId: 'other-local', projectId: project.id, source: project.source, updated: 1 }];
  const { dom, ui, waitFor, fireEvent, createEvent, within, restore } = await mount('https://coordinator.example/s/root?thread=child', {
    overrides: { root: { fields: { files: true, filePreviews: true, labelId: label.id } } },
    organization: { projectState: { projects: [project, uploads], assignments, revision: 1, bretto: { configured: false } }, labels: [label] },
  });
  try {
    fireEvent.click(await ui.findByRole('button', { name: 'Open or arrange sessions: Flaky test' }));
    fireEvent.click(await ui.findByRole('menuitem', { name: 'Move tab right' }));
    const guide = await ui.findByText('Open guide');
    fireEvent.pointerDown(guide); fireEvent.click(guide);
    await ui.findByRole('article', { name: 'Markdown preview' });
    // A preview opens as a tab in the pane it was opened from.
    const tab = await ui.findByRole('dialog', { name: 'File preview' });
    assert.equal(tab.closest('[data-floating-preview]'), null);
    fireEvent.click(await ui.findByRole('button', { name: /^Open or arrange sessions: guide\.md/ }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'Move tab right' }));
    const shown = () => [...dom.window.document.querySelectorAll<HTMLElement>('.workspace-view:not([hidden])')];
    await waitFor(() => assert.deepEqual(shown().map(view => view.dataset.kind), ['session', 'thread', 'file']));
    assert.deepEqual(shown().map(view => view.style.top), ['0px', '0px', '0px']);
    assert.ok(shown()[2].querySelector('.workspace-pane-header .pane-heading.file-preview-header'));
    assert.equal(shown()[2].querySelector('.workspace-pane-tools')?.lastElementChild?.getAttribute('aria-label'), 'Close preview');
    for (const view of [shown()[0], shown()[2]]) {
      const header = view.querySelector<HTMLElement>('.workspace-pane-header')!;
      assert.equal(header.style.getPropertyValue('--label-color'), label.color);
      assert.ok(header.querySelector('[title="Project: Platform / Uploads"]'));
      assert.equal(header.querySelector('.label-pill')?.textContent, 'Work label');
    }
    assert.equal(shown()[1].querySelector('.workspace-pane-organization'), null);
    assert.ok(ui.getAllByRole('separator', { name: 'Resize side-by-side panes' }).every(divider => divider.getAttribute('aria-orientation') === 'vertical'));
    const preview = ui.getByRole('dialog', { name: 'File preview' });
    preview.tabIndex = -1; preview.focus();
    const order = shown().sort((a, b) => parseFloat(a.style.left) - parseFloat(b.style.left)).map(view => view.dataset.view);
    const from = order.indexOf(preview.closest<HTMLElement>('[data-view]')?.dataset.view);
    for (const step of [1, 2, 3]) {
      fireEvent.keyDown(dom.window.document.activeElement!, { key: 'F6' });
      assert.equal(dom.window.document.activeElement?.closest('[data-view]')?.getAttribute('data-view'), order[(from + step) % order.length]);
    }
    fireEvent.click(shown()[0].querySelector('[aria-label="Session details"]')!);
    const drawer = ui.getByRole('complementary', { name: 'Session details panel' });
    assert.ok(drawer.parentElement?.matches('[data-view="main"] > .workspace-pane-body'));
    fireEvent.click(ui.getByRole('tab', { name: 'Manage' }));
    assert.ok(within(drawer).getByRole('heading', { name: 'Maintenance' }));
    assert.equal(drawer.hidden, false);
    fireEvent.click(ui.getByRole('button', { name: 'Close session details' }));
    fireEvent.click(ui.getByRole('button', { name: 'Open or arrange sessions: Upload pipeline' }));
    fireEvent.click(await ui.findByRole('menuitem', { name: /New tab in this pane/ }));
    fireEvent.click(await ui.findByRole('button', { name: 'Unrelated' }));
    await ui.findByText('Transcript of other');
    assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/root?thread=child');
    assert.equal(shown().length, 3);
    const other = shown().find(view => view.dataset.view?.startsWith('session/'))!;
    // A tabbed pane header stays neutral and still names the focused tab's project.
    assert.ok(other.querySelector('.workspace-pane-header:not([data-organized]) [title="Project: Platform"]'));
    assert.equal(other.querySelector('.label-pill'), null);
    const draft = other.querySelector('textarea')!;
    const paneOptions = ui.getByRole('button', { name: 'Open or arrange sessions: Unrelated' });
    paneOptions.focus();
    fireEvent.keyDown(paneOptions, { key: 'Enter', ctrlKey: true, shiftKey: true });
    assert.equal(dom.window.document.activeElement === draft, true);
    fireEvent.change(draft, { target: { value: 'Notes for this session' } });
    fireEvent.click(within(within(other).getByRole('tablist', { name: 'Pane tabs' })).getByRole('tab', { name: 'Upload pipeline' }));
    fireEvent.click(ui.getByRole('tab', { name: 'Unrelated' }));
    assert.equal(other.querySelector('textarea') === draft, true);
    assert.equal(draft.value, 'Notes for this session');
    fireEvent.click(ui.getByRole('button', { name: 'Open or arrange sessions: Unrelated' }));
    fireEvent.click(await ui.findByRole('menuitem', { name: 'Move tab below' }));
    const splitTop = parseFloat(other.style.top);
    assert.ok(splitTop > 0);
    const stacked = ui.getByRole('separator', { name: 'Resize stacked panes' });
    assert.equal(stacked.getAttribute('aria-orientation'), 'horizontal');
    fireEvent.keyDown(stacked, { key: 'ArrowDown' });
    assert.ok(parseFloat(other.style.top) > splitTop);
    const main = shown().find(view => view.dataset.view === 'main')!;
    main.getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 400, 400);
    const payload = new Map<string, string>();
    const drag = { setData: (type: string, value: string) => payload.set(type, value), getData: (type: string) => payload.get(type) ?? '', get types() { return [...payload.keys()]; } };
    fireEvent.dragStart(other.querySelector('.workspace-grab')!, { dataTransfer: drag });
    const drop = createEvent.drop(main, { dataTransfer: drag });
    Object.defineProperties(drop, { clientX: { value: 200 }, clientY: { value: 200 } });
    fireEvent(main, drop);
    assert.equal(shown().length, 3);
    assert.equal(ui.getByRole('tab', { name: 'Unrelated' }).getAttribute('aria-selected'), 'true');
    fireEvent.click(ui.getByRole('button', { name: 'Close tab: Unrelated' }));
    assert.equal(other.isConnected, false);
    assert.equal(shown().length, 3);
  } finally { await restore(); }
});

test('active tab and sidebar rename the intended conversation, and Jump uses the saved title after reload', async () => {
  const { ui, fireEvent, requests, within, reload, restore } = await mount('https://coordinator.example/s/root?thread=child', { overrides: { other: { fields: { status: 'offline', controllable: false } } } });
  try {
    async function save(previous: string, title: string) {
      const dialog = within(await ui.findByRole('dialog', { name: 'Rename session' }));
      const input = dialog.getByRole('textbox', { name: 'Session name' }) as HTMLInputElement;
      assert.equal(input.value, previous);
      fireEvent.change(input, { target: { value: title } });
      fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    }
    fireEvent.click(await ui.findByRole('tab', { name: /^Upload pipeline\s*Flaky test$/ }));
    await save('Flaky test', 'Granite');
    fireEvent.click(await ui.findByRole('button', { name: 'Thread actions: Granite' }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'Rename session' }));
    fireEvent.click(await ui.findByRole('button', { name: 'Cancel' }));
    fireEvent.click(await ui.findByRole('button', { name: 'Sidebar actions: Unrelated' }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'Rename session' }));
    await save('Unrelated', 'Basalt');
    await ui.findByRole('button', { name: 'Sidebar actions: Basalt' });
    assert.deepEqual(requests.filter(r => r.body.action === 'rename').map(r => r.body.session), ['child', 'other']);
    reload();
    const tab = await ui.findByRole('tab', { name: /Granite/ });
    fireEvent.keyDown(tab, { key: 'k', ctrlKey: true });
    const search = await ui.findByRole('combobox', { name: 'Jump to session' });
    fireEvent.change(search, { target: { value: 'Basalt' } });
    assert.ok(within(search.closest('dialog')!).getByText('Basalt'));
  } finally { await restore(); }
});

test('sidebar overflow keeps the anchored layout menu and offers lifecycle actions for that row', async () => {
  const { dom, ui, requests, fireEvent, waitFor, restore } = await mount('https://coordinator.example/s/root?thread=child', { overrides: { other: { fields: { lifecycle: { end: true } } } } });
  try {
    const thread = await ui.findByRole('textbox', { name: 'Message thread Flaky test' });
    fireEvent.focusIn(thread);
    const label = 'Sidebar actions: Unrelated';
    const topLayer = new Set<HTMLElement>();
    dom.window.HTMLElement.prototype.showPopover = function () { topLayer.add(this); };
    dom.window.HTMLElement.prototype.hidePopover = function () { topLayer.delete(this); };
    const open = await ui.findByRole('button', { name: label });
    open.getBoundingClientRect = () => new dom.window.DOMRect(210, 160, 24, 24);
    fireEvent.click(open);
    const menu = ui.getByRole('menu', { name: label });
    assert.ok(menu.parentElement === dom.window.document.body, 'the menu escapes the virtual row');
    assert.ok(topLayer.has(menu) && menu.popover === 'manual', 'the menu escapes the notification stacking context');
    assert.equal(menu.style.top, '188px');
    Object.defineProperty(menu, 'offsetHeight', { value: dom.window.innerHeight - 80 });
    dom.window.dispatchEvent(new dom.window.Event('resize'));
    assert.equal(menu.style.maxHeight, '', 'no inline cap on tall menus');
    assert.equal(menu.style.top, '76px', 'use the full viewport when neither side of the trigger fits');
    assert.equal(open.getAttribute('aria-controls'), menu.id);
    for (const where of ['left', 'right', 'above', 'below']) assert.ok(ui.getByRole('menuitem', { name: `Split ${where}` }));
    assert.ok(ui.getByRole('menuitem', { name: 'End session' }));
    assert.ok(ui.getByRole('menuitem', { name: 'Archive from sidebar' }));
    assert.ok(ui.getByRole('menuitem', { name: 'End and archive session' }));
    fireEvent.keyDown(menu, { key: 'Escape' });
    assert.equal(ui.queryByRole('menu', { name: label }), null);
    assert.ok(dom.window.document.activeElement === open);
    fireEvent.keyDown(open, { key: 'ArrowDown' });
    fireEvent.click(ui.getByRole('menuitem', { name: 'New tab in this pane' }));
    await ui.findByText('Transcript of other');
    const tabs = ui.getByRole('tablist', { name: 'Pane tabs' });
    assert.match(tabs.textContent!, /Flaky test/);
    assert.match(tabs.textContent!, /Unrelated/);
    const calls: unknown[][] = [];
    dom.window.open = (...args) => { calls.push(args); return null; };
    fireEvent.click(open);
    fireEvent.click(ui.getByRole('menuitem', { name: 'New browser window' }));
    assert.deepEqual(calls, [['/s/other', '_blank', 'noopener,noreferrer']]);
    fireEvent.click(open);
    fireEvent.click(ui.getByRole('menuitem', { name: 'Split left' }));
    const other = ui.getByText('Transcript of other').closest<HTMLElement>('.workspace-view')!;
    assert.equal(other.style.left, '0px'); assert.ok(ui.getByRole('separator', { name: 'Resize side-by-side panes' }));
    fireEvent.click(open); fireEvent.click(ui.getByRole('menuitem', { name: 'Split above' }));
    assert.equal(other.style.top, '0px'); assert.ok(ui.getByRole('separator', { name: 'Resize stacked panes' }));
    assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/root?thread=child');
    fireEvent.click(open); fireEvent.click(ui.getByRole('menuitem', { name: 'End and archive session' }));
    await waitFor(() => assert.ok(requests.some(r => r.path.endsWith('/threads') && r.body.action === 'end_archive' && r.body.session === 'other')));
    await waitFor(() => assert.equal(other.isConnected, false), { timeout: 3000 });
    assert.ok(!ui.queryByText(/^End requested/));
  } finally { await restore(); }
});

test('pinned sidebar overflow creates a thread under that row and can unpin it without opening it', async () => {
  const { dom, ui, fireEvent, within, waitFor, requests, restore } = await mount('https://coordinator.example/', {
    pins: [{ machine: 'm', localId: 'other-local' }], overrides: { other: { fields: { review: { lastCompletedAt: 100, lastReviewedAt: 0 } } } },
  });
  try {
    const open = await ui.findByRole('button', { name: 'Sidebar actions: Unrelated' });
    assert.ok(open.closest('.workspace-session-row')?.querySelector('a.is-unread')?.textContent?.includes('Unread completion'));
    fireEvent.click(open);
    assert.ok(ui.getByRole('menuitem', { name: 'Unpin' }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'New thread' }));
    const dialog = ui.getByRole('dialog', { name: 'New thread' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Brief' }), { target: { value: 'Review the recordings' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create thread' }));
    await waitFor(() => assert.ok(requests.some(r => r.path.endsWith('/threads/create') && r.body.session === 'other' && r.body.brief === 'Review the recordings')));
    fireEvent.click(ui.getByRole('button', { name: 'Sidebar actions: Unrelated' }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'Unpin' }));
    await waitFor(() => assert.deepEqual(requests.find(r => r.path.endsWith('/pins'))?.body.pins, []));
    assert.equal(dom.window.location.pathname, '/');
  } finally { await restore(); }
});

test('the URL restores resized splits, focus and tabs without session storage, keeping preview paths private', async () => {
  const url = 'https://coordinator.example/s/root?thread=child';
  let shared = '';
  const { dom, ui, reload, fireEvent, within, waitFor, restore } = await mount(url, { overrides: { root: { fields: { files: true, filePreviews: true } } } });
  try {
    fireEvent.click(await ui.findByRole('button', { name: 'Open or arrange sessions: Flaky test' }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'Move tab below' }));
    fireEvent.keyDown(ui.getByRole('separator', { name: 'Resize stacked panes' }), { key: 'ArrowDown', shiftKey: true });
    const guide = await ui.findByText('Open guide');
    fireEvent.pointerDown(guide); fireEvent.click(guide);
    await ui.findByRole('article', { name: 'Markdown preview' });
    const child = ui.getByText('Transcript of child').closest<HTMLElement>('.workspace-view')!;
    fireEvent.click(within(child).getByRole('button', { name: 'Open or arrange sessions: Flaky test' }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'New tab in this pane' }));
    fireEvent.click(await ui.findByRole('button', { name: 'Unrelated' }));
    await ui.findByText('Transcript of other');
    const layout = () => [...dom.window.document.querySelectorAll<HTMLElement>('.workspace-view')].map(view => [view.dataset.view, view.hidden, view.dataset.focused, view.style.cssText, view.querySelector('.workspace-tabs')?.textContent]);
    const before = layout();
    assert.equal(dom.window.document.querySelector('.workspace-view[data-floating-preview]'), null);
    assert.equal(dom.window.document.querySelector('.workspace-view[data-focused]')?.getAttribute('data-kind'), 'session');
    shared = dom.window.location.href;
    assert.match(dom.window.location.hash, /^#layout=[\w-]{12}$/);
    const stored = dom.window.localStorage.getItem('starchoir.layout.v1.' + dom.window.location.hash.slice(8))!;
    assert.ok(!decodeURIComponent(stored).includes('guide.md'));
    const legacy = url + stored.slice(stored.indexOf('#layout=1.'));
    dom.window.sessionStorage.clear();
    reload();
    await ui.findByRole('article', { name: 'Markdown preview' });
    await waitFor(() => assert.deepEqual(layout(), before));
    const width = dom.window.innerWidth;
    Object.defineProperty(dom.window, 'innerWidth', { configurable: true, value: 390 });
    reload(); await ui.findByText('Transcript of other');
    assert.equal(ui.queryByRole('separator'), null);
    Object.defineProperty(dom.window, 'innerWidth', { configurable: true, value: width });
    reload(); await ui.findByRole('article', { name: 'Markdown preview' });
    await waitFor(() => assert.deepEqual(layout(), before));
    assert.equal(dom.window.location.href, shared);
    shared = legacy;
    assert.ok(!JSON.stringify(dom.window.localStorage).includes('starchoir.tab-workspace'));
  } finally { await restore(); }
  const linked = await mount(shared);
  try {
    await linked.ui.findByText('Transcript of other');
    assert.ok(linked.ui.getByRole('separator', { name: 'Resize stacked panes' }));
    assert.match(linked.dom.window.location.hash, /^#layout=[\w-]{12}$/);
    assert.equal(linked.ui.queryByRole('article', { name: 'Markdown preview' }), null);
  } finally { await linked.restore(); }
  const fresh = await mount(url);
  try { await fresh.ui.findByText('Transcript of child'); assert.equal(fresh.dom.window.document.querySelectorAll('.workspace-view').length, 2); assert.equal(fresh.ui.queryByRole('separator'), null); }
  finally { await fresh.restore(); }
});

test('a thread can split beside an unrelated session without opening its parent', async () => {
  const { dom, ui, fireEvent, waitFor, within, restore } = await mount('https://coordinator.example/s/other', { overrides: { child: { state: 'waiting_for_user' } } });
  try {
    const list = within(await waitFor(() => { const element = dom.window.document.querySelector<HTMLElement>('.session-list'); assert.ok(element); return element; }));
    fireEvent.click(await list.findByRole('button', { name: 'Sidebar actions: Flaky test' }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'Split right' }));
    const child = await ui.findByText('Transcript of child');
    assert.ok(ui.getByText('Transcript of other'));
    assert.equal(ui.queryByText('Transcript of root'), null);
    assert.ok(ui.getByRole('separator', { name: 'Resize side-by-side panes' }));
    fireEvent.click(dom.window.document.querySelector('.session-list a[href="/s/child"]')!);
    await waitFor(() => assert.ok(child.closest('.workspace-view[data-focused]')));
    assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/other');
  } finally { await restore(); }
});

test('preview replies collect file comments into one message without touching the hidden composer', async () => {
  const { ui, requests, waitFor, fireEvent, within, restore } = await mount('https://coordinator.example/s/root', { desktop: true,
    overrides: { root: { fields: { files: true, filePreviews: true }, transcript: '[First guide](/work/one.md) and [Second guide](/work/two.md)' } },
  });
  try {
    const composer = await ui.findByRole('textbox', { name: /^Message$/ }) as HTMLTextAreaElement;
    fireEvent.change(composer, { target: { value: 'Keep my draft' } });
    fireEvent.click(await ui.findByText('First guide'));
    const preview = await ui.findByRole('dialog', { name: 'File preview' });
    fireEvent.click(within(preview).getByRole('button', { name: 'Reply' }));
    fireEvent.change(await ui.findByRole('textbox', { name: 'Comment on /work/one.md' }), { target: { value: 'Shorten this' } });
    fireEvent.click(ui.getByRole('button', { name: 'Next file' }));
    const second = await ui.findByRole('textbox', { name: 'Comment on /work/two.md' });
    fireEvent.change(second, { target: { value: 'Keep this' } });
    fireEvent.click(ui.getByRole('button', { name: 'Review others' }));
    assert.equal((ui.getByRole('textbox', { name: '/work/one.md' }) as HTMLTextAreaElement).value, 'Shorten this');
    fireEvent.click(ui.getByRole('button', { name: 'Send 2 comments' }));
    await waitFor(() => assert.equal(ui.queryAllByRole('group', { name: 'File comments' }).length, 0));
    await waitFor(() => assert.deepEqual(requests.filter(r => r.path.endsWith('/control')).map(r => [r.body.session, r.body.control.text]), [
      ['root', '[one.md](</work/one.md>)\nShorten this\n\n[two.md](</work/two.md>)\nKeep this'],
    ]), { timeout: 5000 });
    assert.equal(composer.value, 'Keep my draft');
    const alerts = within(await ui.findByRole('region', { name: 'Session alerts' }));
    fireEvent.click(alerts.getByRole('button', { name: 'Dismiss' }));
  } finally { await restore(); }
});

test('session mentions, sidebar sessions and the active thread can be dropped into the center or edge of a pane', async () => {
  const { dom, ui, fireEvent, createEvent, restore } = await mount('https://coordinator.example/s/root', { desktop: true, overrides: { root: { transcript: '[Unrelated](starchoir-session:m/other-local)' } } });
  try {
    const mention = await ui.findByText('Unrelated', { selector: 'a.session-mention' });
    const main = dom.window.document.querySelector<HTMLElement>('.workspace-view[data-view="main"]')!;
    main.getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 400, 400);
    function drop(source: Element, x: number, expected: string) {
      assert.equal(source.getAttribute('draggable'), 'true');
      const payload = new Map<string, string>();
      const dataTransfer = { setData: (type: string, value: string) => payload.set(type, value), getData: (type: string) => payload.get(type) ?? '', get types() { return [...payload.keys()]; } };
      fireEvent.dragStart(source, { dataTransfer });
      for (const type of ['dragOver', 'drop'] as const) {
        const event = createEvent[type](main, { dataTransfer });
        Object.defineProperties(event, { clientX: { value: x }, clientY: { value: 200 } });
        fireEvent(main, event);
        if (type === 'dragOver') assert.equal(main.querySelector('.workspace-drop-target')?.getAttribute('data-placement'), expected);
      }
      fireEvent.dragEnd(source, { dataTransfer });
    }
    drop(mention, 200, 'tab');
    await ui.findByText('Transcript of other');
    assert.equal(main.hidden, true);
    fireEvent.click(ui.getByRole('tab', { name: 'Upload pipeline' }));
    const card = ui.getByRole('button', { name: 'Open thread Flaky test' });
    drop(card, 390, 'right');
    await ui.findByText('Transcript of child');
    assert.equal(main.hidden, false);
    assert.ok(ui.getByRole('separator', { name: 'Resize side-by-side panes' }));
    const childPane = ui.getByText('Transcript of child').closest<HTMLElement>('.workspace-view')!;
    fireEvent.click(card);
    assert.equal(childPane.hasAttribute('data-focused'), true);
    assert.equal(ui.getAllByText('Transcript of child').length, 1);
    drop(dom.window.document.querySelector('.session-list a[href="/s/child"]')!, 390, 'right');
    function checkFamily() {
      fireEvent.click(threadTrigger(childPane));
      const picker = ui.getByRole('dialog');
      assert.deepEqual([...picker.querySelectorAll('.thread-sheet-title')].map(row => row.textContent), ['Upload pipeline', 'Flaky test', 'Retry logic']);
      assert.equal(picker.querySelector('[aria-current] .thread-sheet-title')?.textContent, 'Flaky test');
      fireEvent.keyDown(picker, { key: 'Escape' });
    }
    checkFamily();
    drop(threadTrigger(childPane), 200, 'tab');
    assert.equal(main.hidden, true);
    assert.equal(childPane.hidden, false);
    assert.equal(childPane.querySelector('.workspace-tabs [aria-selected=true] .workspace-tab-title')?.textContent, 'Flaky test');
    checkFamily();
    assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/root');
  } finally { await restore(); }
});

test('a sidebar selection tabs into the focused pane and reactivates existing tabs without moving them', async () => {
  const { dom, ui, fireEvent, waitFor, restore } = await mount('https://coordinator.example/s/root', { extra: [['review', 'review-local', 'Review']] });
  try {
    const sidebar = (id: string) => dom.window.document.querySelector<HTMLAnchorElement>(`.session-list a[href="/s/${id}"]`)!;
    const mainInput = await ui.findByRole('textbox', { name: /^Message$/ });
    fireEvent.change(mainInput, { target: { value: 'Keep my draft' } });
    fireEvent.click(ui.getByRole('button', { name: 'Sidebar actions: Unrelated' }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'Split right' }));
    const right = (await ui.findByText('Transcript of other')).closest<HTMLElement>('.workspace-view')!;
    const bounds = right.style.cssText;
    fireEvent.focusIn(right.querySelector('textarea')!);
    assert.equal(right.hasAttribute('data-focused'), true);
    fireEvent.click(sidebar('review'));
    const replacement = (await ui.findByText('Transcript of review')).closest<HTMLElement>('.workspace-view')!;
    assert.equal(right.hidden, true);
    assert.ok(replacement.querySelector('[aria-label="Close tab: Unrelated"]'));
    assert.equal(replacement.style.cssText, bounds);
    assert.equal(replacement.hasAttribute('data-focused'), true);
    assert.equal(sidebar('review').getAttribute('aria-current'), 'page');
    assert.ok(sidebar('review').classList.contains('selected'));
    assert.equal(sidebar('root').getAttribute('aria-current'), null);
    assert.equal(replacement.querySelector('.pane-heading')?.getAttribute('aria-label'), 'Session: Review');
    assert.match(dom.window.document.title, /^\[2\] Review, Upload pipeline · /);
    assert.equal(dom.window.location.pathname, '/s/root');
    assert.equal((mainInput as HTMLTextAreaElement).value, 'Keep my draft');
    fireEvent.click(sidebar('root'));
    await waitFor(() => assert.ok(mainInput.closest('.workspace-view[data-focused]')));
    assert.notEqual(mainInput.closest<HTMLElement>('.workspace-view')?.style.cssText, bounds);
    assert.equal(replacement.hidden, false);
    assert.equal((mainInput as HTMLTextAreaElement).value, 'Keep my draft');
    assert.ok(ui.getByText('Transcript of review'));
    fireEvent.click(sidebar('child'));
    await waitFor(() => assert.ok(dom.window.document.querySelector('.workspace-view[data-focused] [aria-label="Close tab: Upload pipeline"]')));
    assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/root');
    assert.equal(sidebar('child').getAttribute('aria-current'), 'page');
    assert.match(dom.window.document.title, /^\[2\] Flaky test, Review · /);
    assert.equal(dom.window.document.querySelector('.workspace-view[data-focused] .pane-heading')?.getAttribute('aria-label'), 'Session: Flaky test');
    assert.ok(await ui.findByText('Transcript of child'));
    assert.ok(ui.getByText('Transcript of review'));
  } finally { await restore(); }
});

test('Cmd+K opens in the focused pane and reactivates existing tabs without changing the route', async () => {
  const { dom, ui, act, fireEvent, waitFor, restore } = await mount('https://coordinator.example/s/root', { extra: [['review', 'review-local', 'Review']] });
  try {
    const mainInput = await ui.findByRole('textbox', { name: /^Message$/ });
    const main = mainInput.closest<HTMLElement>('.workspace-view')!;
    fireEvent.change(mainInput, { target: { value: 'Keep my draft' } });
    fireEvent.click(ui.getByRole('button', { name: 'Sidebar actions: Unrelated' }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'Split right' }));
    const right = (await ui.findByText('Transcript of other')).closest<HTMLElement>('.workspace-view')!;
    const rightInput = right.querySelector('textarea')!;
    const bounds = right.style.cssText;
    await act(async () => rightInput.focus());

    function jump(from: Element, query: string) {
      fireEvent.keyDown(from, { key: 'k', metaKey: true });
      const picker = ui.getByRole('combobox', { name: 'Jump to session' });
      fireEvent.change(picker, { target: { value: query } });
      fireEvent.keyDown(picker, { key: 'Enter' });
    }
    jump(rightInput, 'Review');
    const review = (await ui.findByText('Transcript of review')).closest<HTMLElement>('.workspace-view')!;
    assert.equal(right.hidden, true);
    assert.equal(review.style.cssText, bounds);
    assert.ok(review.querySelector('[aria-label="Close tab: Unrelated"]'));
    const reviewInput = review.querySelector('textarea')!;
    assert.equal(dom.window.document.activeElement, reviewInput);
    assert.equal(main.hidden, false);
    jump(reviewInput, 'Upload pipeline');
    await waitFor(() => assert.equal(main.hasAttribute('data-focused'), true));
    assert.equal(dom.window.document.activeElement, mainInput);
    assert.equal(review.hidden, false);
    assert.equal(dom.window.location.pathname, '/s/root');
    assert.equal((mainInput as HTMLTextAreaElement).value, 'Keep my draft');
  } finally { await restore(); }
});

test('changing the main pane preserves a thread already open in a separate split', async () => {
  const { dom, ui, fireEvent, waitFor, restore } = await mount('https://coordinator.example/s/root?thread=child');
  try {
    fireEvent.click(await ui.findByRole('button', { name: 'Open or arrange sessions: Flaky test' }));
    fireEvent.click(await ui.findByRole('menuitem', { name: 'Move tab right' }));
    const child = await ui.findByRole('textbox', { name: 'Message thread Flaky test' });
    const bounds = child.closest<HTMLElement>('.workspace-view')?.style.cssText;
    fireEvent.change(child, { target: { value: 'Thread draft' } });
    fireEvent.focusIn(await ui.findByRole('textbox', { name: /^Message$/ }));
    fireEvent.click(dom.window.document.querySelector('.session-list a[href="/s/other"]')!);
    await ui.findByText('Transcript of other');
    assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/root?thread=child');
    const continued = (await ui.findByText('Transcript of child')).closest<HTMLElement>('.workspace-view')!;
    assert.equal(continued.style.cssText, bounds);
    assert.equal(continued.querySelector('textarea')?.value, 'Thread draft');
    assert.ok(ui.getByRole('separator', { name: 'Resize side-by-side panes' }));
  } finally { await restore(); }
});

test('a parent opened as a secondary pane has its thread menu and opens a child beside its own tab', async () => {
  const { dom, ui, fireEvent, within, restore } = await mount('https://coordinator.example/s/other');
  try {
    fireEvent.click(await ui.findByRole('button', { name: 'Sidebar actions: Upload pipeline' }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'Split right' }));
    const parent = (await ui.findByText('Transcript of root')).closest<HTMLElement>('.workspace')!;
    fireEvent.click(threadTrigger(parent));
    const picker = within(ui.getByRole('dialog'));
    assert.ok(picker.getByRole('button', { current: 'page', name: /Upload pipeline/ }));
    fireEvent.click(picker.getByRole('button', { name: /Flaky test/ }));
    const child = (await ui.findByText('Transcript of child')).closest<HTMLElement>('.workspace-view')!;
    assert.equal(child.getAttribute('data-focused'), 'true');
    assert.ok(within(within(child).getByRole('tablist', { name: 'Pane tabs' })).getByRole('tab', { name: 'Upload pipeline' }));
    fireEvent.click(threadTrigger(child));
    assert.ok(within(ui.getByRole('dialog')).getByRole('button', { current: 'page', name: /Flaky test/ }));
    fireEvent.keyDown(ui.getByRole('dialog'), { key: 'Escape' });
    fireEvent.keyDown(child.querySelector('textarea')!, { key: 'ArrowDown', altKey: true, shiftKey: true });
    const sibling = (await ui.findByText('Transcript of second')).closest<HTMLElement>('.workspace-view')!;
    fireEvent.click(threadTrigger(sibling));
    const siblings = within(ui.getByRole('dialog'));
    assert.ok(siblings.getByRole('button', { current: 'page', name: /Retry logic/ }));
    fireEvent.click(siblings.getByRole('button', { name: /Flaky test/ }));
    assert.equal(child.getAttribute('data-focused'), 'true');
    assert.ok(ui.getByText('Transcript of other'));
    assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/other');
  } finally { await restore(); }
});

test('a directly opened grandchild and its ancestors share one family menu without opening the whole family', async () => {
  const { dom, ui, within, fireEvent, restore } = await mount('https://coordinator.example/s/nested', {
    extra: [['nested', 'nested-local', 'Nested session']], overrides: { nested: { fields: { thread: { parent: { machine: 'm', localId: 'child-local' }, title: 'Nested check', createdAt: 2 } } } },
  });
  try {
    async function menu(id: string, title: string) {
      const pane = (await ui.findByText(`Transcript of ${id}`)).closest<HTMLElement>('.workspace')!;
      fireEvent.click(threadTrigger(pane));
      const picker = ui.getByRole('dialog');
      assert.deepEqual([...picker.querySelectorAll('.thread-sheet-title')].map(row => row.textContent), ['Upload pipeline', 'Flaky test', 'Nested check', 'Retry logic']);
      assert.equal(picker.querySelector('[aria-current] .thread-sheet-title')?.textContent, title);
      return within(picker);
    }
    const child = await menu('nested', 'Nested check');
    assert.equal(ui.queryByText('Transcript of root'), null);
    fireEvent.click(child.getByRole('button', { name: /Flaky test/ }));
    const parent = await menu('child', 'Flaky test');
    fireEvent.click(parent.getByRole('button', { name: /Upload pipeline/ }));
    await menu('root', 'Upload pipeline');
    assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/nested');
  } finally { await restore(); }
});

test('a thread parameter outside the family is dropped and the main composer keeps its menu', async () => {
  const { ui, dom, waitFor, restore } = await mount('https://coordinator.example/s/root?thread=other');
  try {
    await waitFor(() => assert.equal(dom.window.location.search, ''));
    assert.equal(dom.window.location.pathname, '/s/root');
    assert.equal(await ui.findByRole('button', { name: 'Threads' }), threadTrigger(dom.window.document.getElementById('workspace')!));
    assert.equal(dom.window.document.querySelector('.thread-lane'), null);
  } finally { await restore(); }
});

test('the switch dialog can choose a catalog model or type an unlisted one before launch', async () => {
  const { ui, requests, fireEvent, waitFor, within, restore } = await mount('https://coordinator.example/s/root', {
    harnessSwitches: [], overrides: { root: { fields: { advancedControls: true, lifecycle: { end: true } } } },
    organization: { harnessHandoff: true, launchTargets: [{ id: 'm', harnesses: ['codex'] }], modelLists: { 'm/codex': ['codex/fast'] } },
  });
  try {
    fireEvent.click(await ui.findByRole('button', { name: /Switch harness \(current: Pi\)/ }));
    fireEvent.click(await ui.findByRole('menuitem', { name: 'Codex' }));
    const dialog = within(await ui.findByRole('dialog', { name: 'Switch to Codex' }));
    fireEvent.click(dialog.getByRole('combobox', { name: 'Model' }));
    fireEvent.click(dialog.getByRole('option', { name: /fast/ }));
    assert.equal((dialog.getByLabelText('Model') as HTMLInputElement).value, 'codex/fast');
    fireEvent.click(dialog.getByText('Enter name'));
    fireEvent.change(dialog.getByLabelText('Model'), { target: { value: 'codex/new' } });
    fireEvent.click(dialog.getByRole('checkbox'));
    fireEvent.click(dialog.getByText('Switch harness'));
    await waitFor(() => assert.deepEqual(requests.filter(row => row.path.endsWith('/launch')).map(({ body }) => [body.handoffFrom, body.harness, body.model, body.hold]), [['root', 'codex', 'codex/new', true]]));
    await waitFor(() => assert.ok(!Object.keys(window.sessionStorage).some(key => key.startsWith('starchoir-switch:'))));
    assert.equal(ui.queryByText(/Switch requested\. Waiting for coordinator status/), null);
  } finally { await restore(); }
});

test('linked handoffs accept a model without a catalog and wait for its receipt before sending context', async () => {
  const { dom, ui, fireEvent, waitFor, render, restore } = await mount('https://coordinator.example/s/root');
  try {
    await ui.findByText('Transcript of root');
    const React = await import('react');
    const { HandoffReview } = await import('../apps/web/src/HarnessPicker.tsx');
    const source = { machine: 'm', localId: 'codex:source', id: 'from' };
    const target = { id: 'to', machine: 'm', localId: 'new', summary: { cwd: '/work' }, controllable: true, status: 'online', handoffFrom: source.localId };
    const sent: any[] = [];
    const props = { intent: { source, kind: 'pi' as const, cwd: '/work', destination: target.id }, returnFocus: { current: null }, sessions: [target],
      available: true, disabled: false, close() {}, open() {}, request: async (path: string, body?: any) => { if (path === 'control') sent.push(body); return { status: 'accepted' }; } };
    const review = render(React.createElement(HandoffReview, { ...props, commands: [] }));
    const field = dom.window.document.querySelector('input[placeholder="Harness default or provider/model"]')!;
    fireEvent.change(field, { target: { value: 'provider/new' } });
    fireEvent.click(review.getByRole('button', { name: 'Continue in Pi' }));
    await waitFor(() => assert.deepEqual(sent.map(row => row.control), [{ kind: 'model', provider: 'provider', modelId: 'new' }]));
    review.rerender(React.createElement(HandoffReview, { ...props, commands: [{ id: sent[0].id, session: target.id, status: 'invoked' }] }));
    await waitFor(() => assert.deepEqual(sent.map(row => row.control.kind), ['model', 'source_archive']));
  } finally { await restore(); }
});

test('an expired model choice can be retried without starting a second session', async () => {
  const { ui, requests, fireEvent, waitFor, restore } = await mount('https://coordinator.example/s/root', {
    extra: [['dest', 'new-pi', 'Destination']],
    harnessSwitches: [{ id: 'expired', logical: 'root', source: 'root', destination: 'dest', switched: 0, phase: 'held', reason: 'Model: rejected_expired', pending: 0, hold: 1, harness: 'pi', model: 'vendor/new' }],
  });
  try {
    fireEvent.click(await ui.findByRole('button', { name: 'Retry model change' }));
    await waitFor(() => assert.deepEqual(requests.filter(row => row.path.endsWith('/switch-retry-model') || row.path.endsWith('/launch')).map(row => row.body), [{ id: 'expired' }]));
  } finally { await restore(); }
});

test('a completed switch shows the new harness and lets the user send deferred history separately', async () => {
  const { ui, requests, fireEvent, waitFor, restore } = await mount('https://coordinator.example/s/root', {
    extra: [['dest', 'new-pi', 'Switched thread']],
    harnessSwitches: [{ id: 'waiting', logical: 'root', source: 'root', destination: 'dest', switched: 1, phase: 'complete', reason: '', pending: 0, hold: 1, harness: 'pi', model: 'vendor/new' }],
  });
  try {
    const banner = await ui.findByRole('region', { name: 'Harness switch' });
    assert.ok(banner.closest('.composer-area')); assert.match(banner.textContent!, /Pi is ready.*vendor\/new/);
    assert.equal(ui.getByLabelText('Message').getAttribute('placeholder'), 'Message Pi…');
    assert.equal(ui.queryByLabelText('Delivery mode'), null);
    await ui.findByText('Transcript of dest');
    assert.ok(ui.getByRole('button', { name: 'Switch harness (current: Pi)' }));
    fireEvent.click(ui.getByRole('button', { name: 'Send history now' }));
    await waitFor(() => assert.deepEqual(requests.filter(row => row.path.endsWith('/switch-finish')).map(row => row.body), [{ id: 'waiting' }]));
  } finally { await restore(); }
});

test('the first switch message uses the latest keystroke and bypasses the regular outbox', async () => {
  const { ui, requests, fireEvent, waitFor, restore } = await mount('https://coordinator.example/s/root', {
    harnessSwitches: [{ id: 'held', logical: 'root', source: 'root', destination: null, switched: 0, phase: 'waiting', reason: '', pending: 0 }],
  });
  try {
    const field = await ui.findByLabelText('Message') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'Use' } });
    fireEvent.change(field, { target: { value: 'Use the latest draft' } });
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    await waitFor(() => assert.equal(field.value, ''));
    assert.deepEqual(requests.filter(row => row.path.endsWith('/switch-input') || row.path.endsWith('/control')).map(({ body }) => [body.handoff, body.text]), [['held', 'Use the latest draft']]);
  } finally { await restore(); }
});

test('a switched session keeps its secondary pane, tab order and remembered slot', async () => {
  const extra: [string, string, string][] = [['review', 'review-local', 'Review']];
  const harnessSwitches: HarnessSwitch[] = [];
  const { dom, ui, fireEvent, waitFor, within, reload, restore } = await mount('https://coordinator.example/s/root', { extra, harnessSwitches });
  try {
    const sidebar = (id: string) => dom.window.document.querySelector<HTMLAnchorElement>(`.session-list a[href="/s/${id}"]`)!;
    await ui.findByText('Transcript of root');
    fireEvent.click(ui.getByRole('button', { name: 'Sidebar actions: Unrelated' }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'Split right' }));
    const original = (await ui.findByText('Transcript of other')).closest<HTMLElement>('.workspace-view')!;
    const slot = original.dataset.view, bounds = original.style.cssText;
    fireEvent.focusIn(original.querySelector('textarea')!);
    fireEvent.click(sidebar('review'));
    const review = (await ui.findByText('Transcript of review')).closest<HTMLElement>('.workspace-view')!;
    assert.equal(review.style.cssText, bounds);
    assert.ok(original.hidden);

    extra.push(['successor', 'claude:successor', 'Switched to Claude']);
    harnessSwitches.push({ id: 'switch', logical: 'other', source: 'other', destination: 'successor', phase: 'draining', switched: 1, reason: '', pending: 0 });
    dom.window.dispatchEvent(new dom.window.Event('online'));
    await waitFor(() => assert.ok(within(review).getByRole('tab', { name: 'Switched to Claude' })));
    assert.equal(review.hasAttribute('data-focused'), true);
    assert.ok(original.hidden);
    fireEvent.click(sidebar('successor'));
    const successor = (await ui.findByText('Transcript of successor')).closest<HTMLElement>('.workspace-view')!;
    assert.ok(successor === original, 'the original pane stays mounted');
    assert.equal(successor.style.cssText, bounds);
    const tabs = within(within(successor).getByRole('tablist', { name: 'Pane tabs' })).getAllByRole('tab');
    assert.deepEqual(tabs.map(tab => tab.textContent), ['Switched to Claude', 'Review']);
    assert.equal(sidebar('successor').getAttribute('aria-current'), 'page');
    assert.ok(ui.getByText('Transcript of root'));
    reload();
    const restored = (await ui.findByText('Transcript of successor')).closest<HTMLElement>('.workspace-view')!;
    assert.equal(restored.dataset.view, slot);
    assert.equal(restored.style.cssText, bounds);
    assert.ok(within(restored).getByRole('tab', { name: 'Review' }));
  } finally { await restore(); }
});

test('a thread keeps its split while the switch stages and replaces its runtime without stealing focus', async () => {
  const extra: [string, string, string][] = [];
  const harnessSwitches: HarnessSwitch[] = [];
  const thread = { parent: { machine: 'm', localId: 'root-local' }, title: 'Flaky test', creator: 'operator', archived: false, createdAt: 1 };
  const overrides = { root: { summary: { name: 'Upload pipeline' } }, child: { fields: { thread } }, successor: { fields: { thread } } };
  const { dom, ui, fireEvent, waitFor, restore } = await mount('https://coordinator.example/s/root?thread=child', { extra, harnessSwitches, overrides });
  try {
    fireEvent.click(await ui.findByRole('button', { name: 'Open or arrange sessions: Flaky test' }));
    fireEvent.click(await ui.findByRole('menuitem', { name: 'Move tab right' }));
    const pane = (await ui.findByText('Transcript of child')).closest<HTMLElement>('.workspace-view')!;
    const bounds = pane.style.cssText;
    const mainInput = await ui.findByRole('textbox', { name: /^Message$/ });
    fireEvent.focusIn(mainInput);
    extra.push(['successor', 'agy:successor', 'Switched thread']);
    overrides.child.fields.thread = { ...thread, archived: true };
    overrides.root.summary.name = 'Parent after registration';
    const sw: HarnessSwitch = { id: 'switch', logical: 'child', source: 'child', destination: 'successor', phase: 'archive', switched: 0, reason: '', pending: 0 };
    harnessSwitches.push(sw); dom.window.dispatchEvent(new dom.window.Event('online'));
    await waitFor(() => assert.equal(mainInput.closest('.workspace-view')?.querySelector('.pane-heading')?.getAttribute('aria-label'), 'Session: Parent after registration'));
    assert.equal(dom.window.location.search, '?thread=child');
    assert.equal(pane.hidden, false);
    assert.equal(pane.style.cssText, bounds);
    sw.phase = 'draining'; sw.switched = 1; dom.window.dispatchEvent(new dom.window.Event('online'));
    assert.ok((await ui.findByText('Transcript of successor')).closest('.workspace-view') === pane, 'the same thread pane displays the replacement');
    assert.equal(pane.style.cssText, bounds);
    assert.ok(mainInput.closest('.workspace-view[data-focused]'));
    assert.equal(dom.window.location.search, '?thread=successor');
  } finally { await restore(); }
});

test('threads stay open when a switched main session is replaced by its canonical URL', async () => {
  const { dom, ui, waitFor, fireEvent, restore } = await mount('https://coordinator.example/s/root?thread=child', {
    extra: [['original', 'original-local', 'Original main']],
    overrides: { child: { fields: { thread: { parent: { machine: 'm', localId: 'original-local' }, title: 'Flaky test', creator: 'operator', archived: false, createdAt: 1 } } } },
    harnessSwitches: [{ id: 'switch', logical: 'original', source: 'original', destination: 'root', phase: 'complete', switched: 1, reason: '', pending: 0 }],
  });
  try {
    await waitFor(() => assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/original?thread=child'));
    await ui.findByLabelText('Message thread Flaky test');
    fireEvent.click(ui.getByRole('button', { name: 'Close tab: Flaky test' }));
    await waitFor(() => assert.equal(dom.window.location.search, ''));
    fireEvent.click(ui.getByRole('button', { name: 'Threads' }));
    fireEvent.click(ui.getByRole('dialog').querySelectorAll('button.thread-sheet-row')[1]);
    await waitFor(() => assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/original?thread=child'));
    await ui.findByLabelText('Message thread Flaky test');
  } finally { await restore(); }
});

test('pinned threads show as one family under their root; reordering and unpinning write root pins', async () => {
  const ref = (localId: string) => ({ machine: 'm', localId });
  const { ui, dom, requests, waitFor, fireEvent, createEvent, restore } = await mount('https://coordinator.example/s/child', { pins: [ref('second-local'), ref('other-local'), ref('child-local')], extra: [['loose', 'loose-local', 'Loose ends']], desktop: true });
  try {
    const doc = dom.window.document;
    const links = () => [...doc.querySelectorAll<HTMLAnchorElement>('.session-list a.session-row')];
    await waitFor(() => assert.deepEqual(links().map(link => link.getAttribute('href')), ['/s/root', '/s/child', '/s/second', '/s/other', '/s/loose']));
    assert.equal(ui.getByRole('heading', { name: /Pinned/ }).textContent, 'Pinned2');
    assert.deepEqual([...doc.querySelectorAll('.session-list a.session-row.selected')].map(link => link.getAttribute('href')), ['/s/child']);
    const transfer = { types: ['application/x-starchoir-session'], setData() {}, getData() { return ''; }, effectAllowed: '', dropEffect: '' };
    fireEvent.dragStart(links()[3], { dataTransfer: transfer });
    await new Promise(resolve => setTimeout(resolve, 10));
    // jsdom has no DragEvent, so the pointer position is set on the event: above the middle of the root row.
    const drop = createEvent.drop(links()[0], { dataTransfer: transfer }); Object.defineProperty(drop, 'clientY', { value: -1 }); fireEvent(links()[0], drop);
    await waitFor(() => assert.deepEqual(requests.filter(request => request.path.endsWith('/pins')).map(request => request.body.pins), [[ref('other-local'), ref('root-local')]]));
    fireEvent.click(await waitFor(() => ui.getByRole('button', { name: 'Session actions: Flaky test' })));
    fireEvent.click(await ui.findByRole('menuitem', { name: 'Unpin' }));
    await waitFor(() => assert.deepEqual(requests.filter(request => request.path.endsWith('/pins')).at(-1)!.body.pins, [ref('other-local')]));
    await waitFor(() => assert.equal(links().filter(link => link.getAttribute('href') === '/s/root').length, 1));
  } finally { await restore(); }
});

test('pinned sub-threads stay under their parent in both the closed and open family', async () => {
  const { dom, waitFor, fireEvent, restore } = await mount('https://coordinator.example/s/other', {
    pins: [{ machine: 'm', localId: 'root-local' }], extra: [['deep', 'deep-local', 'Deep session'], ['quiet', 'quiet-local', 'Quiet session']],
    overrides: {
      deep: { state: 'waiting_for_user', fields: { thread: { parent: { machine: 'm', localId: 'child-local' }, title: 'Review logs', creator: 'agent', createdAt: 3 } } },
      quiet: { fields: { thread: { parent: { machine: 'm', localId: 'child-local' }, title: 'Extra checks', creator: 'agent', createdAt: 4 } } },
    },
  });
  try {
    const list = () => dom.window.document.querySelector('.session-list')!;
    const root = () => list().querySelector('a[href="/s/root"]')!;
    const group = () => list().querySelector('.thread-group[aria-label="Threads of Flaky test"]');
    const rows = () => [...list().querySelectorAll('a.session-row')].map(link => link.getAttribute('href'));
    await waitFor(() => assert.deepEqual(rows(), ['/s/root', '/s/child', '/s/deep', '/s/other']));
    assert.ok(group()?.previousElementSibling?.querySelector(':scope > a.thread-context[href="/s/child"]'));
    assert.equal(group()?.querySelector('a > .sidebar-row-line > strong')?.textContent, 'Review logs');
    assert.equal(root().querySelectorAll('.thread-dot').length, 2);
    fireEvent.click(root());
    await waitFor(() => assert.deepEqual(rows(), ['/s/root', '/s/child', '/s/deep', '/s/quiet', '/s/second', '/s/other']));
    assert.ok(group()?.previousElementSibling?.querySelector(':scope > a:not(.thread-context)'));
    const toggle = (id: string) => list().querySelector<HTMLButtonElement>(`button.thread-group-toggle:has(+ a[href="/s/${id}"])`)!;
    fireEvent.click(toggle('child'));
    assert.deepEqual(rows(), ['/s/root', '/s/child', '/s/second', '/s/other']);
    assert.equal(toggle('child').getAttribute('aria-expanded'), 'false');
    assert.equal(toggle('child').nextElementSibling!.querySelectorAll('.thread-dot').length, 2);
    fireEvent.click(toggle('root')); fireEvent.click(toggle('root'));
    assert.deepEqual(rows(), ['/s/root', '/s/child', '/s/second', '/s/other']);
    fireEvent.click(toggle('child'));
    fireEvent.click(group()!.querySelector('a[href="/s/deep"]')!);
    await waitFor(() => assert.ok(group()?.querySelector('a.selected[href="/s/deep"]')));
    assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/other');
    assert.equal(dom.window.document.querySelectorAll('.workspace-view').length, 3);
    assert.equal(dom.window.document.querySelector('.workspace-view[data-focused] .pane-heading')?.getAttribute('aria-label'), 'Session: Review logs');
  } finally { await restore(); }
});

test('an inactive family is as recent as its latest thread, lists only threads needing attention and shows the rest as dots', async () => {
  const now = Date.now(), day = 86_400_000;
  const { dom, waitFor, restore } = await mount('https://coordinator.example/s/other', { overrides: { root: { orderAt: now - 10 * day }, child: { orderAt: now - 60_000, state: 'working' }, second: { orderAt: now - 20 * day, state: 'waiting_for_user' }, other: { orderAt: now - 3 * day } } });
  try {
    const doc = dom.window.document;
    const rows = () => [...doc.querySelectorAll('.session-list .sidebar-group-header, .session-list a.session-row')].map(item => item.matches('a') ? item.getAttribute('href') : item.querySelector('.sidebar-group-title')!.textContent);
    await waitFor(() => assert.deepEqual(rows(), ['Recently active', '/s/root', '/s/second', 'Last 7 days', '/s/other']));
    const root = doc.querySelector<HTMLAnchorElement>('.session-list a.session-row[href="/s/root"]')!;
    assert.ok(root.title.includes(`Last activity: ${new Date(now - 60_000).toLocaleString()}.`), root.title);
    assert.equal(root.querySelector('.status-dot:not(.thread-dot)')!.classList.contains('idle'), true);
    assert.deepEqual([...root.querySelectorAll('.thread-dot')].map(dot => [dot.getAttribute('aria-label'), dot.classList.contains('busy')]), [['Flaky test: Busy', true]]);
  } finally { await restore(); }
});

test('a coordinator archive hides a pinned session until restored without discarding the pin', async () => {
  const { dom, ui, waitFor, fireEvent, requests, restore } = await mount('https://coordinator.example/s/other', {
    desktop: true, pins: [{ machine: 'm', localId: 'other-local' }],
    overrides: { other: { fields: { thread: { archived: true, creator: 'operator', createdAt: 1 } } } },
  });
  try {
    const menu = await ui.findByRole('button', { name: /^Session actions: / });
    const row = () => dom.window.document.querySelector('.session-list a[href="/s/other"]');
    assert.ok(!row(), 'archived row starts hidden');
    fireEvent.click(menu); fireEvent.click(await ui.findByRole('menuitem', { name: 'Restore to sidebar' }));
    await waitFor(() => assert.ok(row()));
    assert.ok(ui.getByRole('heading', { name: /Pinned/ }));
    fireEvent.click(menu); fireEvent.click(await ui.findByRole('menuitem', { name: 'Archive from sidebar' }));
    await waitFor(() => assert.ok(!row(), 'archive hides the restored row'));
    assert.deepEqual(requests.filter(request => request.path.endsWith('/threads')).map(request => request.body.archived), [false, true]);
    assert.ok(!requests.some(request => request.path.endsWith('/pins')));
  } finally { await restore(); }
});

test('a connection filter does not open a family: its threads stay dots on the root line', async () => {
  const { dom, waitFor, restore } = await mount('https://coordinator.example/s/other', { filters: { connection: 'connected' } });
  try {
    const doc = dom.window.document;
    await waitFor(() => assert.deepEqual([...doc.querySelectorAll('.session-list a.session-row')].map(item => item.getAttribute('href')).sort(), ['/s/other', '/s/root']));
    assert.equal(doc.querySelectorAll('.session-list a.session-row[href="/s/root"] .thread-dot').length, 2);
  } finally { await restore(); }
});

test('selecting a pinned thread family keeps the selection in the Pinned copy, and the family is not listed again', async () => {
  const { dom, waitFor, fireEvent, restore } = await mount('https://coordinator.example/s/other', { pins: [{ machine: 'm', localId: 'child-local' }], extra: [['loose', 'loose-local', 'Loose ends']] });
  try {
    const doc = dom.window.document;
    const items = () => [...doc.querySelectorAll('.session-list .sidebar-group-header, .session-list a.session-row')].map(item => item.matches('a') ? `${item.getAttribute('href')}${item.classList.contains('selected') ? '*' : ''}` : item.querySelector('.sidebar-group-title')!.textContent);
    await waitFor(() => assert.deepEqual(items(), ['Pinned', '/s/root', 'Recently active', '/s/loose', '/s/other*']));
    fireEvent.click(doc.querySelector('.session-list a.session-row[href="/s/root"]')!);
    await waitFor(() => assert.deepEqual(items(), ['Pinned', '/s/root*', '/s/child', '/s/second', 'Recently active', '/s/loose', '/s/other']));
    fireEvent.click(doc.querySelector('.session-list a.session-row[href="/s/child"]')!);
    assert.equal(dom.window.location.pathname + dom.window.location.search, '/s/other');
    await waitFor(() => assert.deepEqual(items(), ['Pinned', '/s/root', '/s/child*', '/s/second', 'Recently active', '/s/loose', '/s/other']));
  } finally { await restore(); }
});

test('on a phone, the sidebar replaces the pane header and returning restores the same workspace', async () => {
  const { ui, dom, waitFor, fireEvent, within, restore } = await mount('https://coordinator.example/s/root?thread=child', { phone: true });
  try {
    const doc = dom.window.document;
    const find = (selector: string) => waitFor(() => { const element = doc.querySelector(selector); assert.ok(element, `${selector} in ${[...doc.querySelectorAll('.session-list a')].map(link => link.getAttribute('href'))}`); return element; });
    // A phone has no sessions button in the header: a swipe from the edge opens the sidebar.
    assert.equal(ui.queryAllByRole('button', { name: 'Show sessions' }).length, 0);
    const lane = await waitFor(() => { const element = doc.querySelector<HTMLElement>('.thread-lane .session-scroll') ?? doc.querySelector<HTMLElement>('.thread-lane'); assert.ok(element); return element; });
    fireEvent.touchStart(lane, { touches: [{ identifier: 1, clientX: 20, clientY: 300 }] });
    fireEvent.touchEnd(lane, { touches: [], changedTouches: [{ identifier: 1, clientX: 120, clientY: 305 }] });
    const sidebar = doc.getElementById('session-sidebar')!, workspace = doc.querySelector('.workspace-tiling')!;
    const back = () => ui.getByRole('button', { name: 'Back to workspace' });
    await waitFor(() => assert.equal(doc.activeElement, back()));
    assert.equal(sidebar.hasAttribute('inert'), false);
    assert.equal(workspace.hasAttribute('inert'), true);
    assert.equal(workspace.querySelector('.sessions-toggle'), null);
    assert.equal(back().closest('header'), sidebar.querySelector('header'));
    assert.ok(sidebar.querySelector('button[aria-label="Jump to session"]'));
    fireEvent.click(await find('.session-list a.session-row[href="/s/child"]'));
    assert.equal(dom.window.location.search, '?thread=child');
    await waitFor(() => assert.equal(sidebar.hasAttribute('inert'), true));
    assert.equal(workspace.hasAttribute('inert'), false);
    const input = await ui.findByRole('textbox', { name: 'Message thread Flaky test' }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'Draft stays here' } });
    assert.ok(ui.getByRole('button', { name: 'Threads' }));
    const pane = workspace.querySelector<HTMLElement>('.workspace-view[data-focused][data-compact]')!;
    assert.equal(pane.querySelector('.nav-session-name')?.textContent, 'Flaky test');
    assert.equal(doc.querySelector('.session-list a[aria-current="page"]')?.getAttribute('href'), '/s/child');
    assert.ok(pane.querySelector('[aria-label="Jump to session"]'));
    const tools = pane.querySelector<HTMLElement>('.workspace-pane-tools')!;
    for (const name of ['Session details', 'Thread actions: Flaky test', 'Open or arrange sessions: Flaky test', 'Close pane: Flaky test']) assert.ok(tools.querySelector(`[aria-label="${name}"]`));
    const sheet = doc.createElement('style'); sheet.textContent = readFileSync(new URL('../apps/web/src/workspace-tiles.css', import.meta.url), 'utf8'); doc.head.append(sheet);
    assert.equal(dom.window.getComputedStyle(tools).flexWrap, 'nowrap');
    // The title and the actions share a row, and the copy-ID and arrange buttons leave the phone header.
    assert.equal(dom.window.getComputedStyle(tools.querySelector('[aria-label^="Open or arrange sessions"]')!).display, 'none');
    // Details hide as a button on a phone and open from the actions menu instead; so do shared files where a pane has them.
    assert.equal(dom.window.getComputedStyle(tools.querySelector('[aria-label="Session details"]')!).display, 'none');
    fireEvent.click(tools.querySelector('[aria-label="Thread actions: Flaky test"]')!);
    fireEvent.click(await ui.findByRole('menuitem', { name: 'Session details' }));
    fireEvent.click(await ui.findByRole('button', { name: 'Close session details' }));
    assert.equal(dom.window.getComputedStyle(pane.querySelector('.workspace-tabs')!).order, '2');
    assert.equal(dom.window.getComputedStyle(pane.querySelector('.composer-toolbar')!).flexWrap, 'nowrap');
    assert.equal(doc.querySelector('.sidebar-pane-mark'), null);
    threadTrigger(doc.querySelector('.thread-lane')!);
    // The swipe that opens the sidebar works in the thread lane again after the workspace returned.
    const laneAgain = doc.querySelector('.thread-lane .session-scroll') ?? doc.querySelector('.thread-lane')!;
    fireEvent.touchStart(laneAgain, { touches: [{ identifier: 1, clientX: 20, clientY: 300 }] });
    fireEvent.touchEnd(laneAgain, { touches: [], changedTouches: [{ identifier: 1, clientX: 120, clientY: 305 }] });
    await waitFor(() => assert.equal(doc.activeElement, back()));
    assert.equal(workspace.hasAttribute('inert'), true);
    fireEvent.keyDown(back(), { key: 'Escape' });
    await waitFor(() => assert.equal(workspace.hasAttribute('inert'), false));
    assert.equal(input.isConnected, true);
    assert.equal(input.value, 'Draft stays here');
  } finally { await restore(); }
});

test('the thread lane has its own model chooser, and a model picked there goes to the thread', async () => {
  const models = { models: ['prov/model-a', 'prov/model-b'], model: 'prov/model-a' }, controls = { advancedControls: true, modelWhileBusy: true, thinkingControls: true };
  const { dom, requests, waitFor, fireEvent, restore } = await mount('https://coordinator.example/s/root?thread=child', { overrides: { root: { summary: models, fields: controls }, child: { summary: models, fields: controls } } });
  try {
    const lane = await waitFor(() => { const element = dom.window.document.querySelector<HTMLElement>('.thread-lane'); assert.ok(element?.querySelector('input[aria-label="Model"]')); return element!; });
    const chooser = lane.querySelector<HTMLInputElement>('input[aria-label="Model"]')!;
    fireEvent.click(chooser);
    const option = await waitFor(() => { const item = [...lane.querySelectorAll<HTMLElement>('[role=listbox] [role=option]')].find(element => element.textContent?.includes('model-b')); assert.ok(item); return item!; });
    fireEvent.click(option);
    await waitFor(() => assert.deepEqual(requests.filter(request => request.path.endsWith('/control') && request.body.control.kind === 'model').map(request => [request.body.session, request.body.control]), [['child', { kind: 'model', provider: 'prov', modelId: 'model-b' }]]), { timeout: 6000 });
  } finally { await restore(); }
});

test('Clear conversation targets only the active thread, keeps drafts and never falls back to new_session', async () => {
  const fields = { advancedControls: true, lifecycle: { detach: true, end: true, newSession: true, clearContext: true } };
  const { dom, ui, requests, waitFor, fireEvent, restore } = await mount('https://coordinator.example/s/root?thread=child', { overrides: { root: { fields: { ...fields, lifecycle: { newSession: true } } }, child: { fields } } });
  try {
    dom.window.confirm = text => { assert.match(text ?? '', /Flaky test/); return true; };
    await ui.findByText('Transcript of child');
    const child = dom.window.document.querySelector<HTMLElement>('.workspace-view[data-kind=thread]')!;
    const draft = child.querySelector('textarea')!;
    fireEvent.change(draft, { target: { value: 'Save for later' } });
    assert.equal(dom.window.document.querySelector('.workspace-view[data-view=main] button[aria-label="Clear conversation"]'), null);
    fireEvent.click(child.querySelector<HTMLButtonElement>('button[aria-label="Thread actions: Flaky test"]')!);
    fireEvent.click(await ui.findByRole('menuitem', { name: 'Clear conversation' }));
    await waitFor(() => assert.deepEqual(requests.filter(request => request.path.endsWith('/control')).map(request => [request.body.session, request.body.control.kind]), [['child', 'clear_context']]));
    assert.equal(draft.value, 'Save for later');
    assert.equal(dom.window.location.search, '?thread=child');
  } finally { await restore(); }
});

test('the thread lane menu and toolbar act on the thread: compact goes to the thread, not the main session', async () => {
  const fields = { advancedControls: true, lifecycle: { detach: false, end: true, newSession: true, compact: true } };
  const { dom, requests, waitFor, fireEvent, restore } = await mount('https://coordinator.example/s/root?thread=child', { overrides: { root: { fields }, child: { fields } } });
  try {
    const doc = dom.window.document;
    const view = await waitFor(() => { const element = doc.querySelector<HTMLElement>('.workspace-view[data-kind=thread]'); assert.ok(element?.querySelector('header.lane-bar')); return element!; });
    assert.ok(view.querySelector('.thread-lane > .conversation-dock .conversation-filters'));
    fireEvent.click(view.querySelector<HTMLButtonElement>('button[aria-label="Thread actions: Flaky test"]')!);
    const item = await waitFor(() => { const element = [...doc.querySelectorAll<HTMLElement>('[role^=menuitem]')].find(entry => entry.textContent?.includes('Compact context')); assert.ok(element); return element!; });
    fireEvent.click(item);
    await waitFor(() => assert.ok(requests.some(request => request.path.endsWith('/control') && request.body.control?.kind === 'compact')));
    assert.deepEqual(requests.filter(request => request.body.control?.kind === 'compact').map(request => request.body.session), ['child']);
  } finally { await restore(); }
});
