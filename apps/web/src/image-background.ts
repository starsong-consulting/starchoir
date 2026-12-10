import React from 'react';

export type ImageBackground = { mode: 'checkerboard' | 'dark' | 'light' | 'custom'; custom: string };
const STORAGE_PREFIX = 'starchoir.imagePreviewBackground.v1:';
const DEFAULT_BACKGROUND: ImageBackground = { mode: 'checkerboard', custom: '#808080' };
type BackgroundEvent = CustomEvent<{ key: string; background: ImageBackground }>;

export function imageBackgroundKey(sessionId?: string) {
  return `${STORAGE_PREFIX}${encodeURIComponent(sessionId || 'local')}`;
}
function read(key: string): ImageBackground {
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) ?? 'null') as Partial<ImageBackground> | null;
    if (saved && ['checkerboard', 'dark', 'light', 'custom'].includes(saved.mode ?? '') && /^#[0-9a-f]{6}$/i.test(saved.custom ?? '')) return { mode: saved.mode as ImageBackground['mode'], custom: saved.custom! };
  } catch { /* Use the default when storage is unavailable or malformed. */ }
  return DEFAULT_BACKGROUND;
}
function color(background: ImageBackground) {
  return background.mode === 'dark' ? '#17191c' : background.mode === 'light' ? '#f4f5f6' : background.custom;
}
export function imageBackgroundStyle(background: ImageBackground): React.CSSProperties {
  return { '--image-preview-background': color(background) } as React.CSSProperties;
}
export function imageBackgroundClass(background: ImageBackground) {
  return background.mode === 'checkerboard' ? ' image-checkerboard' : '';
}
export function useImageBackground(sessionId?: string) {
  const key = imageBackgroundKey(sessionId);
  const [background, setBackground] = React.useState(() => read(key));
  React.useEffect(() => {
    setBackground(read(key));
    const changed = (event: Event) => { if ((event as BackgroundEvent).detail?.key === key) setBackground((event as BackgroundEvent).detail.background); };
    const storage = (event: StorageEvent) => { if (event.key === key) setBackground(read(key)); };
    window.addEventListener('starchoir:image-background', changed);
    window.addEventListener('storage', storage);
    return () => { window.removeEventListener('starchoir:image-background', changed); window.removeEventListener('storage', storage); };
  }, [key]);
  const update = React.useCallback((next: ImageBackground) => {
    setBackground(next);
    try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { /* The choice still applies to this page. */ }
    window.dispatchEvent(new window.CustomEvent('starchoir:image-background', { detail: { key, background: next } }));
  }, [key]);
  return [background, update] as const;
}
