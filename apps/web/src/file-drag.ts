import { finePointer } from './pointer.ts';
/** A file of a session being dragged, from a link, a list or a folder, onto a frame of a preview layout. */
export const FILE_DRAG = 'application/x-starchoir-file';
export function setFileDrag(transfer: DataTransfer | null, session: string, path: string) {
  if (!transfer) return;
  transfer.setData(FILE_DRAG, JSON.stringify({ session, path })); transfer.setData('text/plain', path); transfer.effectAllowed = 'copy';
}
// Touch screens use a long press for selection and menus; dragging is for a mouse or pen.
export const canDragFiles = finePointer;
export const hasFileDrag = (transfer: DataTransfer | null) => !!transfer && [...transfer.types].includes(FILE_DRAG);
export function readFileDrag(transfer: DataTransfer | null): { session: string; path: string } | undefined {
  try {
    const value = JSON.parse(transfer?.getData(FILE_DRAG) || 'null') as { session?: unknown; path?: unknown } | null;
    return value && typeof value.session === 'string' && typeof value.path === 'string' && value.path ? { session: value.session, path: value.path } : undefined;
  } catch { return undefined; }
}
