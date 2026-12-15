import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';

async function setup(width = 1280) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example', pretendToBeVisual: true });
  Object.defineProperty(dom.window, 'innerWidth', { value: width, configurable: true });
  dom.window.matchMedia = ((query: string) => ({ matches: /max-width:(\d+)px/.test(query) && width <= Number(/max-width:(\d+)px/.exec(query)![1]), addEventListener() {}, removeEventListener() {} })) as never;
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, HTMLDialogElement: globalThis.HTMLDialogElement, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLDialogElement: dom.window.HTMLDialogElement });
  const React = await import('react'); const testing = await import('@testing-library/react'); const preview = await import('../apps/web/src/FilePreviewDialog.tsx');
  const restore = () => { testing.cleanup(); Object.assign(globalThis, original); };
  return { dom, React, testing, preview, restore };
}

test('docked previews open as tabs, an undocked one floats alone, and a phone docks every preview', async () => {
  const { React, testing: { render, fireEvent }, preview: { FilePreviewHost, FilePreviewWorkspace, PersistentFilePreview, FilePreviewDialog }, restore } = await setup();
  const file = (label: string) => React.createElement(PersistentFilePreview, { key: label, dispose: () => {}, children: React.createElement(FilePreviewDialog, { label, busy: false, downloadable: false, download: () => {}, close: () => {}, notice: '', children: label }) });
  const app = (labels: string[]) => React.createElement(FilePreviewHost, null, React.createElement(FilePreviewWorkspace, null, React.createElement('main', null, labels.map(file))));
  try {
    const ui = render(app(['one.txt'])); ui.rerender(app(['one.txt', 'two.txt']));
    const dialogs = () => [...ui.baseElement.querySelectorAll<HTMLDialogElement>('.file-preview')];
    assert.deepEqual(dialogs().map(dialog => dialog.className), ['file-preview docked tab-hidden', 'file-preview docked']);
    const tabs = [...ui.baseElement.querySelectorAll<HTMLButtonElement>('.preview-tabs [role=tab]')];
    assert.deepEqual(tabs.map(tab => [tab.textContent, tab.getAttribute('aria-selected')]), [['one.txt', 'false'], ['two.txt', 'true']]);
    fireEvent.click(tabs[0]);
    assert.deepEqual(dialogs().map(dialog => dialog.className), ['file-preview docked', 'file-preview docked tab-hidden']);
    fireEvent.click(dialogs()[0].querySelector('[aria-label="Undock preview"]')!);
    assert.deepEqual(dialogs().map(dialog => dialog.className), ['file-preview', 'file-preview docked']);
    assert.equal(ui.baseElement.querySelector('.preview-tabs'), null);
  } finally { restore(); }
  const phone = await setup(390);
  try {
    const { React: R, testing: { render: show }, preview: p } = phone;
    const phoneFile = (label: string) => R.createElement(p.PersistentFilePreview, { key: label, dispose: () => {}, children: R.createElement(p.FilePreviewDialog, { label, busy: false, downloadable: false, download: () => {}, close: () => {}, notice: '', children: label }) });
    const phoneApp = (labels: string[]) => R.createElement(p.FilePreviewHost, null, R.createElement(p.FilePreviewWorkspace, null, R.createElement('main', null, labels.map(phoneFile))));
    const ui = show(phoneApp(['one.txt'])); ui.rerender(phoneApp(['one.txt', 'two.txt']));
    assert.deepEqual([...ui.baseElement.querySelectorAll('.file-preview')].map(dialog => dialog.className), ['file-preview docked tab-hidden', 'file-preview docked']);
    assert.equal(ui.baseElement.querySelector('[aria-label="Undock preview"]'), null);
    assert.ok(ui.baseElement.querySelector('[aria-label="Close preview"]'));
  } finally { phone.restore(); }
});

test('a file preview tab stays in the same tile after switching sessions', async () => {
  const { dom, React, testing: { act, render, fireEvent }, preview: { FilePreviewHost, TiledFileWorkspace }, restore } = await setup();
  globalThis.fetch = (async () => Response.json({ name: 'notes.txt', total: 5, offset: 5, complete: true, data: btoa('Notes'), version: 'v1', mime: 'text/plain' })) as typeof fetch;
  const { FileLink, FileContext } = await import('../apps/web/src/FileAttachment.tsx');
  const first = React.createElement(FileContext.Provider, { value: { session: 'first', available: true } }, React.createElement(FileLink, { path: '/notes.txt', children: 'Open notes' }));
  const app = (title: string, body: React.ReactNode) => React.createElement(FilePreviewHost, { tiled: true, children: React.createElement(TiledFileWorkspace, { views: [{ id: 'main', title, kind: 'session', body }], onAdd() {} }) });
  const ui = render(app('First session', first));
  try {
    fireEvent.click(ui.getByRole('button', { name: 'Open notes' }));
    await ui.findByText('Notes');
    const tile = ui.getByRole('dialog', { name: 'File preview' }).closest('.workspace-view')!;
    assert.ok(tile.querySelector('.workspace-pane-content > .file-preview'));
    ui.rerender(app('Second session', React.createElement('main', null, 'Second conversation')));
    await ui.findByText('Notes');
    assert.ok(ui.getByRole('dialog', { name: 'File preview' }).closest('.workspace-view') === tile, 'the preview stays in the same tile');
    assert.ok(tile.querySelector('.workspace-pane-content > .file-preview'), 'preview body stays a direct child of the pane content');
  } finally { await act(async () => ui.unmount()); restore(); dom.window.close(); }
});

test('a preview opens as a tab in the pane it came from, never floats, and pops out to a window of its own', async () => {
  const { dom, React, testing: { act, render, fireEvent, within }, preview: { FilePreviewHost, TiledFileWorkspace }, restore } = await setup();
  globalThis.fetch = (async () => Response.json({ name: 'notes.txt', total: 5, offset: 5, complete: true, data: btoa('Notes'), version: 'v1', mime: 'text/plain' })) as typeof fetch;
  const { FileLink, FileContext } = await import('../apps/web/src/FileAttachment.tsx');
  const body = React.createElement(FileContext.Provider, { value: { session: 'first', available: true } }, React.createElement(FileLink, { path: '/notes.txt', children: 'Open notes' }));
  const opened: string[] = [];
  dom.window.open = ((url: string) => { opened.push(url); return {} as Window; }) as typeof dom.window.open;
  const ui = render(React.createElement(FilePreviewHost, { tiled: true, children: React.createElement(TiledFileWorkspace, {
    views: [{ id: 'main', title: 'Main', kind: 'session', body }, { id: 'other', title: 'Other', kind: 'session', body: 'Other conversation' }], remember: true, onAdd() {},
  }) }));
  try {
    const link = ui.getByRole('button', { name: 'Open notes' });
    fireEvent.pointerDown(link); fireEvent.click(link);
    const dialog = await ui.findByRole('dialog', { name: 'File preview' });
    await ui.findByText('Notes');
    const tile = dialog.closest<HTMLElement>('.workspace-view')!;
    assert.equal(tile.hasAttribute('data-floating-preview'), false);
    assert.deepEqual([...tile.querySelectorAll('.workspace-tabs [role=tab]')].map(tab => tab.textContent), ['Main', '/notes.txt']);
    assert.equal(within(tile).queryByRole('button', { name: 'Undock preview' }), null);
    assert.equal(JSON.parse(dom.window.sessionStorage.getItem('starchoir.tab-workspace.v1')!).previews[0].floating, undefined);
    fireEvent.click(within(tile).getByRole('button', { name: /^Open or arrange sessions: \/notes\.txt/ }));
    fireEvent.click(ui.getByRole('menuitem', { name: 'Pop out to window' }));
    assert.equal(opened.length, 1);
    assert.match(opened[0], /\?popout=[\w-]{36}$/);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    assert.equal(ui.queryByRole('dialog', { name: 'File preview' }), null);
  } finally { await act(async () => ui.unmount()); restore(); dom.window.close(); }
});

test('a phone opens a preview as a real tab instead of authoring a desktop split', async () => {
  const { dom, React, testing: { act, render, fireEvent }, preview: { FilePreviewHost, TiledFileWorkspace }, restore } = await setup(390);
  globalThis.fetch = (async () => Response.json({ name: 'notes.txt', total: 5, offset: 5, complete: true, data: btoa('Notes'), version: 'v1', mime: 'text/plain' })) as typeof fetch;
  const { FileLink, FileContext } = await import('../apps/web/src/FileAttachment.tsx');
  const body = React.createElement(FileContext.Provider, { value: { session: 'first', available: true } }, React.createElement(FileLink, { path: '/notes.txt', children: 'Open notes' }));
  const ui = render(React.createElement(FilePreviewHost, { tiled: true, children: React.createElement(TiledFileWorkspace, {
    views: [{ id: 'main', title: 'Main', kind: 'session', body }], remember: true, onAdd() {},
  }) }));
  try {
    fireEvent.click(ui.getByRole('button', { name: 'Open notes' }));
    await ui.findByText('Notes');
    const saved = JSON.parse(dom.window.sessionStorage.getItem('starchoir.tab-workspace.v1')!);
    assert.equal(saved.layout.type, 'tabs');
    assert.deepEqual(saved.layout.views, ['main', saved.previews[0].id]);
    assert.equal(ui.queryByRole('button', { name: 'Undock preview' }), null);
  } finally { await act(async () => ui.unmount()); restore(); dom.window.close(); }
});

test('an audio preview keeps its element playing when its conversation leaves the screen', async () => {
  const { dom, React, testing: { render, fireEvent, waitFor }, preview: { FilePreviewHost, FilePreviewWorkspace }, restore } = await setup();
  globalThis.fetch = (async () => Response.json({ name: 'song.mp3', total: 4, offset: 4, complete: true, data: 'AAAAAA==', version: 'v1', mime: 'application/octet-stream' })) as typeof fetch;
  const { FileLink, FileContext } = await import('../apps/web/src/FileAttachment.tsx');
  const conversation = React.createElement(FileContext.Provider, { value: { session: 'a', available: true } }, React.createElement(FileLink, { path: '/music/song.mp3', children: 'song.mp3' }));
  const app = (session: React.ReactNode) => React.createElement(FilePreviewHost, null, React.createElement(FilePreviewWorkspace, null, React.createElement('main', null, session)));
  try {
    const ui = render(app(conversation));
    fireEvent.click(ui.getByText('song.mp3'));
    const audio = await waitFor(() => { const element = ui.baseElement.querySelector('audio'); assert.ok(element, ui.baseElement.querySelector('.file-preview')?.textContent ?? 'no dialog'); return element; });
    assert.equal(ui.baseElement.querySelector('.file-preview-info')?.textContent, 'MP3 \u00b7 4 B');
    ui.rerender(app(React.createElement('p', null, 'Another session')));
    await new Promise(resolve => dom.window.setTimeout(resolve, 20));
    assert.equal(ui.baseElement.querySelector('audio'), audio);
    assert.ok(audio.isConnected);
    fireEvent.click(ui.baseElement.querySelector('[aria-label="Close preview"]')!);
    assert.equal(ui.baseElement.querySelector('.file-preview'), null);
  } finally { restore(); }
});

for (const kind of ['audio', 'video'] as const) test(`the ${kind} miniplayer anchors above the log, controls the same player and restores the dock`, async () => {
  const width = kind === 'audio' ? 1280 : 390;
  const { dom, React, testing: { render, fireEvent }, preview: { FilePreviewHost, FilePreviewWorkspace }, restore } = await setup(width);
  const name = kind === 'audio' ? 'take.mp3' : 'take.mp4';
  globalThis.fetch = (async () => Response.json({ name, total: 4, offset: 4, complete: true, data: 'AAAAAA==', version: 'v1', mime: 'application/octet-stream' })) as typeof fetch;
  const { FileLink, FileContext } = await import('../apps/web/src/FileAttachment.tsx');
  const lane = kind === 'audio' ? 'main' : 'thread';
  const log = React.createElement('section', { className: lane === 'thread' ? 'workspace thread-lane' : 'workspace' },
    React.createElement('div', { className: 'media-mini-slot' }),
    React.createElement('div', { className: 'session-scroll' }, React.createElement(FileContext.Provider, { value: { session: 'a', available: true } }, React.createElement(FileLink, { path: `/media/${name}`, children: name }))),
    React.createElement('div', { className: 'composer-area' }, React.createElement('textarea', { 'aria-label': 'Message' })));
  const app = React.createElement(FilePreviewHost, null, React.createElement(FilePreviewWorkspace, { prefer: lane, thread: lane === 'thread' ? log : undefined }, lane === 'main' ? log : React.createElement('main', { className: 'workspace' })));
  try {
    const ui = render(app);
    const box = (left: number, top: number, width: number, height: number) => new dom.window.DOMRect(left, top, width, height);
    const workspace = ui.baseElement.querySelector<HTMLElement>('.preview-workspace')!, pane = ui.baseElement.querySelector<HTMLElement>('.preview-windows')!;
    const left = width > 700 ? 200 : 0, contentWidth = width - left;
    workspace.getBoundingClientRect = () => box(left, 60, contentWidth, 620);
    pane.getBoundingClientRect = () => box(left, 60, 0, 0);
    ui.baseElement.querySelector<HTMLElement>('.media-mini-slot')!.getBoundingClientRect = () => box(left, 100, contentWidth, 40);
    ui.baseElement.querySelector<HTMLElement>('.session-scroll')!.getBoundingClientRect = () => box(left, 140, contentWidth, 340);
    fireEvent.click(ui.getByText(name));
    const enter = await ui.findByRole('button', { name: 'Open miniplayer' }, { timeout: 5000 });
    const media = ui.baseElement.querySelector<HTMLMediaElement>(kind)!;
    let paused = false;
    Object.defineProperties(media, {
      duration: { value: 120 }, paused: { get: () => paused },
      play: { value: async () => { paused = false; fireEvent.play(media); } }, pause: { value: () => { paused = true; fireEvent.pause(media); } },
    });
    media.currentTime = 27; fireEvent.durationChange(media);
    assert.equal(media.controls, false);
    assert.ok(ui.getByRole('group', { name: `Playback controls for ${name}` }));
    const loop = ui.getByRole('button', { name: 'Loop' });
    assert.equal(loop.getAttribute('aria-pressed'), 'false');
    fireEvent.click(loop); assert.equal(media.loop, true);
    fireEvent.click(ui.getByRole('button', { name: 'Mute' })); assert.equal(media.muted, true);
    fireEvent.change(ui.getByRole('slider', { name: 'Volume' }), { target: { value: '0.4' } });
    assert.equal(media.volume, 0.4); assert.equal(media.muted, false);
    fireEvent.change(ui.getByRole('combobox', { name: 'Playback speed' }), { target: { value: '1.5' } });
    assert.equal(media.playbackRate, 1.5);
    if (kind === 'video') { fireEvent.click(media); assert.equal(media.paused, true); fireEvent.click(media); assert.equal(media.paused, false); }
    fireEvent.click(enter);
    assert.equal(ui.getByRole('button', { name: 'Loop' }).getAttribute('aria-pressed'), 'true');
    fireEvent.click(ui.getByRole('button', { name: 'Loop' })); assert.equal(media.loop, false);
    const mini = ui.baseElement.querySelector<HTMLElement>('.media-mini')!;
    assert.equal(workspace.dataset.previewLayout, 'conversation');
    assert.equal(workspace.dataset.mediaMiniLane, lane);
    assert.equal(pane.style.getPropertyValue('--mini-top'), '42px');
    assert.equal(pane.style.getPropertyValue('--mini-width'), `${contentWidth - 4}px`);
    assert.equal(pane.style.getPropertyValue('--mini-height'), '376px');
    mini.getBoundingClientRect = () => box(left + contentWidth - 322, 102, 320, 64);
    const move = ui.getByRole('button', { name: 'Move miniplayer' });
    const pointer = (type: string, x: number, y: number) => fireEvent(move, Object.assign(new dom.window.MouseEvent(type, { bubbles: true, clientX: x, clientY: y }), { pointerId: 1 }));
    pointer('pointerdown', 320, 130); pointer('pointermove', 280, 160);
    assert.ok(Number(mini.style.getPropertyValue('--mini-x')) < 1);
    assert.ok(Number(mini.style.getPropertyValue('--mini-y')) > 0);
    pointer('pointermove', -1000, 1000); pointer('pointerup', -1000, 1000);
    assert.equal(mini.style.getPropertyValue('--mini-x'), '0'); assert.equal(mini.style.getPropertyValue('--mini-y'), '1');
    fireEvent.keyDown(move, { key: 'ArrowUp' }); assert.ok(Number(mini.style.getPropertyValue('--mini-y')) < 1);
    if (kind === 'audio') {
      const styles = dom.window.document.createElement('style'); styles.textContent = readFileSync(new URL('../apps/web/src/style.css', import.meta.url), 'utf8'); dom.window.document.head.append(styles);
      assert.notEqual(dom.window.getComputedStyle(mini.querySelector('.audio-visual')!).display, 'none');
      const picker = ui.getByRole('combobox', { name: 'Audio visual' });
      for (const mode of ['spectrum', 'both', 'wave']) {
        fireEvent.change(picker, { target: { value: mode } });
        assert.equal(mini.querySelector<HTMLElement>('.audio-wave')!.hidden, mode === 'spectrum');
        assert.equal(!!mini.querySelector('.audio-spectrum canvas'), mode !== 'wave');
      }
    }
    assert.equal(mini.querySelector(kind), media); assert.equal(media.controls, false); assert.equal(media.paused, false);
    assert.equal(mini.querySelector('.file-preview-footer'), null);
    const seek = ui.getByRole('slider', { name: 'Playback position' });
    assert.equal(seek.getAttribute('value'), '27');
    fireEvent.click(ui.getByRole('button', { name: 'Forward 10 seconds' })); assert.equal(media.currentTime, 37);
    fireEvent.click(ui.getByRole('button', { name: 'Back 10 seconds' })); assert.equal(media.currentTime, 27);
    fireEvent.click(ui.getByRole('button', { name: 'Pause' })); assert.equal(media.paused, true);
    fireEvent.click(ui.getByRole('button', { name: 'Play' })); assert.equal(media.paused, false);
    fireEvent.change(seek, { target: { value: '43' } });
    assert.equal(media.currentTime, 43);
    fireEvent.keyDown(ui.getByRole('textbox', { name: 'Message' }), { key: 'Escape' }); assert.equal(mini.classList.contains('media-mini'), true);
    fireEvent.click(ui.getByRole('button', { name: 'Restore full preview' }));
    assert.equal(workspace.dataset.previewLayout, 'split');
    assert.equal(workspace.dataset.mediaMiniLane, undefined);
    assert.equal(ui.baseElement.querySelector(kind), media); assert.equal(media.controls, false); assert.equal(media.currentTime, 43); assert.equal(media.paused, false);
    assert.equal(media.loop, false); assert.equal(media.playbackRate, 1.5);
    assert.equal(ui.getByRole('slider', { name: 'Playback position' }).getAttribute('aria-valuetext'), '0:43 / 2:00');
    fireEvent.click(ui.getByRole('button', { name: 'Open miniplayer' }));
    fireEvent.click(ui.getByRole('button', { name: 'Close miniplayer' })); assert.equal(ui.baseElement.querySelector(kind), null);
  } finally { restore(); }
});

test('the tiled miniplayer keeps playback mounted when it leaves and rejoins the pane tree', async () => {
  const { dom, React, testing: { render, fireEvent }, preview: { FilePreviewHost, TiledFileWorkspace }, restore } = await setup();
  globalThis.fetch = (async () => Response.json({ name: 'take.mp3', total: 4, offset: 4, complete: true, data: 'AAAAAA==', version: 'v1', mime: 'application/octet-stream' })) as typeof fetch;
  const { FileLink, FileContext } = await import('../apps/web/src/FileAttachment.tsx');
  const file = React.createElement(FileContext.Provider, { value: { session: 'a', available: true } }, React.createElement(FileLink, { path: '/media/take.mp3', children: 'Listen' }));
  const main = React.createElement('main', { className: 'workspace' }, React.createElement('div', { className: 'media-mini-slot' }), React.createElement('div', { className: 'session-scroll' }, file));
  try {
    const ui = render(React.createElement(FilePreviewHost, { tiled: true, children: React.createElement(TiledFileWorkspace, { views: [{ id: 'main', title: 'Main', kind: 'session', body: main }], onAdd() {} }) }));
    fireEvent.click(ui.getByText('Listen'));
    const open = await ui.findByRole('button', { name: 'Open miniplayer' });
    assert.ok(open.closest('.workspace-pane-header'));
    const player = ui.baseElement.querySelector('audio')!;
    player.currentTime = 27;
    ui.baseElement.querySelector<HTMLElement>('.media-mini-slot')!.getBoundingClientRect = () => new dom.window.DOMRect(210, 80, 600, 40);
    ui.baseElement.querySelector<HTMLElement>('.session-scroll')!.getBoundingClientRect = () => new dom.window.DOMRect(210, 120, 600, 320);
    fireEvent.click(open);
    assert.equal(ui.baseElement.querySelector('[data-mini-player] audio') === player, true);
    assert.equal(ui.baseElement.querySelector('[data-mini-target]')?.getAttribute('data-view'), 'main');
    const mini = player.closest<HTMLDialogElement>('.media-mini')!;
    mini.getBoundingClientRect = () => new dom.window.DOMRect(488, 82, 320, 60);
    fireEvent.keyDown(ui.getByRole('button', { name: 'Move miniplayer' }), { key: 'ArrowDown' });
    assert.ok(Number(mini.style.getPropertyValue('--mini-y')) > 0);
    assert.equal(ui.baseElement.querySelector<HTMLElement>('.workspace-tiling')?.style.getPropertyValue('--mini-height'), '356px');
    fireEvent.click(ui.getByRole('button', { name: 'Restore full preview' }));
    assert.equal(ui.baseElement.querySelector('audio') === player, true);
    assert.equal(player.currentTime, 27);
    assert.equal(ui.baseElement.querySelector('[data-mini-player]'), null);
    const closed = new Promise<void>(resolve => dom.window.addEventListener('popstate', () => resolve(), { once: true }));
    fireEvent.click(ui.getByRole('button', { name: 'Close tab: take.mp3' }));
    await closed;
  } finally { restore(); dom.window.close(); }
});

test('unrecognized extensions use the file contents in single, framed and local previews', async () => {
  const { React, testing: { render, fireEvent }, preview: { FilePreviewHost, FilePreviewWorkspace }, restore } = await setup();
  const { FileLink, FileContext } = await import('../apps/web/src/FileAttachment.tsx');
  const { FrameFile } = await import('../apps/web/src/FrameFile.tsx');
  const { LocalFileDialog } = await import('../apps/web/src/ImagePreview.tsx');
  const bodies: Record<string, string> = { 'change.patch': '+Grüße', 'template.pt': '<p>Example</p>', 'weights.pt': 'PK\x03\x04\x00' };
  globalThis.fetch = async (_url, init) => {
    const name = JSON.parse(String(init?.body)).operation.path;
    const bytes = Buffer.from(bodies[name]);
    return Response.json({ name, total: bytes.length, offset: bytes.length, complete: true, data: bytes.toString('base64'), version: 'v1', mime: name === 'template.pt' ? undefined : 'application/octet-stream' });
  };
  try {
    const ui = render(React.createElement(FilePreviewHost, null, React.createElement(FilePreviewWorkspace, null,
      React.createElement(FileContext.Provider, { value: { session: 's', available: true } },
        React.createElement(FileLink, { path: 'change.patch', children: 'Patch' }),
        React.createElement(FrameFile, { path: 'template.pt' }), React.createElement(FrameFile, { path: 'weights.pt' })))));
    fireEvent.click(ui.getByText('Patch'));
    await ui.findByText('+Grüße'); await ui.findByText('<p>Example</p>');
    await ui.findByText('No preview is available for this file type.');
    assert.equal(ui.baseElement.querySelector('iframe'), null);
    ui.unmount();
    const local = render(React.createElement(LocalFileDialog, { file: new File(['Local contents'], 'README'), label: 'Preview', close() {} }));
    await local.findByText('Local contents');
  } finally { restore(); }
});

test('UTF-8 preview detection tolerates a split code point only in a truncated sample', async () => {
  const { isTextPreview } = await import('../apps/web/src/text-preview.ts');
  const split = new Blob(['hello', new Uint8Array([0xe2, 0x82])]);
  assert.equal(await isTextPreview(split, true), true);
  assert.equal(await isTextPreview(split, false), false);
  for (const bytes of [[0xff], [0, 65], [1, 2, 3], [0xc0, 0x80]]) assert.equal(await isTextPreview(new Blob([new Uint8Array(bytes)]), true), false);
  assert.equal(await isTextPreview(new Blob(['\ufeff\tHello\r\n日本語'], { type: 'application/x-unknown' }), false), true);
});

test('Markdown files resolve local images and retain source and split views', async () => {
  const { dom, React, testing: { act, render, fireEvent, waitFor, within }, preview: { FilePreviewHost, FilePreviewWorkspace }, restore } = await setup();
  const text = '# Field guide\n\n> Important\n\n| Key | Value |\n|---|---|\n| [Original](desktop-de-original.png) | [Oxanium](images/room%20plan.png) |\n\n[Other](../other.md#intro) [Absolute](/shared/absolute.png) [Remote](https://external.example/report)\n\n![Layout](images/room%20plan.png)\n\n![Logo](../logo.png)\n\n![External photo](https://external.example/photo.png)';
  const imageRequests = new Set<string>(); const version = 'a'.repeat(32);
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/folder-image?')) {
      imageRequests.add(url);
      return new Response(new Uint8Array([0]), { headers: { 'Content-Type': 'image/png', ETag: '"image"' } });
    }
    const { operation } = JSON.parse(String(init?.body));
    if (operation.kind === 'versions') return Response.json({ versions: operation.paths.map(() => version) });
    return Response.json({ name: 'guide.md', total: text.length, offset: text.length, complete: true, data: btoa(text), version: 'v1', mime: 'text/plain' });
  }) as typeof fetch;
  const { FileLink, FileContext } = await import('../apps/web/src/FileAttachment.tsx');
  const link = React.createElement(FileContext.Provider, { value: { session: 'guide-session', available: true } }, React.createElement(FileLink, { path: 'docs/guide.md', children: 'guide.md' }));
  try {
    const ui = render(React.createElement(FilePreviewHost, null, React.createElement(FilePreviewWorkspace, null, React.createElement('main', null, link))));
    fireEvent.click(ui.getByText('guide.md'));
    const doc = await ui.findByRole('article', { name: 'Markdown preview' }, { timeout: 5000 });
    assert.ok(within(doc).getByRole('heading', { name: 'Field guide', level: 1 }));
    assert.equal(doc.querySelector('blockquote')?.textContent, 'Important'); assert.ok(within(doc).getByRole('table'));
    const table = within(doc).getByRole('table');
    assert.deepEqual([...table.querySelectorAll('.file-link')].map(link => link.getAttribute('title')), ['docs/desktop-de-original.png', 'docs/images/room plan.png']);
    assert.ok(doc.querySelector('[title="docs/../other.md"]'));
    assert.ok(doc.querySelector('[title="/shared/absolute.png"]'));
    assert.equal(within(doc).getByRole('link', { name: 'Remote' }).getAttribute('href'), 'https://external.example/report');
    for (const [alt, path] of [['Layout', 'docs/images/room plan.png'], ['Logo', 'docs/../logo.png']]) {
      const image = await within(doc).findByRole('img', { name: alt });
      await waitFor(() => assert.match(image.getAttribute('src') ?? '', /^blob:/));
      assert.ok(imageRequests.has(`/api/folder-image?${new URLSearchParams({ session: 'guide-session', path, v: version })}`));
    }
    assert.equal(within(doc).queryByRole('img', { name: 'External photo' }), null);
    assert.equal(within(doc).getByRole('link', { name: 'External photo' }).getAttribute('href'), 'https://external.example/photo.png');
    const controls = () => within(ui.getByRole('radiogroup', { name: 'Markdown view' }));
    assert.equal(controls().getByRole('radio', { name: 'Preview' }).getAttribute('aria-checked'), 'true');
    fireEvent.click(controls().getByRole('radio', { name: 'Source' }));
    assert.equal(ui.queryByRole('article', { name: 'Markdown preview' }), null);
    assert.equal(ui.baseElement.querySelector('.file-preview-body > pre')?.textContent, text);
    fireEvent.click(controls().getByRole('radio', { name: 'Side by side' }));
    assert.equal(ui.baseElement.querySelector('.markdown-file-split > pre')?.textContent, text);
    assert.ok(ui.getByRole('article', { name: 'Markdown preview' }).querySelector('[title="docs/desktop-de-original.png"]'));
    const back = new Promise<void>(resolve => dom.window.addEventListener('popstate', () => resolve(), { once: true }));
    await act(async () => { fireEvent.click(ui.getByRole('button', { name: 'Close preview' })); await back; });
    fireEvent.click(ui.getByText('guide.md'));
    assert.ok(await ui.findByRole('article', { name: 'Markdown preview' }));
    assert.equal(controls().getByRole('radio', { name: 'Preview' }).getAttribute('aria-checked'), 'true');
  } finally { restore(); }
});

test('arrow keys step through a folder preview, digits open an N-up survey, and selected files download as a ZIP', async () => {
  const { dom, React, testing: { act, render, fireEvent, waitFor, within }, preview: { FilePreviewHost, FilePreviewWorkspace }, restore } = await setup();
  const bodies: Record<string, string> = { 'one.txt': 'ONE!', 'two.txt': 'TWO!', 'three.txt': 'THREE' }; const downloads: string[] = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    if (String(url).startsWith('/api/download?')) { const path = new URL(String(url), 'https://x.example').searchParams.get('path')!; downloads.push(path); return new Response(bodies[path.split('/').at(-1)!]); }
    const { operation } = JSON.parse(String(init?.body));
    if (operation.kind === 'list_folder') return Response.json({ entries: Object.keys(bodies).map(name => ({ name, kind: 'file' })) });
    const name = String(operation.path).split('/').at(-1)!;
    return Response.json({ name, total: bodies[name].length, offset: bodies[name].length, complete: true, data: btoa(bodies[name]), version: 'v1', mime: 'text/plain' });
  }) as typeof fetch;
  const saved: string[] = [];
  const click = dom.window.HTMLAnchorElement.prototype.click;
  dom.window.HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) { if (this.download) saved.push(this.download); else click.call(this); };
  const { FileContext } = await import('../apps/web/src/FileAttachment.tsx');
  const { FolderLink } = await import('../apps/web/src/FolderBrowser.tsx');
  const ui = render(React.createElement(FilePreviewHost, null, React.createElement(FilePreviewWorkspace, null, React.createElement('main', null,
    React.createElement(FileContext.Provider, { value: { session: 'a', available: true } }, React.createElement(FolderLink, { path: '/notes', children: 'notes' }))))));
  try {
    fireEvent.click(ui.getByText('notes'));
    await waitFor(() => ui.getByText('one.txt'));
    const folder = [...ui.baseElement.querySelectorAll<HTMLElement>('.file-preview')].find(dialog => dialog.querySelector('.folder-grid'))!;
    // Two files selected leave the third out of the archive.
    fireEvent.click(within(folder).getByRole('checkbox', { name: 'Select one.txt' })); fireEvent.click(within(folder).getByRole('checkbox', { name: 'Select three.txt' }));
    assert.ok(within(folder).getByText('2 selected'));
    await act(async () => { fireEvent.click(within(folder).getByRole('button', { name: 'Download ZIP' })); });
    await waitFor(() => assert.deepEqual(saved, ['notes.zip']));
    assert.deepEqual(downloads, ['/notes/one.txt', '/notes/three.txt']);

    fireEvent.click(within(folder).getByText('one.txt'));
    const viewer = () => [...ui.baseElement.querySelectorAll<HTMLElement>('.file-preview')].find(dialog => dialog.querySelector('.file-filmstrip, .file-list'))!;
    await waitFor(() => assert.match(viewer().textContent!, /ONE!/));
    fireEvent.keyDown(dom.window.document.body, { key: 'ArrowRight' });
    await waitFor(() => assert.match(viewer().textContent!, /TWO!/));
    // The group's files can stand in a list beside the preview instead of the filmstrip below it.
    fireEvent.click(within(viewer()).getByRole('button', { name: 'Files of this group' }));
    fireEvent.click(await waitFor(() => within(document.body).getByRole('menuitemcheckbox', { name: 'List beside' })));
    await waitFor(() => assert.equal(viewer().querySelectorAll('.file-list [role=listitem]').length, 3));
    assert.equal(viewer().querySelectorAll('.file-filmstrip').length, 0);
    assert.equal(viewer().querySelector('.file-list [aria-current=true]')?.getAttribute('aria-label'), 'two.txt');
    assert.equal(dom.window.localStorage.getItem('starchoir.preview-files.v1'), 'list');
    fireEvent.keyDown(dom.window.document.body, { key: '3' });
    await waitFor(() => assert.equal(ui.baseElement.querySelectorAll('.preview-composite [data-frame-id]').length, 3));
    // Counts, not nodes: a failed comparison of a DOM node would inspect the whole window.
    await waitFor(() => assert.equal(ui.baseElement.querySelectorAll('.file-filmstrip, .file-list').length, 0));
    assert.equal(ui.baseElement.querySelectorAll('[aria-label="Open in a layout"]').length, 0);
  } finally { dom.window.HTMLAnchorElement.prototype.click = click; await act(async () => ui.unmount()); restore(); dom.window.close(); }
});

test('a file opened from a folder preview keeps its filmstrip after the folder window closes', async () => {
  const { dom, React, testing: { render, fireEvent, waitFor }, preview: { FilePreviewHost, FilePreviewWorkspace }, restore } = await setup();
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const { operation } = JSON.parse(String(init?.body));
    if (operation.kind === 'list_folder') return Response.json({ entries: [{ name: 'one.txt', kind: 'file' }, { name: 'two.txt', kind: 'file' }] });
    const name = String(operation.path).split('/').at(-1);
    return Response.json({ name, total: 4, offset: 4, complete: true, data: btoa(name === 'one.txt' ? 'ONE!' : 'TWO!'), version: 'v1', mime: 'text/plain' });
  }) as typeof fetch;
  const { FileContext } = await import('../apps/web/src/FileAttachment.tsx');
  const { FolderLink } = await import('../apps/web/src/FolderBrowser.tsx');
  const app = React.createElement(FilePreviewHost, null, React.createElement(FilePreviewWorkspace, null, React.createElement('main', null,
    React.createElement(FileContext.Provider, { value: { session: 'a', available: true } }, React.createElement(FolderLink, { path: '/notes', children: 'notes' })))));
  try {
    const ui = render(app);
    fireEvent.click(ui.getByText('notes'));
    fireEvent.click(await waitFor(() => ui.getByText('one.txt')));
    const strip = () => [...ui.baseElement.querySelectorAll('.file-preview')].filter(dialog => dialog.querySelector('.file-filmstrip'));
    await waitFor(() => { assert.equal(strip().length, 1); assert.match(strip()[0].textContent!, /ONE!/); });
    const folder = [...ui.baseElement.querySelectorAll('.file-preview')].find(dialog => dialog.querySelector('.folder-grid'))!;
    fireEvent.click(folder.querySelector('[aria-label="Close preview"]')!);
    await new Promise(resolve => dom.window.setTimeout(resolve, 20));
    assert.equal(ui.baseElement.querySelector('.folder-grid'), null);
    await waitFor(() => { assert.equal(strip().length, 1); assert.match(strip()[0].textContent!, /ONE!/); });
    fireEvent.click(strip()[0].querySelector('[aria-label="Next file"]') ?? strip()[0].querySelectorAll('.file-filmstrip button')[1]);
    await waitFor(() => { assert.equal(strip().length, 1); assert.match(strip()[0].textContent!, /TWO!/); });
    assert.equal(ui.baseElement.querySelectorAll('.file-preview').length, 1);
    ui.unmount(); await new Promise(resolve => dom.window.setTimeout(resolve, 50));
  } finally { restore(); }
});

test('a preview offers a refresh and says when its session changed the file since it loaded', async () => {
  const { React, testing: { render, fireEvent }, preview: { FilePreviewHost, FilePreviewWorkspace, PersistentFilePreview, FilePreviewDialog }, restore } = await setup();
  const { FileChangesContext, useFileChanged } = await import('../apps/web/src/file-changes.ts');
  let refreshed = 0;
  function Watched({ since }: { since: number }) {
    const changed = useFileChanged('m/r/l', '/work/render.png', since);
    return React.createElement(PersistentFilePreview, { dispose: () => {}, children: React.createElement(FilePreviewDialog, { label: 'render.png', fileName: 'render.png', filePath: '/work/render.png', changed, refresh: () => { refreshed++; }, busy: false, downloadable: false, download: () => {}, close: () => {}, notice: '', children: 'image' }) });
  }
  const app = (changes: { seq: number; machine: string; localId: string; path: string }[], since: number) => React.createElement(FileChangesContext.Provider, { value: changes },
    React.createElement(FilePreviewHost, null, React.createElement(FilePreviewWorkspace, null, React.createElement('main', null, React.createElement(Watched, { since })))));
  try {
    const ui = render(app([{ seq: 3, machine: 'm', localId: 'l', path: '/work/render.png' }], 3));
    assert.equal(ui.queryByText('render.png has changed since you opened it.'), null);
    fireEvent.click(ui.getByRole('button', { name: 'Refresh preview' })); assert.equal(refreshed, 1);
    ui.rerender(app([{ seq: 3, machine: 'm', localId: 'l', path: '/work/render.png' }, { seq: 4, machine: 'm', localId: 'other', path: '/work/render.png' }, { seq: 5, machine: 'm', localId: 'l', path: '/work/other.png' }], 3));
    assert.equal(ui.queryByText('render.png has changed since you opened it.'), null);
    ui.rerender(app([{ seq: 6, machine: 'm', localId: 'l', path: '/work/render.png' }], 3));
    ui.getByText('render.png has changed since you opened it.');
    fireEvent.click(ui.getByRole('button', { name: 'Refresh' })); assert.equal(refreshed, 2);
    fireEvent.click(ui.getByRole('button', { name: 'Dismiss change notice' }));
    assert.equal(ui.queryByText('render.png has changed since you opened it.'), null);
  } finally { restore(); }
});
