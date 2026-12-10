import React from 'react';
import { hasDraggedFiles } from './file-drop.ts';

export function useFileDrop(session: string | undefined, available: boolean, drop: (data: DataTransfer) => void) {
  const [dragging, setDragging] = React.useState(false);
  const depth = React.useRef(0);
  const reset = React.useCallback(() => { depth.current = 0; setDragging(false); }, []);
  React.useEffect(() => {
    reset();
    if (!session) return;
    // A file dropped outside the composer must not navigate away from unsent drafts.
    const preventNavigation = (event: DragEvent) => {
      if (hasDraggedFiles(event.dataTransfer) && !event.defaultPrevented) { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'; }
    };
    const finish = (event: DragEvent) => { preventNavigation(event); reset(); };
    window.addEventListener('dragover', preventNavigation); window.addEventListener('drop', finish); window.addEventListener('dragend', reset); window.addEventListener('blur', reset);
    return () => { window.removeEventListener('dragover', preventNavigation); window.removeEventListener('drop', finish); window.removeEventListener('dragend', reset); window.removeEventListener('blur', reset); };
  }, [session, reset]);
  return {
    dragging,
    handlers: {
      onDragEnter(event: React.DragEvent) { if (!hasDraggedFiles(event.dataTransfer)) return; event.preventDefault(); depth.current++; setDragging(true); },
      onDragOver(event: React.DragEvent) { if (!hasDraggedFiles(event.dataTransfer)) return; event.preventDefault(); event.dataTransfer.dropEffect = available ? 'copy' : 'none'; },
      onDragLeave(event: React.DragEvent) { if (!depth.current) return; event.preventDefault(); if (--depth.current === 0) setDragging(false); },
      onDrop(event: React.DragEvent) { reset(); if (!hasDraggedFiles(event.dataTransfer)) return; event.preventDefault(); drop(event.dataTransfer); },
    },
  };
}
