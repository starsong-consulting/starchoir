import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { File } from 'node:buffer';

test('handoff during image preparation retains the original attachment', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const saved = { window: globalThis.window, document: globalThis.document, File: globalThis.File, bitmap: globalThis.createImageBitmap, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, File });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
  let finish!: (bitmap: ImageBitmap) => void;
  globalThis.createImageBitmap = () => new Promise(resolve => { finish = resolve; });
  const oldCreate = URL.createObjectURL, oldRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => 'blob:test'; URL.revokeObjectURL = () => {};
  const React = await import('react');
  const { render, act, cleanup } = await import('@testing-library/react');
  const { FileUpload } = await import('../apps/web/src/FileUpload.tsx');
  const { newUploads } = await import('../apps/web/src/upload-draft.ts');
  let id = '';
  const ref = React.createRef<import('../apps/web/src/FileUpload.tsx').FileUploadHandle>();
  try {
    render(React.createElement(FileUpload, { session: 'session', available: true, ref, onAdd: files => { const added = newUploads('', [], files); id = added[0].id; return added; } }));
    const file = new File(['original'], 'photo.jpg', { type: 'image/jpeg' }) as unknown as globalThis.File;
    await act(async () => { ref.current!.paste([file]); });
    assert.ok(id);
    let source: ReturnType<import('../apps/web/src/FileUpload.tsx').FileUploadHandle['handoff']> | undefined;
    await act(async () => { source = ref.current!.handoff([id]); });
    assert.equal(source!.get(id)?.file, file);
    await act(async () => { finish({ width: 3000, height: 1500, close() {} } as ImageBitmap); });
    assert.equal(source!.get(id)?.file, file);
  } finally {
    cleanup(); URL.createObjectURL = oldCreate; URL.revokeObjectURL = oldRevoke;
    Object.assign(globalThis, { window: saved.window, document: saved.document, File: saved.File, createImageBitmap: saved.bitmap });
    if (saved.navigator) Object.defineProperty(globalThis, 'navigator', saved.navigator); else Reflect.deleteProperty(globalThis, 'navigator');
    dom.window.close();
  }
});
