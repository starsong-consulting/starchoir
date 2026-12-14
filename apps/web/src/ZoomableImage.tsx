import React from 'react';
import { useMountedThumbnail } from './ContentThumbnail.tsx';
import { createPortal } from 'react-dom';
import { PreviewFitContext, PreviewToolbarContext, usePreviewInfo } from './FilePreviewDialog.tsx';
import { joinInfo } from './preview-info.ts';
import { PreviewZoomControls, stepPreviewZoom } from './PreviewZoomControls.tsx';
import { Select } from './CommandControls.tsx';
import { imageBackgroundClass, imageBackgroundStyle, useImageBackground } from './image-background.ts';

const MAX_ZOOM = 4;
type Point = { x: number; y: number };
function detectTransparency(image: HTMLImageElement): boolean | undefined {
  try {
    const maxDimension = 512; const ratio = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * ratio)); const height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true }); if (!context) return undefined;
    context.drawImage(image, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 255) return true;
    return false;
  } catch { return undefined; }
}
export function ZoomableImage({ src, alt, sessionId, thumbnail, onUnavailable, details }: { src: string; alt: string; sessionId?: string; thumbnail?: string; onUnavailable?: () => void; /** Format and size, shown with the resolution once the image has loaded. */ details?: string }) {
  const [natural, setNatural] = React.useState<string>();
  React.useEffect(() => setNatural(undefined), [src]);
  usePreviewInfo(joinInfo(details, natural));
  const placeholder = useMountedThumbnail(thumbnail);
  const toolbar = React.useContext(PreviewToolbarContext); const reportFit = React.useContext(PreviewFitContext);
  const [background, setBackground] = useImageBackground(sessionId);
  const [transparency, setTransparency] = React.useState<boolean>();
  function changeBackground(update: Partial<typeof background>) { setBackground({ ...background, ...update }); }
  const viewport = React.useRef<HTMLDivElement>(null); const image = React.useRef<HTMLImageElement>(null);
  const dimensions = React.useRef({ width: 0, height: 0 }); const scaleRef = React.useRef(1); const fitted = React.useRef<'fit' | 'width' | undefined>('fit');
  const anchor = React.useRef<{ x: number; y: number; imageX: number; imageY: number } | null>(null);
  const offset = React.useRef<Point>({ x: 0, y: 0 });
  function translate(x: number, y: number) {
    offset.current = { x, y };
    if (image.current) image.current.style.translate = x || y ? `${x}px ${y}px` : '';
  }
  const pointers = React.useRef(new Map<number, Point>()); const gesture = React.useRef<{ distance: number; scale: number; x: number; y: number; left: number; top: number } | undefined>(undefined);
  const [scale, setScale] = React.useState(1); const [loaded, setLoaded] = React.useState(false);
  function fitScale() { const box = viewport.current; const { width, height } = dimensions.current; return box && width && height && box.clientWidth && box.clientHeight ? Math.min(1, box.clientWidth / width, box.clientHeight / height) : 1; }
  function apply(next: number, point?: Point) {
    const box = viewport.current; const img = image.current; const current = scaleRef.current;
    const zoom = Math.max(Math.min(fitScale(), 1), Math.min(MAX_ZOOM, next));
    if (!box || !img || !dimensions.current.width || Math.abs(zoom - current) < 0.000001) return;
    const center = point ?? { x: box.getBoundingClientRect().left + box.clientWidth / 2, y: box.getBoundingClientRect().top + box.clientHeight / 2 };
    const rect = img.getBoundingClientRect(); anchor.current = { ...center, imageX: (center.x - rect.left) / current, imageY: (center.y - rect.top) / current };
    translate(0, 0); fitted.current = undefined; scaleRef.current = zoom; setScale(zoom);
  }
  function fit(mode: 'fit' | 'width' = 'fit') { translate(0, 0); fitted.current = mode; anchor.current = null; const box = viewport.current; const next = mode === 'width' && box && dimensions.current.width && box.clientWidth ? Math.min(MAX_ZOOM, box.clientWidth / dimensions.current.width) : fitScale(); scaleRef.current = next; setScale(next); if (viewport.current) { viewport.current.scrollLeft = 0; viewport.current.scrollTop = 0; } }
  React.useEffect(() => { reportFit?.(loaded && Math.abs(scale - fitScale()) <= 0.000001); }, [scale, loaded, reportFit]);
  React.useLayoutEffect(() => { const a = anchor.current; const box = viewport.current; const img = image.current; if (!a || !box || !img) return; const rect = img.getBoundingClientRect(); box.scrollLeft += rect.left + a.imageX * scale - a.x; box.scrollTop += rect.top + a.imageY * scale - a.y; anchor.current = null; }, [scale]);
  React.useEffect(() => { const box = viewport.current; if (!box) return; const resize = () => { if (fitted.current) fit(fitted.current); }; const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : undefined; observer?.observe(box); window.addEventListener('resize', resize); return () => { observer?.disconnect(); window.removeEventListener('resize', resize); }; }, []);
  React.useEffect(() => { const box = viewport.current; if (!box) return; const wheel = (event: WheelEvent) => { if (!event.ctrlKey && !event.metaKey) return; event.preventDefault(); apply(scaleRef.current * Math.exp(-event.deltaY * 0.01), { x: event.clientX, y: event.clientY }); }; box.addEventListener('wheel', wheel, { passive: false }); return () => box.removeEventListener('wheel', wheel); }, []);
  function begin() { const box = viewport.current!; const values = [...pointers.current.values()]; if (!values.length) { gesture.current = undefined; return; } const [a, b] = values; gesture.current = { distance: b ? Math.hypot(b.x - a.x, b.y - a.y) : 0, scale: scaleRef.current, x: a.x, y: a.y, left: box.scrollLeft - offset.current.x, top: box.scrollTop - offset.current.y }; }
  function pointerDown(event: React.PointerEvent<HTMLDivElement>) { if (event.pointerType === 'mouse') {
      if (event.button !== 0 || !loaded) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
    }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY }); event.currentTarget.setPointerCapture?.(event.pointerId); begin(); }
  function pointerMove(event: React.PointerEvent<HTMLDivElement>) { if (!pointers.current.has(event.pointerId) || !gesture.current) return; pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY }); const [a, b] = [...pointers.current.values()]; const start = gesture.current; if (b && start.distance) apply(start.scale * Math.hypot(b.x - a.x, b.y - a.y) / start.distance, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }); else if (!b) {
      const box = event.currentTarget;
      const left = start.left - (a.x - start.x); const top = start.top - (a.y - start.y);
      box.scrollLeft = left; box.scrollTop = top;
      // A fitted axis has no scroll range. Let the mouse move it while keeping its center visible.
      if (event.pointerType === 'mouse') {
        const shift = (size: number, content: number, delta: number) => content > size ? 0 : Math.max(-size / 2, Math.min(size / 2, -delta));
        translate(shift(box.clientWidth, box.scrollWidth, left), shift(box.clientHeight, box.scrollHeight, top));
      }
    }
  }
  function pointerEnd(event: React.PointerEvent<HTMLDivElement>) { pointers.current.delete(event.pointerId); if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); begin(); }
  return <div className="image-zoom" style={imageBackgroundStyle(background)}>{toolbar && createPortal(<><PreviewZoomControls label="Image zoom" scale={scale} disabled={!loaded} canOut={scale > Math.min(fitScale(), 1) + 0.000001} canIn={scale < MAX_ZOOM} zoomOut={() => apply(stepPreviewZoom(scaleRef.current, -1))} zoomIn={() => apply(stepPreviewZoom(scaleRef.current, 1))} fit={() => fit()} actual={() => apply(1)} fitWidth={() => fit('width')} /><div className="preview-controls image-background-control"><Select size="sm" aria-label="Image background" title="Image background" value={background.mode} onChange={event => changeBackground({ mode: event.target.value as typeof background.mode })} options={[{ value: 'checkerboard', label: 'Checkerboard' }, { value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'custom', label: 'Custom' }]} />{background.mode === 'custom' && <input type="color" aria-label="Custom image background" title="Custom image background" value={background.custom} onChange={event => changeBackground({ custom: event.currentTarget.value })} />}{transparency && <span className="image-transparency-status" role="img" aria-label="Transparency detected" title="Transparency detected" />}</div></>, toolbar)}<div ref={viewport} className={`image-zoom-viewport${imageBackgroundClass(background)}${loaded ? ' pannable' : ''}`} role="region" aria-label="Image preview, drag to pan" tabIndex={0} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onLostPointerCapture={pointerEnd}><div className="image-zoom-stage">{!loaded && placeholder && <img className="image-zoom-placeholder" src={placeholder} alt="" aria-hidden="true" />}<img onError={onUnavailable} ref={image} fetchPriority="high" src={src} alt={alt} draggable={false} style={loaded ? { width: dimensions.current.width * scale, height: dimensions.current.height * scale } : placeholder ? {position:"absolute",opacity:0} : undefined} onLoad={event => { dimensions.current = { width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }; setNatural(`${event.currentTarget.naturalWidth} \u00d7 ${event.currentTarget.naturalHeight}`); setTransparency(detectTransparency(event.currentTarget)); setLoaded(true); fit(); }} /></div></div></div>;
}
