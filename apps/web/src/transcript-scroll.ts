// Keeps a transcript pane bottom-attached while it is at the bottom, and otherwise holds the
// first visible row in place, through any change to the size of the pane or of its content.
export interface TranscriptScrollOptions {
  /** Attachment flag, shared with callers that detach or re-attach explicitly. */
  state?: { current: boolean };
  /** Selector for the rows a reading position anchors to. */
  rows?: string;
  onChange?: (nearBottom: boolean) => void;
}
export interface TranscriptScroll { sync(): void; follow(): void; dispose(): void }

const NEAR = 64;

export function attachTranscriptScroll(pane: HTMLElement, { state = { current: true }, rows = '[data-row-id]', onChange }: TranscriptScrollOptions = {}): TranscriptScroll {
  let height = 0; let viewport = 0; let top = 0;
  let anchors: { node: HTMLElement; offset: number }[] = [];
  const gap = () => pane.scrollHeight - pane.scrollTop - pane.clientHeight;
  // The first node whose bottom is below the edge; nodes are in document order.
  const crossing = (nodes: ArrayLike<Element>, edge: number) => {
    let low = 0; let high = nodes.length;
    while (low < high) { const middle = (low + high) >> 1; if (nodes[middle].getBoundingClientRect().bottom > edge) high = middle; else low = middle + 1; }
    return nodes[low] as HTMLElement | undefined;
  };
  // Anchors the row at the top edge and, inside it, the innermost element there: a tall row can grow above the
  // edge (an image loading, a row rendering at its real height) without its own top moving.
  const mark = () => {
    const edge = pane.getBoundingClientRect().top; anchors = [];
    for (let node = crossing(pane.querySelectorAll<HTMLElement>(rows), edge); node; node = crossing(node.children, edge)) {
      const top = node.getBoundingClientRect().top; anchors.push({ node, offset: top - edge });
      if (top >= edge) break;
    }
  };
  const remember = () => {
    height = pane.scrollHeight; viewport = pane.clientHeight; top = pane.scrollTop;
    if (state.current) anchors = []; else mark();
  };
  const stick = () => { if (gap() >= 1) pane.scrollTop = pane.scrollHeight; };
  const restore = () => {
    const anchor = anchors.findLast(item => item.node.isConnected); if (!anchor) return;
    const shift = anchor.node.getBoundingClientRect().top - pane.getBoundingClientRect().top - anchor.offset;
    if (Math.abs(shift) >= 1) pane.scrollTop += shift;
  };
  const sync = () => {
    // A collapsed pane has no position to keep.
    if (!pane.clientHeight) return;
    const resized = height !== pane.scrollHeight || viewport !== pane.clientHeight;
    const moved = Math.abs(pane.scrollTop - top) >= 1;
    // Only a scroll position that moved says anything about the reader's intent: a resize alone
    // changes the distance to the bottom without anyone scrolling.
    if (gap() < 2) state.current = true;
    else if (moved && pane.scrollTop < top) state.current = false;
    else if (moved && gap() < NEAR) state.current = true;
    if (resized) { if (state.current) stick(); else if (!moved) restore(); }
    remember();
    onChange?.(gap() < NEAR);
  };
  const follow = () => { state.current = true; stick(); remember(); onChange?.(gap() < NEAR); };
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : undefined;
  observer?.observe(pane);
  for (const child of pane.children) observer?.observe(child);
  pane.addEventListener('scroll', sync, { passive: true });
  if (pane.clientHeight) { if (state.current) stick(); remember(); }
  return { sync, follow, dispose() { observer?.disconnect(); pane.removeEventListener('scroll', sync); } };
}
