import { useRef, type MouseEvent, type TouchEvent } from 'react';

/** A swipe from the right part of a pane asks its actions menu to open, as a sheet. */
export const OPEN_PANE_ACTIONS = 'starchoir-open-pane-actions';
export const openPaneActions = (target: Element) => target.ownerDocument.defaultView?.dispatchEvent(new CustomEvent(OPEN_PANE_ACTIONS, { detail: target }));
/** A leftward swipe counts when it starts in this share of the width, measured from the right. */
const RIGHT_ZONE = .3;
interface Swipe { id: number; x: number; y: number; at: number; target: Element; fromRight: boolean; }
const zoomed = (element: HTMLElement) => (element.ownerDocument.defaultView?.visualViewport?.scale ?? 1) !== 1;
export function useSessionSwipe(enabled: boolean, open: () => void, openActions?: (target: Element) => void) {
  const start = useRef<Swipe | null>(null);
  const suppressClick = useRef<{ target: Element; until: number } | null>(null);
  const clear = () => { start.current = null; };
  return {
    onTouchStart(event: TouchEvent<HTMLElement>) {
      clear(); suppressClick.current = null;
      if (!enabled || zoomed(event.currentTarget) || event.touches.length !== 1 || event.currentTarget.ownerDocument.getSelection()?.toString()) return;
      const target = event.target as HTMLElement;
      if (!target.closest || target.closest('input, textarea, select, button, a, label, [role="button"], [role="checkbox"], [role="radio"], [contenteditable]:not([contenteditable="false"]), [role="slider"], [role="listbox"]')) return;
      // Only local content scrollers own horizontal gestures, not the navigation viewport.
      for (let node: HTMLElement | null = target; node && node !== event.currentTarget; node = node.parentElement) {
        if (node.classList.contains('session-scroll')) break;
        if (node.scrollWidth > node.clientWidth && /^(auto|scroll)$/.test(event.currentTarget.ownerDocument.defaultView!.getComputedStyle(node).overflowX)) return;
      }
      const touch = event.touches[0];
      const bounds = event.currentTarget.getBoundingClientRect();
      start.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY, at: Date.now(), target: target.closest('summary') ?? target, fromRight: touch.clientX >= bounds.right - bounds.width * RIGHT_ZONE };
    },
    onTouchMove(event: TouchEvent<HTMLElement>) {
      if (zoomed(event.currentTarget) || event.touches.length !== 1 || !start.current) { clear(); return; }
      const touch = event.touches[0];
      if (touch.identifier !== start.current.id || Math.abs(touch.clientY - start.current.y) > 30) clear();
    },
    onTouchEnd(event: TouchEvent<HTMLElement>) {
      const swipe = start.current; clear();
      if (!enabled || zoomed(event.currentTarget) || !swipe || event.touches.length || Date.now() - swipe.at > 700 || event.currentTarget.ownerDocument.getSelection()?.toString()) return;
      const touch = Array.from(event.changedTouches).find(item => item.identifier === swipe.id);
      if (!touch) return;
      const dx = touch.clientX - swipe.x;
      const dy = Math.abs(touch.clientY - swipe.y);
      if (dx >= 64 && dy <= 30 && dx > dy * 2) {
        suppressClick.current = { target: swipe.target, until: Date.now() + 700 };
        open();
      } else if (openActions && swipe.fromRight && dx <= -64 && dy <= 30 && -dx > dy * 2) {
        suppressClick.current = { target: swipe.target, until: Date.now() + 700 };
        openActions(swipe.target);
      }
    },
    onClickCapture(event: MouseEvent<HTMLElement>) {
      const pending = suppressClick.current; suppressClick.current = null;
      // A completed swipe must not also activate the disclosure beneath the finger.
      if (pending && event.detail > 0 && Date.now() <= pending.until && pending.target.contains(event.target as Node)) {
        event.preventDefault(); event.stopPropagation();
      }
    },
    onTouchCancel: clear,
  };
}

/** A leftward swipe on the open sidebar closes it, mirroring the rightward swipe that opened it. */
export function useSwipeClose(enabled: boolean, close: () => void) {
  const start = useRef<{ id: number; x: number; y: number; at: number } | null>(null);
  return {
    onTouchStart(event: TouchEvent<HTMLElement>) {
      start.current = null;
      const target = event.target as HTMLElement;
      if (!enabled || zoomed(event.currentTarget) || event.touches.length !== 1 || target.closest?.('input, textarea, select, [role="slider"], [contenteditable]:not([contenteditable="false"])')) return;
      const touch = event.touches[0]; start.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY, at: Date.now() };
    },
    onTouchEnd(event: TouchEvent<HTMLElement>) {
      const swipe = start.current; start.current = null;
      const touch = swipe && Array.from(event.changedTouches).find(item => item.identifier === swipe.id);
      if (!enabled || !swipe || !touch || event.touches.length || Date.now() - swipe.at > 700) return;
      const dx = touch.clientX - swipe.x, dy = Math.abs(touch.clientY - swipe.y);
      if (dx <= -64 && dy <= 30 && -dx > dy * 2) close();
    },
    onTouchCancel() { start.current = null; },
  };
}
