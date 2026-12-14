import test from 'node:test';
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { localFile, localFileReference, uploadFile, readFile, fileApi } from '../apps/web/src/files.ts';
import { FILE_CHUNK_BYTES, FILE_READ_CHUNK_BYTES } from '../packages/protocol/src/files.ts';

test('browser uploads preserve session and byte offsets without sending a prompt', async () => {
  const original = globalThis.fetch; const calls: any[] = []; const input = new File([Buffer.alloc(FILE_CHUNK_BYTES + 3, 77)], 'report.txt');
  globalThis.fetch = async (path, init) => {
    assert.equal(path, '/api/files'); const body = JSON.parse(String(init?.body)); calls.push(body);
    const offset = body.operation.offset + Buffer.from(body.operation.data, 'base64').length;
    return Response.json({ name: 'report.txt', total: input.size, offset, complete: offset === input.size, ...(offset === input.size ? { path: '/private/report.txt' } : {}) });
  };
  try {
    const result = await uploadFile('original-session', input as unknown as globalThis.File, () => {});
    assert.equal(result.path, '/private/report.txt'); assert.equal(calls.length, 2); assert.equal(calls[1].operation.offset, FILE_CHUNK_BYTES);
    assert.equal(calls[0].operation.id, calls[1].operation.id); assert.ok(calls.every(call => call.session === 'original-session'));
    assert.equal(localFile('javascript:alert(1)'), undefined); assert.equal(localFile('//example.com/x'), undefined); assert.equal(localFile('report%20one.pdf'), 'report one.pdf');
  } finally { globalThis.fetch = original; }
});
test('file request concurrency is bounded and queued requests can be cancelled without leaking slots', async () => {
  const original = globalThis.fetch; const pending: ((response: Response) => void)[] = []; let calls = 0;
  globalThis.fetch = async () => { calls++; return new Promise<Response>(resolve => pending.push(resolve)); };
  try {
    const first = fileApi('s', { kind: 'read', path: 'one', offset: 0 }); const second = fileApi('s', { kind: 'read', path: 'two', offset: 0 }); const controller = new AbortController(); const third = fileApi('s', { kind: 'read', path: 'three', offset: 0 }, controller.signal); const rejected = assert.rejects(third); const fourth = fileApi('s', { kind: 'read', path: 'four', offset: 0 });
    await new Promise(resolve => setTimeout(resolve, 0)); assert.equal(calls, 2); controller.abort(); await rejected; pending[0](Response.json({ complete: true })); await first; await new Promise(resolve => setTimeout(resolve, 0)); assert.equal(calls, 3); pending[1](Response.json({ complete: true })); pending[2](Response.json({ complete: true })); await Promise.all([second, fourth]);
  } finally { globalThis.fetch = original; }
});

test('local file links decode Windows drive URLs without accepting remote authorities or executable schemes', () => {
  for (const value of ['file:///C:/exports/report%20one.pdf', '/C:/exports/report%20one.pdf', 'C:/exports/report%20one.pdf', 'C:\\exports\\report%20one.pdf', 'file://localhost/C:/exports/report%20one.pdf']) assert.equal(localFile(value), 'C:/exports/report one.pdf', value);
  assert.equal(localFile('file:///work/report%2520.pdf'), '/work/report%20.pdf');
  assert.equal(localFile('file:///work/report.pdf#page=2'), '/work/report.pdf');
  assert.deepEqual(localFileReference('/work/report%23one.html#pcb=view'), { path: '/work/report#one.html', fragment: 'pcb=view' });
  assert.deepEqual(localFileReference('file:///work/report%23one.html#section%202'), { path: '/work/report#one.html', fragment: 'section%202' });
  assert.equal(localFileReference('#fragment'), undefined);
  for (const value of ['javascript:alert(1)', 'data:text/plain,test', 'https://example.com/a.pdf', 'file://server/share/report.pdf', '//server/report.pdf', '\\\\server\\report.pdf', 'C:relative.pdf', '%00.pdf', 'bad%ZZ.pdf']) assert.equal(localFile(value), undefined, value);
});
test('preview truncation reflects retained bytes even when the first wire chunk contains the entire file', async () => {
  const original = globalThis.fetch; const bytes = Buffer.alloc(80 * 1024, 1);
  globalThis.fetch = async () => Response.json({ name: 'image.png', total: bytes.length, offset: bytes.length, complete: true, data: bytes.toString('base64'), version: 'v', mime: 'image/png' });
  try { const result = await readFile('s', 'image.png', 64 * 1024); assert.equal(result.bytes.size, 64 * 1024); assert.equal(result.truncated, true); }
  finally { globalThis.fetch = original; }
});
test('file continuation reuses the first chunk and reads two version-checked chunks concurrently in order', async () => {
  const original = globalThis.fetch; const bytes = Buffer.alloc(FILE_CHUNK_BYTES * 3 + 17); for (let n = 0; n < bytes.length; n++) bytes[n] = n % 251; const calls: number[] = []; const pending = new Map<number, (response: Response) => void>();
  function response(offset: number) { const end = Math.min(offset + FILE_CHUNK_BYTES, bytes.length); return Response.json({ name: 'image.png', total: bytes.length, offset: end, complete: end === bytes.length, data: bytes.subarray(offset, end).toString('base64'), version: 'v1', mime: 'image/png' }); }
  globalThis.fetch = async (_path, init) => { const op = JSON.parse(String(init?.body)).operation; calls.push(op.offset); if (!op.offset) return response(0); assert.equal(op.version, 'v1'); return new Promise<Response>(resolve => pending.set(op.offset, resolve)); };
  try {
    const preview = await readFile('s', 'image.png', 64 * 1024); assert.equal(preview.bytes.size, 64 * 1024); assert.deepEqual(calls, [0]); const full = readFile('s', 'image.png', undefined, undefined, preview.seed);
    await new Promise(resolve => setTimeout(resolve, 0)); assert.deepEqual(calls, [0, FILE_CHUNK_BYTES, FILE_CHUNK_BYTES * 2]); pending.get(FILE_CHUNK_BYTES * 2)!(response(FILE_CHUNK_BYTES * 2)); pending.get(FILE_CHUNK_BYTES)!(response(FILE_CHUNK_BYTES)); await new Promise(resolve => setTimeout(resolve, 0)); assert.equal(calls.at(-1), FILE_CHUNK_BYTES * 3); pending.get(FILE_CHUNK_BYTES * 3)!(response(FILE_CHUNK_BYTES * 3)); const result = await full; assert.deepEqual(Buffer.from(await result.bytes.arrayBuffer()), bytes); assert.equal(result.truncated, false); assert.equal(calls.filter(offset => offset === 0).length, 1);
    await assert.rejects(readFile('other', 'image.png', undefined, undefined, preview.seed), /Invalid file preview/);
  } finally { globalThis.fetch = original; }
});

test('capable agents use larger reads after a small preview and reduce HTTP requests', async () => {
  const original = globalThis.fetch; const bytes = Buffer.alloc(400 * 1024, 9); const calls: { offset: number; length: number }[] = [];
  globalThis.fetch = async (_path, init) => { const op = JSON.parse(String(init?.body)).operation; calls.push({ offset: op.offset, length: op.length }); const end = Math.min(op.offset + op.length, bytes.length); return Response.json({ name: 'image.png', total: bytes.length, offset: end, complete: end === bytes.length, data: bytes.subarray(op.offset, end).toString('base64'), version: 'v1', mime: 'image/png' }); };
  try {
    const preview = await readFile('s', 'image.png', 64 * 1024, undefined, undefined, true); assert.equal(preview.bytes.size, 64 * 1024); const result = await readFile('s', 'image.png', undefined, undefined, preview.seed, true); assert.deepEqual(Buffer.from(await result.bytes.arrayBuffer()), bytes); assert.deepEqual(calls, [{ offset: 0, length: 64 * 1024 }, { offset: 64 * 1024, length: FILE_READ_CHUNK_BYTES }, { offset: 64 * 1024 + FILE_READ_CHUNK_BYTES, length: FILE_READ_CHUNK_BYTES }]);
  } finally { globalThis.fetch = original; }
});

test('parallel file reads reject changed versions and cancel the other in-flight request', async () => {
  const original = globalThis.fetch; let aborted = false; const total = FILE_CHUNK_BYTES * 3;
  globalThis.fetch = async (_path, init) => { const op = JSON.parse(String(init?.body)).operation; const data = Buffer.alloc(FILE_CHUNK_BYTES).toString('base64'); if (!op.offset) return Response.json({ total, offset: FILE_CHUNK_BYTES, complete: false, data, version: 'v1' }); if (op.offset === FILE_CHUNK_BYTES) return Response.json({ total, offset: FILE_CHUNK_BYTES * 2, complete: false, data, version: 'v2' }); return new Promise<Response>((_resolve, reject) => { const signal = init!.signal as AbortSignal; signal.addEventListener('abort', () => { aborted = true; reject(Error('cancelled')); }, { once: true }); }); };
  try { await assert.rejects(readFile('s', 'changed'), /File changed/); await new Promise(resolve => setTimeout(resolve, 0)); assert.equal(aborted, true); } finally { globalThis.fetch = original; }
});

test('image previews reuse the first chunk without downloading it again', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' }); const original = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch }; Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react'); const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react'); const { FileContext, FileLink } = await import('../apps/web/src/FileAttachment.tsx'); const bytes = Buffer.alloc(80 * 1024, 3); const offsets: number[] = [];
  globalThis.fetch = async (_path, init) => { const op = JSON.parse(String(init?.body)).operation; offsets.push(op.offset); return Response.json({ name: 'image.png', total: bytes.length, offset: bytes.length, complete: true, data: bytes.toString('base64'), version: 'v', mime: 'image/png' }); };
  try { const ui = render(React.createElement(FileContext.Provider, { value: { session: 's', available: true } }, React.createElement(FileLink, { path: 'image.png', children: 'Image' }))); fireEvent.click(ui.getByRole('button', { name: 'Image' })); await waitFor(() => assert.ok(ui.getByRole('img', { name: 'image.png' }))); assert.deepEqual(offsets, [0]); }
  finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 30)); Object.assign(globalThis, original); dom.window.close(); }
});

test('checked TSV preview pins headers, pages rows, navigates cells and keeps HTML inert in both views', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://coordinator.example' });
  const original = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react'); const { render, fireEvent, cleanup } = await import('@testing-library/react');
  const { FileLink, FileContext } = await import('../apps/web/src/FileAttachment.tsx');
  const previousDialog = globalThis.HTMLDialogElement;
  Object.assign(globalThis, { HTMLDialogElement: dom.window.HTMLDialogElement });
  const bytes = Buffer.from('City\tNote\r\n' + Array.from({ length: 70 }, (_, i) => `row-${i}\t"<img src=x>"`).join('\r\n'));
  const reads: number[] = [];
  globalThis.fetch = async (url, init) => { assert.equal(url, '/api/files'); const { session, operation } = JSON.parse(String(init?.body)); assert.equal(session, 's'); reads.push(operation.length); return Response.json({ name: 'cities.tsv', mime: 'application/octet-stream', total: bytes.length, offset: bytes.length, complete: true, data: bytes.toString('base64'), version: 'v' }); };
  try {
    const ui = render(React.createElement(FileContext.Provider, { value: { session: 's', available: true, largeFileReads: true } }, React.createElement(FileLink, { path: 'cities.tsv', children: 'Cities' })));
    fireEvent.click(ui.getByRole('button', { name: 'Cities' })); const header = await ui.findByRole('columnheader', { name: 'City' });
    assert.deepEqual(reads, [64 * 1024]);
    assert.equal(header.getAttribute('scope'), 'col'); assert.equal(ui.getAllByRole('row').length, 51);
    fireEvent.keyDown(header, { key: 'ArrowDown' }); assert.equal(dom.window.document.activeElement?.textContent, 'row-0');
    fireEvent.click(ui.getByRole('button', { name: 'Next' })); assert.ok(ui.getByRole('cell', { name: 'row-69' }));
    fireEvent.click(ui.getByRole('radio', { name: 'Both' })); assert.match(ui.container.ownerDocument.querySelector('.data-source')!.textContent!, /<img src=x>/);
    assert.equal(ui.getByRole('dialog').querySelector('img'), null);
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 30)); Object.assign(globalThis, original, { HTMLDialogElement: previousDialog }); dom.window.close(); }
});

test('YAML sections expand independently without interpreting scalar markup', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://coordinator.example' });
  const original = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react'); const { render, fireEvent, cleanup, waitFor } = await import('@testing-library/react');
  const { StructuredPreview } = await import('../apps/web/src/StructuredPreview.tsx');
  try {
    const ui = render(React.createElement(StructuredPreview, { format: 'yaml', partial: false, text: 'a: [<script>]\nb: [hidden-value]' }));
    const summary = ui.getByText('a:', { exact: false }).closest('summary')!; assert.equal(ui.queryByText('<script>'), null);
    fireEvent.click(summary); await waitFor(() => assert.ok(ui.getByText('<script>'))); assert.equal(ui.queryByText('hidden-value'), null);
    assert.equal(ui.container.querySelector('script'), null); fireEvent.click(summary); await waitFor(() => assert.ok(!ui.queryByText('<script>')));
  } finally { cleanup(); Object.assign(globalThis, original); dom.window.close(); }
});

test('local conversation files fetch only on click and HTML source remains inert', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const original = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  const React = await import('react'); const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { FileContext } = await import('../apps/web/src/FileAttachment.tsx'); const { SafeMarkdown } = await import('../apps/web/src/SafeMarkdown.tsx');
  let calls = 0; let expectedPath = 'report.html'; const bytes = Buffer.from('<script>alert(1)</script><img src="https://evil.example">');
  globalThis.fetch = async (path, init) => { if (String(path) === '/api/html-preview') return Response.json({ id: '11111111-1111-4111-8111-111111111111' }); if (String(path) === '/api/html-preview/delete') return Response.json({ ok: true }); calls++; const request = JSON.parse(String(init?.body)); assert.equal(request.session, 's'); assert.equal(request.operation.path, expectedPath); return Response.json({ name: expectedPath.endsWith('.pdf') ? 'report.txt' : 'report.html', total: bytes.length, offset: bytes.length, complete: true, data: bytes.toString('base64'), version: 'version', mime: 'text/plain' }); };
  try {
    const ui = render(React.createElement(FileContext.Provider, { value: { session: 's', available: true } }, React.createElement(SafeMarkdown, { text: '[Report](report.html)' })));
    assert.equal(calls, 0); fireEvent.click(ui.getByRole('button', { name: 'Report' }));
    await waitFor(() => assert.ok(ui.getByTitle('HTML preview: report.html'))); fireEvent.click(ui.getByRole('radio', { name: 'Source' }));
    const preview = ui.getByRole('dialog', { name: 'File preview' }); assert.match(preview.textContent!, /<script>/); assert.equal(preview.querySelector('script,img,iframe'), null);
    fireEvent.click(ui.getByRole('button', { name: 'Close preview' })); assert.equal(ui.queryByRole('dialog'), null);
    expectedPath = 'C:/exports/report one.pdf';
    ui.rerender(React.createElement(FileContext.Provider, { value: { session: 's', available: true } }, React.createElement(SafeMarkdown, { text: '[Windows report](file:///C:/exports/report%20one.pdf)' })));
    assert.equal(calls, 1); fireEvent.click(ui.getByRole('button', { name: 'Windows report' }));
    await waitFor(() => assert.ok(dom.window.document.querySelector('.file-preview pre'))); assert.equal(calls, 2);
    fireEvent.click(ui.getByRole('button', { name: 'Close preview' }));
    ui.rerender(React.createElement(FileContext.Provider, { value: { session: 's', available: false } }, React.createElement(SafeMarkdown, { text: '[Report](report.html)' })));
    assert.equal(ui.getByRole('button', { name: 'Report' }).getAttribute('aria-disabled'), 'true');
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, original); dom.window.close(); }
});
test('text file preview copies the complete artifact and toggles safe Markdown rendering', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example' });
  const original = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch }; const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement }); Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
  const copied: string[] = []; Object.defineProperty(dom.window.navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
  const React = await import('react'); const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { FileContext, FileLink } = await import('../apps/web/src/FileAttachment.tsx');
  const text = '# Release notes\n\n**Ready**'; const bytes = Buffer.from(text);
  globalThis.fetch = async (_path, init) => { const request = JSON.parse(String(init?.body)); assert.equal(request.session, 's'); assert.equal(request.operation.path, 'notes.md'); return Response.json({ name: 'notes.md', total: bytes.length, offset: bytes.length, complete: true, data: bytes.toString('base64'), version: 'v1', mime: 'text/plain' }); };
  try {
    const ui = render(React.createElement(FileContext.Provider, { value: { session: 's', available: true } }, React.createElement(FileLink, { path: 'notes.md', children: 'Open notes' })));
    fireEvent.click(ui.getByRole('button', { name: 'Open notes' })); await waitFor(() => assert.ok(ui.getByRole('radio', { name: 'Preview' })));
    fireEvent.click(ui.getByRole('radio', { name: 'Preview' }));
    const dialog = ui.getByRole('dialog', { name: 'File preview' }); assert.equal(dialog.querySelector('h1')?.textContent, 'Release notes'); assert.equal(dialog.querySelector('strong')?.textContent, 'Ready');
    fireEvent.click(ui.getByRole('radio', { name: 'Side by side' })); assert.ok(dialog.querySelector('.markdown-split pre')?.textContent?.includes('**Ready**')); assert.equal(dialog.querySelector('.markdown-file-preview strong')?.textContent, 'Ready');
    fireEvent.click(ui.getByRole('button', { name: 'Copy file text' })); await waitFor(() => assert.deepEqual(copied, [text])); assert.match(dialog.textContent!, /Text copied to clipboard/);
    fireEvent.click(ui.getByRole('radio', { name: 'Source' })); assert.ok(dialog.querySelector('pre')?.textContent?.includes('**Ready**'));
    fireEvent.click(ui.getByRole('button', { name: 'Close preview' }));
  } finally { cleanup(); await new Promise(resolve => setTimeout(resolve, 50)); Object.assign(globalThis, original); if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor); else Reflect.deleteProperty(globalThis, 'navigator'); dom.window.close(); }
});
