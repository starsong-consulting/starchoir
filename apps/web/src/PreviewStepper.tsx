import React from 'react';
import { IconButton } from './CommandControls.tsx';

export function PreviewStepper({ label, item, index, total, previous, next, jump }: { label: string; item: 'file' | 'page'; index: number; total: number; previous?: () => void; next?: () => void; jump?: (page: number) => void }) {
  const [value, setValue] = React.useState(String(index)); React.useEffect(() => { setValue(String(index)); }, [index]);
  function submit() { const page = Number(value); if (Number.isInteger(page) && page >= 1 && page <= total) jump?.(page); else setValue(String(index)); }
  return <div className="preview-controls file-preview-navigation" role="group" aria-label={label}>
    <IconButton icon="chevron-left" size="sm" label={`Previous ${item}`} disabled={!previous} onClick={previous} />
    {jump ? <form className="preview-page-jump" aria-label="Go to PDF page" onSubmit={event => { event.preventDefault(); submit(); }}><input className="command-field" aria-label="PDF page" type="number" min="1" max={total} value={value} onChange={event => setValue(event.target.value)} onBlur={submit} /><span>/ {total}</span></form>
      : <span className="preview-count" aria-live="polite" aria-label={`${item === 'page' ? 'Page' : 'File'} ${index} of ${total}`}>{index}/{total}</span>}
    <IconButton icon="chevron-right" size="sm" label={`Next ${item}`} disabled={!next} onClick={next} />
  </div>;
}
