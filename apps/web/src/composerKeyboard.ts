import { mediaMatches } from './pointer.ts';
export function buttonOnlyComposer() {
  if (typeof window === 'undefined') return false;
  const navigator = window.navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  return navigator.userAgentData?.mobile === true || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(navigator.userAgent))
    || mediaMatches('(pointer: coarse)');
}
