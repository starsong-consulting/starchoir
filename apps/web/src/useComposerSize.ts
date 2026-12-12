import { useEffect, useLayoutEffect, useRef } from 'react';

/** The expand button appears once the draft takes this many lines. */
const GROWN_LINES = 3;
const sizesItself = typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content');
export function resizeComposer(input: HTMLTextAreaElement, expanded = false) {
  const viewport = window.visualViewport;
  if ((viewport?.scale ?? 1) !== 1) return;
  // Where the browser sizes the field to its content, typing costs no measuring at all: setting the height
  // and reading it back forced two layouts of the whole page per keystroke, which a long transcript makes slow.
  if (sizesItself) {
    const limit = Math.max(36, Math.min(120, Math.floor((viewport?.height ?? window.innerHeight) * .2)));
    input.style.maxHeight = expanded ? 'none' : `${limit}px`; input.style.height = expanded ? '100%' : '';
    input.style.overflowY = expanded ? 'auto' : '';
    // A short single-line draft cannot reach the threshold, so only longer ones are measured.
    if (!input.value.includes('\n') && input.value.length < 40) return false;
    return fillsLines(input, window.getComputedStyle(input));
  }
  const height = viewport?.height ?? window.innerHeight;
  const style = window.getComputedStyle(input);
  const borders = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
  const paddingBottom = parseFloat(style.paddingBottom) || 0;
  const padding = (parseFloat(style.paddingTop) || 0) + paddingBottom;
  const lineHeight = style.lineHeight.endsWith('px') ? parseFloat(style.lineHeight) : 0;
  const limit = Math.max(36, Math.min(120, Math.floor(height * .2)));
  // The top padding scrolls away with the text; sizing the box to whole lines plus the bottom padding keeps a
  // draft scrolled to its end from showing a clipped line at the top.
  const cap = lineHeight ? Math.max(36, Math.ceil(paddingBottom + borders + Math.max(1, Math.floor((limit - padding - borders) / lineHeight)) * lineHeight)) : limit;
  const row = input.closest<HTMLElement>('.composer-input-row');
  const minHeight = row?.style.minHeight ?? '';
  // Reading scrollHeight forces layout. Keep the row from briefly shrinking and clamping the transcript's scrollTop.
  if (row) row.style.minHeight = `${row.getBoundingClientRect().height}px`;
  input.style.maxHeight = `${cap}px`;
  input.style.height = '0px';
  const needed = Math.ceil(input.scrollHeight + borders);
  const singleLine = Math.max(36, Math.ceil(lineHeight + padding + borders));
  input.style.maxHeight = expanded ? 'none' : `${cap}px`;
  input.style.height = expanded ? '100%' : `${Math.min(cap, Math.max(36, needed))}px`;
  input.style.overflowY = expanded || needed > cap ? 'auto' : 'hidden';
  if (row) row.style.minHeight = minHeight;
  return needed > singleLine + (GROWN_LINES - 1) * lineHeight - 1;
}
function fillsLines(input: HTMLTextAreaElement, style: CSSStyleDeclaration) {
  const lineHeight = style.lineHeight.endsWith('px') ? parseFloat(style.lineHeight) : 0;
  const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  return lineHeight > 0 && input.scrollHeight - padding >= lineHeight * GROWN_LINES - 1;
}
export function useComposerSize(value: string, identity?: string, expanded = false, onGrowth?: (grown: boolean) => void) {
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { if (input.current) { const grown = resizeComposer(input.current, expanded); if (grown !== undefined) onGrowth?.(grown); } }, [value, identity, expanded, onGrowth]);
  useEffect(() => {
    const element = input.current; if (!element) return;
    const shell = element.closest<HTMLElement>('.app-shell');
    const fit = () => shell?.style.setProperty('--app-height', `${window.visualViewport?.height ?? window.innerHeight}px`);
    // The keyboard animates closed: the first resize event can carry an intermediate height, so the height is read again once it settles.
    let settle: number | undefined;
    const resize = () => {
      fit(); window.clearTimeout(settle); settle = window.setTimeout(fit, 350);
      const grown = resizeComposer(element, expanded); if (grown !== undefined) onGrowth?.(grown);
    };
    const blur = () => { window.clearTimeout(settle); settle = window.setTimeout(fit, 350); };
    element.addEventListener('blur', blur);
    const viewport = window.visualViewport;
    resize();
    window.addEventListener('resize', resize); viewport?.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize); viewport?.removeEventListener('resize', resize); element.removeEventListener('blur', blur); window.clearTimeout(settle);
      if (input.current?.closest('.app-shell') !== shell) shell?.style.removeProperty('--app-height');
    };
  }, [identity, expanded, onGrowth]);
  return input;
}
