import React from 'react';

const GAP = 2;
const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** The slot is the default home. Its following transcript, but never the composer, is available for dragging. */
export function observeMiniArea(origin: HTMLElement, anchor: HTMLElement) {
  const log = anchor.parentElement?.querySelector<HTMLElement>(':scope > .session-scroll');
  const measure = () => {
    const area = anchor.getBoundingClientRect(), parent = origin.getBoundingClientRect();
    origin.style.setProperty('--mini-left', `${area.left - parent.left + GAP}px`);
    origin.style.setProperty('--mini-top', `${area.top - parent.top + GAP}px`);
    origin.style.setProperty('--mini-width', `${Math.max(0, area.width - 2 * GAP)}px`);
    origin.style.setProperty('--mini-height', `${Math.max(0, Math.max(area.bottom, log?.getBoundingClientRect().bottom ?? 0) - area.top - 2 * GAP)}px`);
  };
  measure();
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined;
  for (const node of [anchor, origin, log, anchor.previousElementSibling]) if (node) observer?.observe(node);
  window.addEventListener('resize', measure);
  return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
}

export function useMediaMiniBounds(workspace: React.RefObject<HTMLDivElement | null>, pane: React.RefObject<HTMLDivElement | null>, lane: 'main' | 'thread' | undefined) {
  React.useLayoutEffect(() => {
    const anchor = workspace.current?.querySelector<HTMLElement>(`:scope > ${lane === 'thread' ? '.thread-lane' : '.workspace:not(.thread-lane)'} > .media-mini-slot`);
    if (lane && pane.current && anchor) return observeMiniArea(pane.current, anchor);
  }, [workspace, pane, lane]);
}

/** Position is proportional to the free travel, so a pane resize preserves placement and keeps the controls reachable. */
export function useMiniMove(): React.HTMLAttributes<HTMLButtonElement> {
  const grab = React.useRef<{ id: number; x: number; y: number; fractionX: number; fractionY: number } | null>(null);
  function position(button: HTMLElement) {
    const player = button.closest<HTMLDialogElement>('.media-mini')!, origin = player.closest<HTMLElement>('.workspace-tiling,.preview-windows')!;
    const box = player.getBoundingClientRect();
    const travelX = parseFloat(origin.style.getPropertyValue('--mini-width')) - box.width;
    const travelY = parseFloat(origin.style.getPropertyValue('--mini-height')) - box.height;
    const x = Number(player.style.getPropertyValue('--mini-x') || 1), y = Number(player.style.getPropertyValue('--mini-y') || 0);
    const move = (fromX: number, fromY: number, dx: number, dy: number) => {
      player.style.setProperty('--mini-x', String(clamp(fromX + (travelX > 0 ? dx / travelX : 0))));
      player.style.setProperty('--mini-y', String(clamp(fromY + (travelY > 0 ? dy / travelY : 0))));
    };
    return { player, x, y, move };
  }
  function finish(event: React.PointerEvent<HTMLButtonElement>) {
    if (event.pointerId !== grab.current?.id) return;
    grab.current = null; delete event.currentTarget.closest<HTMLElement>('.media-mini')!.dataset.miniDragging;
  }
  return {
    onPointerDown(event) {
      if (event.button !== 0) return;
      const { player, x, y } = position(event.currentTarget);
      grab.current = { id: event.pointerId, x: event.clientX, y: event.clientY, fractionX: x, fractionY: y };
      player.dataset.miniDragging = ''; event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove(event) {
      const start = grab.current; if (!start || start.id !== event.pointerId) return;
      position(event.currentTarget).move(start.fractionX, start.fractionY, event.clientX - start.x, event.clientY - start.y);
    },
    onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish,
    onKeyDown(event) {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation(); const { x, y, move } = position(event.currentTarget);
      move(x, y, event.key === 'ArrowLeft' ? -24 : event.key === 'ArrowRight' ? 24 : 0, event.key === 'ArrowUp' ? -24 : event.key === 'ArrowDown' ? 24 : 0);
    },
  };
}
