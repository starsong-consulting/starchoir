import { useEffect, useRef, type KeyboardEvent, type SyntheticEvent } from 'react';
export function useDisclosureFocus(selector?: string, selectText = false) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (event: MouseEvent) => {
      const element = ref.current;
      if (element?.open && event.target instanceof window.Node && !element.contains(event.target)) element.open = false;
    };
    document.addEventListener('click', dismiss, true);
    return () => document.removeEventListener('click', dismiss, true);
  }, []);
  return {
    ref,
    onToggle(event: SyntheticEvent<HTMLDetailsElement>) {
      const element = event.currentTarget;
      if (event.target !== element || !element.open) return;
      const name = element.getAttribute('name');
      if (name) for (const other of document.querySelectorAll<HTMLDetailsElement>('details[open]')) if (other !== element && other.getAttribute('name') === name) other.open = false;
      const field = selector ? element.querySelector<HTMLInputElement>(selector) : undefined;
      field?.focus({ preventScroll: true });
      if (selectText && typeof field?.select === 'function') field.select();
    },
    onKeyDown(event: KeyboardEvent<HTMLDetailsElement>) {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus({ preventScroll: true });
    },
  };
}
