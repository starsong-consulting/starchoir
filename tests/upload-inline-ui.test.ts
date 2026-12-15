import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { visibleWindow } from './dom-safety.ts';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionFiles } from '../packages/pi-extension/src/files.ts';
import { FILE_CHUNK_BYTES } from '../packages/protocol/src/files.ts';
async function setup(held: number[], withSecond = false, agy = false) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/session' }); visibleWindow(dom.window as unknown as Window & typeof globalThis); const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, HTMLDialogElement: globalThis.HTMLDialogElement, requestAnimationFrame: globalThis.requestAnimationFrame, fetch: globalThis.fetch }; Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLDialogElement: dom.window.HTMLDialogElement, requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window) });
  const dir = mkdtempSync(join(tmpdir(), 'pi-inline-upload-')); const cwd = join(dir, 'work'); mkdirSync(cwd); const localId = agy ? 'agy:thread' : 'conversation'; const native = new SessionFiles(join(dir, 'state'), cwd, localId, undefined, agy ? 'attachments' : false);
  const uploads: any[] = []; const controls: any[] = []; const holds = new Map<number, { success: () => void; fail: () => void; signal?: AbortSignal }>();
  globalThis.fetch = async (path, init) => {
    if (String(path) === '/api/files') {
      const { session, operation } = JSON.parse(String(init?.body)); assert.equal(session, 'session'); const result = native.execute(operation); if (operation.kind !== 'upload') return Response.json(result); uploads.push(operation); const index = uploads.length;
      if (held.includes(index)) return new Promise<Response>((resolve, reject) => { const signal = init?.signal; const abort = () => reject(new Error('Aborted')); signal?.addEventListener('abort', abort, { once: true }); const release = (fail: boolean) => { signal?.removeEventListener('abort', abort); fail ? reject(new TypeError('Network connection lost')) : resolve(Response.json(result)); }; holds.set(index, { success: () => release(false), fail: () => release(true), signal: signal ?? undefined }); });
      return Response.json(result);
    }
    if (String(path) === '/api/control') { controls.push(JSON.parse(String(init?.body))); return Response.json({ status: 'invoked' }); }
    return Response.json({ sessions: [{ id: 'session', machine: 'host', localId, runtime: 'runtime', status: 'online', controllable: true, files: true, uploadResume: true, lastSeen: Date.now(), orderAt: 1, summary: { cwd, nativeQueue: agy, name: 'Upload work', state: 'idle', pending: false }, activity: [] }, ...(withSecond ? [{ id: 'other', machine: 'host', localId: 'other', runtime: 'other', status: 'online', controllable: true, files: true, uploadResume: true, lastSeen: Date.now(), orderAt: 0, summary: { cwd, name: 'Other work', state: 'idle', pending: false }, activity: [] }] : [])], machines: [{ id: 'host', label: 'Host' }], commands: [] });
  };
  const React = await import('react'); const testing = await import('@testing-library/react'); const { App } = await import('../apps/web/src/App.tsx'); const render = () => testing.render(React.createElement(App)); const ui = render(); await testing.waitFor(() => assert.ok(ui.getByLabelText('Message')), { timeout: 5000 });
  return { dom, ui, uploads, controls, holds, native, testing, render, close: async () => { testing.cleanup(); await new Promise(resolve => setTimeout(resolve, 60)); native.dispose(); rmSync(dir, { recursive: true, force: true }); Object.assign(globalThis, original); dom.window.close(); } };
}

// The sidebar opens the other session as a tab in the focused pane; the uploading session's tab stays open behind it.
async function switchToOther({ ui, dom, testing: t }: Awaited<ReturnType<typeof setup>>) {
  t.fireEvent.click(ui.getByRole('link', { name: /Other work/ }));
  await t.waitFor(() => assert.equal(dom.window.document.querySelector('.workspace-view[data-focused]')?.getAttribute('data-view'), `session/${JSON.stringify(['host', 'other'])}`));
  assert.equal(ui.getByLabelText('Message').closest<HTMLElement>('.workspace-view')?.hidden, true); assert.equal(dom.window.location.pathname, '/s/session');
}

test('an image card preserves text and selection through upload, retry and send', async () => {
  const h = await setup([1, 3]); const { ui, testing: t } = h; const bytes = Buffer.alloc(FILE_CHUNK_BYTES + 3, 7); const photo = new File([bytes], 'photo.png', { type: 'image/png' });
  try {
    const mention = '[Side](starchoir-session:host/other)';
    const input = ui.getByLabelText('Message') as HTMLTextAreaElement; t.fireEvent.change(input, { target: { value: `Before ${mention} after` } }); input.focus(); input.setSelectionRange('Before @Side '.length, 'Before @Side '.length);
    t.fireEvent.change(ui.getByLabelText('File to attach'), { target: { files: [photo] } }); assert.equal(input.value, 'Before @Side [Image 1] after'); await t.waitFor(() => { assert.equal(input.selectionStart, 'Before @Side [Image 1] '.length); assert.equal(h.uploads.length, 1); }); assert.equal((ui.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled, false);
    t.fireEvent.click(ui.getByRole('button', { name: 'Preview Image 1: photo.png' })); const dialog = ui.getByRole('dialog', { name: 'File preview' }); assert.ok(dialog.querySelector('img[src^="blob:"]')); assert.equal(h.uploads.length, 1); t.fireEvent.click(ui.getByRole('button', { name: /^Close (?:preview|tab: .*photo\.png)/ }));
    const typed = 'Before @Side after, and more typing'; t.fireEvent.change(input, { target: { value: typed } }); h.holds.get(1)!.fail(); await t.waitFor(() => assert.ok(ui.getByRole('button', { name: 'Retry upload Image 1' })));
    t.fireEvent.click(ui.getByRole('button', { name: 'Retry upload Image 1' })); await t.waitFor(() => assert.equal(h.uploads.length, 3)); assert.equal(h.uploads[0].id, h.uploads[1].id); assert.equal(h.uploads[1].offset, 0); assert.equal(h.uploads[2].offset, FILE_CHUNK_BYTES);
    input.focus(); input.setSelectionRange(2, 5); h.holds.get(3)!.success(); await t.waitFor(() => assert.equal(ui.container.querySelectorAll('.upload-ready').length, 1)); assert.equal(input.value, typed); assert.equal(input.selectionStart, 2); assert.equal(input.selectionEnd, 5); assert.equal(h.dom.window.document.activeElement, input); assert.equal(h.controls.length, 0);
    assert.doesNotMatch(input.value, /\/uploads\//); t.fireEvent.click(ui.getByRole('button', { name: 'Send' })); await t.waitFor(() => assert.equal(h.controls.length, 1)); const payload = h.controls[0].control.text; assert.match(payload, /Before \[Side\]\(starchoir-session:host\/other\) after, and more typing\n\n\[Image 1\]\(.+\/uploads\/.+photo\.png\)/); const path = decodeURIComponent(payload.match(/\[Image 1\]\(([^)]+)\)/)![1]); assert.deepEqual(readFileSync(path), bytes); assert.equal(readdirSync(h.native.root).filter(name => !name.startsWith('.')).length, 1);
  } finally { await h.close(); }
});

test('after a page reload a pending image resumes from its checkpoint only after the original file hash matches', async () => {
  const h = await setup([2]); const t = h.testing; const photo = new File([Buffer.alloc(FILE_CHUNK_BYTES + 3, 1)], 'photo.png', { type: 'image/png' });
  try {
    t.fireEvent.change(h.ui.getByLabelText('File to attach'), { target: { files: [photo] } }); await t.waitFor(() => assert.equal(h.uploads.length, 2)); h.holds.get(2)!.fail(); await t.waitFor(() => assert.ok(h.ui.getByRole('button', { name: 'Retry upload Image 1' }))); const transfer = h.uploads[0].id;
    h.ui.unmount(); const ui = h.render(); await t.waitFor(() => assert.ok(ui.getByRole('button', { name: 'Choose file for Image 1' })), { timeout: 5000 }); assert.equal((ui.getByLabelText('Message') as HTMLTextAreaElement).value, ''); assert.equal((ui.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled, false);
    t.fireEvent.click(ui.getByRole('button', { name: 'Choose file for Image 1' })); t.fireEvent.change(ui.getByLabelText('File to attach'), { target: { files: [new File([Buffer.alloc(photo.size, 2)], 'photo.png', { type: 'image/png' })] } }); await t.waitFor(() => assert.ok(ui.getByText(/different file/))); assert.equal(h.uploads.length, 2);
    t.fireEvent.click(ui.getByRole('button', { name: 'Choose file for Image 1' })); t.fireEvent.change(ui.getByLabelText('File to attach'), { target: { files: [photo] } }); await t.waitFor(() => assert.equal(ui.container.querySelectorAll('.upload-ready').length, 1)); assert.equal(h.uploads.length, 3); assert.equal(h.uploads[2].id, transfer); assert.equal(h.uploads[2].offset, FILE_CHUNK_BYTES); assert.equal((ui.getByLabelText('Message') as HTMLTextAreaElement).value, ''); assert.equal(h.controls.length, 0);
  } finally { await h.close(); }
});

test('immediate Enter after paste and drop keeps the active upload and sends both paths once', async () => {
  const h = await setup([1, 2]); const { ui, testing: t } = h;
  try {
    const input = ui.getByLabelText('Message');
    t.fireEvent.paste(input, { clipboardData: { files: [new File(['image'], 'photo.png', { type: 'image/png' })], getData: () => '' } });
    t.fireEvent.drop(input, { dataTransfer: { types: ['Files'], files: [new File(['data'], 'notes.txt')] } });
    t.fireEvent.keyDown(input, { key: 'Enter' });
    await t.waitFor(() => assert.equal(h.uploads.length, 1));
    assert.equal(h.holds.get(1)?.signal?.aborted, false); h.holds.get(1)!.success();
    await t.waitFor(() => assert.equal(h.uploads.length, 2)); assert.equal(h.controls.length, 0); h.holds.get(2)!.success();
    await t.waitFor(() => assert.equal(h.controls.length, 1));
    assert.match(h.controls[0].control.text, /photo\.png/); assert.match(h.controls[0].control.text, /notes\.txt/);
    assert.equal(h.uploads.length, 2);
  } finally { await h.close(); }
});

test('a submitted upload continues after switching sessions and sends once when complete', async () => {
  const h = await setup([1, 2], true); const t = h.testing; const file = new File([Buffer.alloc(FILE_CHUNK_BYTES + 3, 7)], 'photo.png', { type: 'image/png' });
  try {
    const input = h.ui.getByLabelText('Message') as HTMLTextAreaElement; t.fireEvent.change(input, { target: { value: 'Please inspect' } });
    t.fireEvent.change(h.ui.getByLabelText('File to attach'), { target: { files: [file] } }); await t.waitFor(() => assert.equal(h.uploads.length, 1));
    t.fireEvent.click(h.ui.getByRole('button', { name: 'Send' })); assert.equal(input.value, '');
    assert.equal(h.holds.get(1)?.signal?.aborted, false); assert.equal(h.controls.length, 0); assert.ok(h.ui.getByText(/Waiting for attachments to upload/));
    await switchToOther(h);
    h.holds.get(1)!.success(); await t.waitFor(() => assert.equal(h.uploads.length, 2));
    assert.deepEqual(h.uploads.map(op => op.offset), [0, FILE_CHUNK_BYTES]); h.holds.get(2)!.success(); await t.waitFor(() => assert.equal(h.controls.length, 1), { timeout: 5000 });
    assert.equal(h.controls[0].session, 'session'); assert.match(h.controls[0].control.text, /Please inspect \[Image 1\]\(.+photo\.png\)/);
    assert.equal(h.uploads[0].id, h.uploads[1].id); assert.equal(h.controls.length, 1);
  } finally { await h.close(); }
});

test('removing a submitted upload cancels it without sending', async () => {
  const h = await setup([1, 2]); const t = h.testing; const file = new File(['data'], 'data.txt', { type: 'text/plain' });
  try {
    t.fireEvent.change(h.ui.getByLabelText('File to attach'), { target: { files: [file] } }); await t.waitFor(() => assert.equal(h.uploads.length, 1));
    t.fireEvent.click(h.ui.getByRole('button', { name: 'Send' }));
    t.fireEvent.click(h.ui.getByRole('button', { name: 'Remove from queue' })); await t.waitFor(() => assert.equal(h.holds.get(1)?.signal?.aborted, true)); assert.equal(h.uploads.length, 1);
    assert.equal(h.controls.length, 0); assert.equal(h.ui.queryByRole('region', { name: 'Message queue' }), null);
  } finally { await h.close(); }
});

test('a submitted message waits for every attachment before it is sent', async () => {
  const h = await setup([1, 2, 3]); const t = h.testing;
  try {
    const files = [new File(['first'], 'first.txt', { type: 'text/plain' }), new File(['second'], 'second.txt', { type: 'text/plain' })];
    t.fireEvent.change(h.ui.getByLabelText('File to attach'), { target: { files } }); await t.waitFor(() => assert.equal(h.uploads.length, 1));
    t.fireEvent.click(h.ui.getByRole('button', { name: 'Send' })); h.holds.get(1)!.success();
    await t.waitFor(() => assert.equal(h.uploads.length, 2)); assert.equal(h.controls.length, 0); h.holds.get(2)!.success();
    await t.waitFor(() => assert.equal(h.controls.length, 1)); assert.match(h.controls[0].control.text, /\[File 1\]\(.+first\.txt\)\n\[File 2\]\(.+second\.txt\)/);
  } finally { await h.close(); }
});

test('failed submitted uploads need attention and retain their message for recovery', async () => {
  const h = await setup([1, 2], true); const t = h.testing; const file = new File([Buffer.alloc(FILE_CHUNK_BYTES + 3, 7)], 'photo.png', { type: 'image/png' });
  try {
    t.fireEvent.change(h.ui.getByLabelText('Message'), { target: { value: 'Keep this' } }); t.fireEvent.change(h.ui.getByLabelText('File to attach'), { target: { files: [file] } });
    await t.waitFor(() => assert.equal(h.uploads.length, 1)); t.fireEvent.click(h.ui.getByRole('button', { name: 'Send' })); h.holds.get(1)!.success(); await t.waitFor(() => assert.equal(h.uploads.length, 2));
    await switchToOther(h);
    h.holds.get(2)!.fail(); await t.waitFor(() => assert.ok(h.ui.getByRole('region', { name: 'Uploads need attention' }))); assert.equal(h.controls.length, 0);
    const area = h.ui.getByRole('region', { name: 'Uploads need attention' }); t.fireEvent.click(t.within(area).getByRole('link', { name: /Upload work/ }));
    await t.waitFor(() => assert.ok(h.ui.getByText(/Upload needs attention/))); t.fireEvent.click(h.ui.getByRole('button', { name: 'Recall' }));
    assert.equal((h.ui.getByLabelText('Message') as HTMLTextAreaElement).value, 'Keep this [Image 1]'); assert.ok(h.ui.getByRole('button', { name: 'Choose file for Image 1' }));
  } finally { await h.close(); }
});

test('a submitted upload interrupted by reload is held for attention without sending', async () => {
  const h = await setup([1, 2]); const t = h.testing; const file = new File([Buffer.alloc(FILE_CHUNK_BYTES + 3, 7)], 'photo.png', { type: 'image/png' });
  try {
    t.fireEvent.change(h.ui.getByLabelText('File to attach'), { target: { files: [file] } }); await t.waitFor(() => assert.equal(h.uploads.length, 1));
    t.fireEvent.click(h.ui.getByRole('button', { name: 'Send' })); assert.equal(h.uploads.length, 1);
    h.ui.unmount(); const ui = h.render(); await t.waitFor(() => assert.ok(ui.getByText(/Upload needs attention/)), { timeout: 5000 }); assert.equal(h.controls.length, 0);
    t.fireEvent.click(ui.getByRole('button', { name: 'Recall' })); assert.equal((ui.getByLabelText('Message') as HTMLTextAreaElement).value, ''); assert.ok(ui.getByRole('button', { name: 'Choose file for Image 1' }));
  } finally { await h.close(); }
});

test('agy picker, drop and WebP paste share one path-only submission queue', async () => {
  const h = await setup([3, 4], false, true), { ui, testing: t } = h;
  try {
    const input = ui.getByLabelText('Message'); t.fireEvent.change(input, { target: { value: 'Inspect' } });
    t.fireEvent.change(ui.getByLabelText('File to attach'), { target: { files: [new File(['one'], 'one.txt')] } });
    t.fireEvent.drop(input, { dataTransfer: { types: ['Files'], files: [new File(['two'], 'two.txt')] } });
    // Some clipboards supply a WebP filename without a MIME type. Do not label it PNG or re-encode it.
    const bytes = readFileSync(new URL('./fixtures/green.webp', import.meta.url));
    t.fireEvent.paste(input, { clipboardData: { files: [new File([bytes], 'image.webp')], getData: () => '' } });
    await t.waitFor(() => assert.equal(h.uploads.length, 3));
    assert.match(h.uploads[2].name, /^pasted-image-.*\.webp$/); assert.equal(h.controls.length, 0);
    const card = ui.getByRole('button', { name: /Preview Image 1: pasted-image-.*\.webp/ }); assert.ok(card.querySelector('.attachment-thumbnail'));
    t.fireEvent.click(card); assert.ok(ui.getByRole('dialog', { name: 'File preview' }).querySelector('img[src^="blob:"]'));
    t.fireEvent.click(ui.getByRole('button', { name: /^Close (?:preview|tab: .*pasted-image-)/ }));
    t.fireEvent.click(ui.getByRole('button', { name: 'Send' })); assert.equal(h.holds.get(3)?.signal?.aborted, false);
    assert.equal(h.controls.length, 0); h.holds.get(3)!.success();
    await t.waitFor(() => assert.equal(h.controls.length, 1));
    const paths = h.uploads.slice(0, 3).map(op => join(h.native.root, `${op.id}-${op.name}`));
    assert.deepEqual(h.controls[0].control, { kind: 'prompt', text: `Inspect [File 1](${paths[0]}) [File 2](${paths[1]}) [Image 1](${paths[2]})` });
    assert.deepEqual(readFileSync(paths[2]), bytes);
  } finally { await h.close(); }
});
