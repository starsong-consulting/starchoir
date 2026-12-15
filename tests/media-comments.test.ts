import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { mediaStamp, stampedText } from '../apps/web/src/PreviewComments.tsx';

test('media comments start each note at the current playback position', () => {
  assert.equal(mediaStamp(0), '[0:00]');
  assert.equal(mediaStamp(65.9), '[1:05]');
  assert.equal(mediaStamp(3723), '[1:02:03]');
  assert.equal(stampedText('', 65), '[1:05] ');
  assert.equal(stampedText('[1:05] ', 65.4), '[1:05] ');
  assert.equal(stampedText('[1:05] Too loud', 65), '[1:05] Too loud\n[1:05] ');
  assert.equal(stampedText('[1:05] Too loud\n', 92), '[1:05] Too loud\n[1:32] ');
  assert.equal(stampedText('General note', 3723), 'General note\n[1:02:03] ');
});

test('focusing the comment field of a playing preview inserts the position; other files get none', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://test.example' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(callback, 0) });
  const React = await import('react');
  const { render, fireEvent, cleanup, act } = await import('@testing-library/react');
  const { PreviewComments, usePreviewComments } = await import('../apps/web/src/PreviewComments.tsx');
  let position: number | undefined = 42;
  function Preview({ path, media }: { path: string; media: boolean }) {
    const comments = usePreviewComments('session', path, media ? () => position : undefined);
    return React.createElement('div', null, comments?.button, comments?.editor);
  }
  const target = () => ({ key: 'session', name: 'Session', send: () => '' });
  try {
    const ui = render(React.createElement(PreviewComments, { target }, React.createElement(Preview, { path: '/work/take.mp3', media: true })));
    fireEvent.click(ui.getByRole('button', { name: 'Reply' }));
    const field = ui.getByRole('textbox', { name: 'Comment on /work/take.mp3' }) as HTMLTextAreaElement;
    fireEvent.focus(field);
    assert.equal(field.value, '[0:42] ');
    fireEvent.change(field, { target: { value: '[0:42] Vocals drop out' } });
    fireEvent.blur(field); position = 75; fireEvent.focus(field);
    assert.equal(field.value, '[0:42] Vocals drop out\n[1:15] ');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
    ui.rerender(React.createElement(PreviewComments, { target }, React.createElement(Preview, { path: '/work/notes.md', media: false })));
    const text = ui.getByRole('textbox', { name: 'Comment on /work/notes.md' }) as HTMLTextAreaElement;
    fireEvent.focus(text);
    assert.equal(text.value, '');
  } finally { cleanup(); Object.assign(globalThis, original); dom.window.close(); }
});

test('preview comments mention sessions with @ like the composer', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://test.example' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(callback, 0) });
  const React = await import('react');
  const { render, fireEvent, cleanup } = await import('@testing-library/react');
  const { PreviewComments, usePreviewComments } = await import('../apps/web/src/PreviewComments.tsx');
  const { SessionMentionSource } = await import('../apps/web/src/SessionMentionInput.tsx');
  function Preview() { const comments = usePreviewComments('session', '/work/notes.md'); return React.createElement('div', null, comments?.button, comments?.editor); }
  const sessions = [{ id: 'm/r/release', machine: 'm', localId: 'release', runtime: 'r', status: 'online', lastSeen: 1, controllable: true, summary: { name: 'Release work', cwd: '/work' } }];
  let sent: Map<string, string> | undefined;
  const source = { sessions, name: () => 'Release work', machineLabel: () => 'build box', usage: () => 0, connected: true };
  try {
    const ui = render(React.createElement(SessionMentionSource.Provider, { value: source as never }, React.createElement(PreviewComments, { target: () => ({ key: 'session', name: 'Session', send: comments => { sent = comments; return ''; } }) }, React.createElement(Preview))));
    fireEvent.click(ui.getByRole('button', { name: 'Reply' }));
    const field = ui.getByRole('textbox', { name: 'Comment on /work/notes.md' }) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'Ask @Rel', selectionStart: 8, selectionEnd: 8 } });
    field.setSelectionRange(8, 8); fireEvent.select(field);
    const option = await ui.findByRole('option', { name: /Release work/ });
    fireEvent.mouseDown(option); fireEvent.click(option);
    assert.match(field.value, /^Ask @Release work /);
    // The sent comment carries the mention as a session link, as the composer does.
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    assert.match(sent!.get('/work/notes.md')!, /^Ask \[Release work\]\(starchoir-session:m\/release\)/);
  } finally { cleanup(); Object.assign(globalThis, original); dom.window.close(); }
});
