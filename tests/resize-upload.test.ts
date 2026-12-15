import test from 'node:test';
import assert from 'node:assert/strict';
import { resizeUpload } from '../apps/web/src/resize-upload.ts';

test('prepares large raster images and leaves unsupported, small, and failed images alone', async () => {
  const savedBitmap = globalThis.createImageBitmap;
  const savedDocument = globalThis.document;
  const savedFile = globalThis.File;
  const { File } = await import('node:buffer');
  Object.assign(globalThis, { File });
  let width = 3000, height = 1500, closed = 0;
  Object.assign(globalThis, {
    createImageBitmap: async () => ({ width, height, close: () => { closed++; } }),
    document: { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob: (callback: (blob: Blob) => void, type: string) => callback(new Blob(['small'], { type })) }) },
  });
  try {
    const image = new File(['large image'], 'photo.jpg', { type: 'image/jpeg' }) as unknown as globalThis.File;
    const result = await resizeUpload(image);
    assert.notEqual(result, image); assert.equal(result.name, image.name); assert.equal(result.type, image.type); assert.equal(closed, 1);
    width = 100; height = 100;
    assert.equal(await resizeUpload(image), image);
    const gif = new File(['gif'], 'animation.gif', { type: 'image/gif' }) as unknown as globalThis.File;
    assert.equal(await resizeUpload(gif), gif);
    Object.assign(globalThis, { createImageBitmap: async () => { throw new Error('decode failed'); } });
    assert.equal(await resizeUpload(image), image);
  } finally {
    Object.assign(globalThis, { createImageBitmap: savedBitmap, document: savedDocument, File: savedFile });
  }
});
