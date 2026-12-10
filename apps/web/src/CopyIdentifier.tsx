import React, { useEffect, useRef, useState } from 'react';
import { type ActionIconName } from './ActionIcon.tsx';
import { IconButton } from './CommandControls.tsx';
/** Copies `value`. With `icon` it is a ghost IconButton of `size`; otherwise the value itself is the button. */
export function CopyIdentifier({ value, label, display, className = '', tabIndex, icon, size = 'md' }: { value: string; label: string; display?: string; className?: string; tabIndex?: number; icon?: ActionIconName; size?: 'sm' | 'md' }) {
  const [notice, setNotice] = useState(''); const [busy, setBusy] = useState(false); const latest = useRef(value); latest.current = value;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { setNotice(''); return () => clearTimeout(timer.current); }, [value]);
  async function copy() {
    if (busy) return; clearTimeout(timer.current); setNotice(''); setBusy(true);
    try {
      await navigator.clipboard.writeText(value);
      if (latest.current !== value) return;
      setNotice('Copied'); clearTimeout(timer.current); timer.current = setTimeout(() => setNotice(''), 2500);
    } catch { if (latest.current === value) setNotice(icon ? 'Could not copy. Find the identifier in session details.' : 'Could not copy. Select the identifier instead.'); }
    finally { setBusy(false); }
  }
  const subject = label.startsWith('Copy ') ? label.slice(5) : label;
  const status = notice && <small className={notice === 'Copied' ? 'sr-only' : 'copy-id-error'} role={notice === 'Copied' ? 'status' : 'alert'}>{notice === 'Copied' ? `${subject} copied` : notice}</small>;
  const run = (event: React.MouseEvent) => { event.preventDefault(); event.stopPropagation(); void copy(); };
  const title = notice === 'Copied' ? `Copied ${subject}` : `Copy ${subject}: ${value}`;
  if (icon) return <><IconButton icon={icon} size={size} label={label} title={title} aria-description={value} data-copy-icon data-copied={notice === 'Copied'} tabIndex={tabIndex} disabled={busy} onClick={run} />{status}</>;
  return <><button type="button" className={`copy-id ${className}`} tabIndex={tabIndex} aria-label={label} aria-description={value} title={title} data-copied={notice === 'Copied'} disabled={busy} onClick={run}><code>{display ?? value}</code></button>{status}</>;
}

