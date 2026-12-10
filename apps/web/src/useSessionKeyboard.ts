import { useEffect, useRef } from 'react';

export type ComposerFocus = 'model' | 'thinking' | 'attach' | 'input';
export interface ThreadKeyboard {
  /** Select the previous or next thread tab; returns false when there is none. */
  tab?: (direction: -1 | 1) => boolean;
  /** Start a thread from the lane that has the focus. */
  newThread?: (view: string | undefined, anchor: HTMLElement | undefined) => void;
  toggleLane?: () => void;
  toggleBoard?: () => void;
  /** Opens the Work overview. */
  openWork?: () => void;
  layout?: () => void;
  /** Opens a field to ask the Dispatcher at once. */
  dispatcher?: () => void;
}
export const threadShortcuts: Array<{ keys: string; description: string }> = [
  { keys: 'Cmd/Ctrl+Shift+O or Alt+W', description: 'Open or focus the Work overview' },
  { keys: 'Cmd/Ctrl+/ or Alt+D', description: 'Ask the Dispatcher, without going through search' },
  { keys: 'Alt+Shift+Up / Alt+Shift+Down', description: 'Previous / next thread tab' },
  { keys: 'F6 / Shift+F6', description: 'Move focus to the next / previous lane, including the sidebar' },
  { keys: 'Alt+T', description: 'New thread from the focused lane' },
  { keys: 'Alt+B', description: 'Open or close the thread lane' },
  { keys: 'Alt+L', description: 'Open the Layout menu to rearrange panes' },
  { keys: 'Cmd/Ctrl+Enter in a question', description: 'Send the answers' },
  { keys: 'F2 on a thread tab', description: 'Rename the thread' },
];

const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), summary, [contenteditable=true], [tabindex]:not([tabindex="-1"])';
function shown(element: Element) {
  if (element.closest('[hidden], [inert]')) return false;
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  return style?.visibility !== 'hidden' && style?.display !== 'none';
}
/** Cycle through the sidebar and the visible panes in reading order. */
export function laneRegions(root: Document): HTMLElement[] {
  const workspace = root.querySelector('.workspace-tiling');
  if (workspace) {
    const sidebar = root.querySelector<HTMLElement>('.workspace-shell:not(.sidebar-closed) > #session-sidebar');
    const panes = [...workspace.querySelectorAll<HTMLElement>(':scope > .workspace-view:not([hidden],[data-mini-player])')];
    panes.sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top) || parseFloat(a.style.left) - parseFloat(b.style.left));
    return [sidebar, ...panes].filter((region): region is HTMLElement => !!region && shown(region));
  }
  const previews = root.querySelector<HTMLElement>('.preview-windows');
  return [root.querySelector<HTMLElement>('#session-sidebar'), ...root.querySelectorAll<HTMLElement>('.preview-workspace > .lane'),
    previews?.querySelector(':scope > .file-preview:is(.docked,.expanded):not(.tab-hidden,.minimized)') ? previews : null,
  ].filter((region): region is HTMLElement => !!region && shown(region));
}
/** Where F6 (1) or Shift+F6 (-1) lands: the first tabbable element of the neighboring region, or the region itself when it has none. */
export function laneFocusTarget(root: Document, direction: -1 | 1): HTMLElement | undefined {
  const regions = laneRegions(root); if (!regions.length) return undefined;
  const current = regions.findIndex(region => region.contains(root.activeElement));
  const region = regions[current < 0 ? direction > 0 ? 0 : regions.length - 1 : (current + direction + regions.length) % regions.length];
  return [...region.querySelectorAll<HTMLElement>(TABBABLE)].find(element => element.tabIndex >= 0 && shown(element)) ?? region;
}

export function useSessionKeyboard(enabled: boolean, search: (mode: 'history' | 'jump' | 'dispatcher') => void, move: (direction: -1 | 1) => boolean, focusComposer: (target: ComposerFocus) => void, threads?: ThreadKeyboard) {
  const threadActions = useRef(threads); threadActions.current = threads;
  useEffect(() => {
    if (!enabled) return;
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      const target = event.target && 'closest' in event.target ? event.target as Element : undefined;
      const dialog = target?.closest('[role="dialog"], dialog[open]');
      if (dialog && !(event.key === 'F6' && dialog.matches('.file-preview:not(.media-mini)') && dialog.closest('.workspace-view[data-kind=file]'))) return;
      const chord = (event.metaKey || event.ctrlKey) && !event.altKey;
      const alt = event.altKey && !event.metaKey && !event.ctrlKey;
      const key = event.key.toLowerCase();
      const inPicker = !!target?.closest('select, [role=combobox], [role=listbox], .machine-filter-panel, .mobile-filter-menu');
      // Cmd/Ctrl+Enter inside a pending question sends its answers, as the composer's does for a message.
      const question = chord && event.key === 'Enter' && !event.shiftKey ? target?.closest('.questionnaire') : undefined;
      const submit = question?.querySelector<HTMLButtonElement>('button[type=submit]:not(:disabled), .question-actions > button:not(:disabled)');
      if (submit) {
        event.preventDefault(); submit.click();
      } else if (chord && key === 'k') {
        event.preventDefault(); search(event.shiftKey ? 'history' : 'jump');
      } else if (chord && !event.shiftKey && key === 'm') {
        event.preventDefault(); focusComposer('model');
      } else if (chord && event.shiftKey && key === 'm') {
        event.preventDefault(); focusComposer('thinking');
      } else if (chord && event.shiftKey && event.key === 'Enter') {
        event.preventDefault(); focusComposer('input');
      } else if (chord && event.key === '/') {
        event.preventDefault(); search('dispatcher');
      } else if (chord && event.shiftKey && key === 'u') {
        event.preventDefault(); focusComposer('attach');
      } else if (chord && event.shiftKey && key === 'o' && threadActions.current?.toggleBoard) {
        event.preventDefault(); threadActions.current.toggleBoard();
      } else if (alt && !inPicker && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
        const direction = event.key === 'ArrowUp' ? -1 : 1;
        if (event.shiftKey ? threadActions.current?.tab?.(direction) : move(direction)) event.preventDefault();
      } else if (event.key === 'F6' && !event.altKey && !event.metaKey && !event.ctrlKey) {
        const next = laneFocusTarget(document, event.shiftKey ? -1 : 1); if (!next) return;
        event.preventDefault();
        if (!next.matches(TABBABLE) && !next.hasAttribute('tabindex')) next.tabIndex = -1;
        next.focus();
      // Option on a Mac turns the letter into another character, so these two match the physical key.
      } else if (alt && !event.shiftKey && (event.code === 'KeyT' || key === 't') && threadActions.current?.newThread) {
        event.preventDefault(); threadActions.current.newThread(target?.closest<HTMLElement>('.workspace-view')?.dataset.view ?? (target?.closest('.thread-lane') ? 'thread' : undefined), target instanceof HTMLElement ? target : undefined);
      } else if (alt && !event.shiftKey && event.code === 'KeyW' && threadActions.current?.openWork) {
        event.preventDefault(); threadActions.current.openWork();
      } else if (alt && !event.shiftKey && event.code === 'KeyD' && threadActions.current?.dispatcher) {
        event.preventDefault(); threadActions.current.dispatcher();
      } else if (alt && !event.shiftKey && event.code === 'KeyL' && threadActions.current?.layout) {
        event.preventDefault(); threadActions.current.layout();
      } else if (alt && !event.shiftKey && event.code === 'KeyB' && threadActions.current?.toggleLane) {
        event.preventDefault(); threadActions.current.toggleLane();
      }
    }
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [enabled, search, move, focusComposer]);
}
