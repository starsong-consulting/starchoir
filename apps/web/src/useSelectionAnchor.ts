import { useEffect, type RefObject } from 'react';

export function useSelectionAnchor(paneRef: RefObject<HTMLElement | null>, identity: string | undefined, selection: number, positions?: Map<string, number>) {
  useEffect(() => {
    const pane = paneRef.current; if (!identity || !pane || positions?.has(identity)) return;
    const viewport = window.visualViewport;
    let active = true; let frame: number | undefined; let settle: number | undefined;
    const request = window.requestAnimationFrame?.bind(window) ?? ((callback: FrameRequestCallback) => window.setTimeout(() => callback(Date.now()), 16));
    const cancel = window.cancelAnimationFrame?.bind(window) ?? window.clearTimeout.bind(window);
    function anchor() { if (active && paneRef.current === pane && !(identity && positions?.has(identity))) pane!.scrollTop = pane!.scrollHeight; }
    function schedule() {
      if (!active) return;
      if (frame !== undefined) cancel(frame); window.clearTimeout(settle);
      // Composer sizing runs on viewport changes; anchor after layout and keyboard settling.
      frame = request(() => { frame = request(anchor); });
      settle = window.setTimeout(anchor, 160);
    }
    function stop() { active = false; if (frame !== undefined) cancel(frame); window.clearTimeout(settle); }
    const keys = (event: KeyboardEvent) => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) stop(); };
    pane.addEventListener('wheel', stop, { passive: true }); pane.addEventListener('touchmove', stop, { passive: true }); pane.addEventListener('pointerdown', stop, { passive: true }); pane.addEventListener('keydown', keys);
    viewport?.addEventListener('resize', schedule); viewport?.addEventListener('scroll', schedule); window.addEventListener('resize', schedule);
    schedule(); const deadline = window.setTimeout(stop, 3000);
    return () => { stop(); window.clearTimeout(deadline); pane.removeEventListener('wheel', stop); pane.removeEventListener('touchmove', stop); pane.removeEventListener('pointerdown', stop); pane.removeEventListener('keydown', keys); viewport?.removeEventListener('resize', schedule); viewport?.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule); };
  }, [identity, selection, paneRef, positions]);
}
