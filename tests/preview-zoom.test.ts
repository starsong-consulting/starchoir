import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { stepPreviewZoom } from '../apps/web/src/PreviewZoomControls.tsx';

test('zoom steps snap in the requested direction and extend past the standard range for 3D models', () => {
  assert.equal(stepPreviewZoom(.63, -1), .5);
  assert.equal(stepPreviewZoom(.63, 1), .75);
  assert.equal(stepPreviewZoom(1 - Number.EPSILON, 1), 1.5);
  assert.equal(stepPreviewZoom(1 + Number.EPSILON, -1), .75);
  assert.equal(stepPreviewZoom(.1, -1), .05);
  assert.equal(stepPreviewZoom(.05, 1), .1);
  assert.equal(stepPreviewZoom(4, 1), 8);
  assert.equal(stepPreviewZoom(8, -1), 4);
});

test('repeated image zoom clicks reach half and native size from an arbitrary fit scale', async () => {
  const dom = new JSDOM('<!doctype html><body><div id="toolbar"></div></body>', { url: 'https://coordinator.example' });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  dom.window.HTMLCanvasElement.prototype.getContext = () => null;
  const React = await import('react');
  const { render, fireEvent, cleanup } = await import('@testing-library/react');
  const { PreviewToolbarContext } = await import('../apps/web/src/FilePreviewDialog.tsx');
  const { ZoomableImage } = await import('../apps/web/src/ZoomableImage.tsx');
  try {
    const toolbar = dom.window.document.querySelector<HTMLDivElement>('#toolbar')!;
    const ui = render(React.createElement(PreviewToolbarContext.Provider, { value: toolbar }, React.createElement(ZoomableImage, { src: '/test.png', alt: 'Test image' })));
    const image = ui.getByRole('img', { name: 'Test image' });
    const viewport = ui.getByRole('region', { name: 'Image preview, drag to pan' });
    Object.defineProperties(image, { naturalWidth: { value: 2000 }, naturalHeight: { value: 1000 } });
    Object.defineProperties(viewport, { clientWidth: { value: 840 }, clientHeight: { value: 720 } });
    const zoomIn = ui.getByRole('button', { name: 'Zoom in' });
    const zoomOut = ui.getByRole('button', { name: 'Zoom out' });
    const scale = ui.getByRole('status');
    fireEvent.load(image);
    assert.equal(scale.textContent, '42%');
    const pointer = (type: string, clientX: number, clientY: number) => {
      const event = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
      Object.defineProperties(event, { pointerType: { value: 'mouse' }, pointerId: { value: 1 } });
      fireEvent(image, event);
    };
    pointer('pointerdown', 80, 90); pointer('pointermove', 120, 110); pointer('pointerup', 120, 110);
    assert.equal(image.style.translate, '40px 20px');
    pointer('pointermove', 170, 130);
    assert.equal(image.style.translate, '40px 20px');
    for (const [percent, width] of [[50, 1000], [75, 1500], [100, 2000], [150, 3000]]) {
      fireEvent.click(zoomIn);
      assert.equal(scale.textContent, `${percent}%`);
      assert.equal(image.style.width, `${width}px`);
    }
    assert.equal(image.style.translate, '');
    Object.defineProperties(viewport, { scrollWidth: { value: 3000 }, scrollHeight: { value: 1500 } });
    viewport.scrollLeft = 100; viewport.scrollTop = 90;
    pointer('pointerdown', 100, 120); pointer('pointermove', 65, 60); pointer('lostpointercapture', 65, 60);
    pointer('pointermove', 50, 50);
    assert.deepEqual([viewport.scrollLeft, viewport.scrollTop], [135, 150]);
    for (const percent of [100, 75, 50, 42]) {
      fireEvent.click(zoomOut);
      assert.equal(scale.textContent, `${percent}%`);
    }
    assert.equal((zoomOut as HTMLButtonElement).disabled, true);
  } finally { cleanup(); Object.assign(globalThis, original); dom.window.close(); }
});
