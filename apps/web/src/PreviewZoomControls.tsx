import React from 'react';
import { CommandButton, IconButton } from './CommandControls.tsx';
import { isTopPreview } from './FilePreviewDialog.tsx';

const ZOOM_STOPS = [.1, .2, .25, .5, .75, 1, 1.5, 2, 3, 4];
export type ZoomDirection = -1 | 1;
export function stepPreviewZoom(scale: number, direction: ZoomDirection) {
  // Treat floating-point noise around a stop as an exact match.
  const from = scale * (1 + direction * 1e-6);
  const min = ZOOM_STOPS[0], max = ZOOM_STOPS[ZOOM_STOPS.length - 1];
  if (from <= min || from >= max) {
    // Models can zoom beyond the image/PDF range. Continue from the endpoints.
    const boundary = from <= min ? min : max;
    const band = Math.log2(from / boundary);
    return boundary * 2 ** (direction > 0 ? Math.ceil(band) : Math.floor(band));
  }
  return direction > 0 ? ZOOM_STOPS.find(stop => stop > from)! : ZOOM_STOPS.findLast(stop => stop < from)!;
}

type Actions = { zoomOut: () => void; zoomIn: () => void; fit: () => void; actual: () => void; fitWidth?: () => void; scale: number; disabled?: boolean };
/** + and - zoom, 1 is actual size, F fits, W fits width, Z toggles between fit and actual size. */
function shortcut(key: string, actions: Actions) {
  const { zoomOut, zoomIn, fit, actual, fitWidth, scale } = actions;
  switch (key) {
    case '+': case '=': return zoomIn;
    case '-': case '_': return zoomOut;
    case '1': return actual;
    case 'f': case 'F': return fit;
    case 'w': case 'W': return fitWidth;
    case 'z': case 'Z': return Math.abs(scale - 1) < 0.001 ? fit : actual;
  }
}
function usePreviewZoomKeys(group: React.RefObject<HTMLDivElement | null>, actions: Actions) {
  const current = React.useRef(actions); current.current = actions;
  React.useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || current.current.disabled) return;
      const dialog = group.current?.closest('.file-preview'); if (!dialog || !dialog.matches('.layout-popout') && !isTopPreview(dialog)) return;
      // In a layout of frames the keys belong to the focused frame's viewer.
      const frame = group.current?.closest('.preview-frame'); if (frame && !frame.hasAttribute('data-active')) return;
      const target = event.target as HTMLElement | null;
      // Focus inside the preview, or nowhere in particular; never while typing or inside an open menu.
      if (target && target !== document.body && !dialog.contains(target)) return;
      if (target?.closest?.('input,textarea,select,[contenteditable="true"],[role="combobox"],.command-popover,[aria-expanded="true"]')) return;
      const action = shortcut(event.key, current.current); if (!action) return;
      event.preventDefault(); event.stopPropagation(); action();
    };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  }, [group]);
}
/** Zoom group shared by image, SVG, PDF and 3D previews; `children` replaces the percentage readout. */
export function PreviewZoomControls({ label, scale, disabled, canOut = true, canIn = true, zoomOut, zoomIn, fit, actual, fitWidth, children }: { label: string; scale: number; disabled?: boolean; canOut?: boolean; canIn?: boolean; zoomOut: () => void; zoomIn: () => void; fit: () => void; actual: () => void; fitWidth?: () => void; children?: React.ReactNode }) {
  const group = React.useRef<HTMLDivElement>(null);
  usePreviewZoomKeys(group, { zoomOut: () => { if (canOut) zoomOut(); }, zoomIn: () => { if (canIn) zoomIn(); }, fit, actual, fitWidth, scale, disabled });
  return <div ref={group} className="preview-controls" role="group" aria-label={label}>
    <IconButton icon="zoom-out" size="sm" label="Zoom out" title="Zoom out (-)" disabled={disabled || !canOut} onClick={zoomOut} />
    {children ?? <output className="preview-count" aria-live="polite">{Math.round(scale * 100)}%</output>}
    <IconButton icon="zoom-in" size="sm" label="Zoom in" title="Zoom in (+)" disabled={disabled || !canIn} onClick={zoomIn} />
    <CommandButton variant="ghost" size="sm" disabled={disabled} onClick={fit} title="Fit the whole page or image (F; Z toggles fit and 1:1)">Fit</CommandButton>
    <CommandButton variant="ghost" size="sm" disabled={disabled} onClick={actual} title="Actual size, 100% (1)">1:1</CommandButton>
    {fitWidth && <CommandButton variant="ghost" size="sm" disabled={disabled} onClick={fitWidth} title="Fit width (W)">Fit width</CommandButton>}
  </div>;
}
