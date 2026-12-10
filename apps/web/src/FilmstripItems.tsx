import React from 'react';
import { ContentThumbnail } from './ContentThumbnail.tsx';
import { FileTypeIcon } from './FileTiles.tsx';
import type { PreviewNavigation } from './PreviewGroup.tsx';
import { fileTime, fileTimeTitle } from './file-time.ts';

type Items = NonNullable<PreviewNavigation['items']>;
/** The full name and modification time of the file under the pointer or focus, or else the open one. */
export function FilmstripCaption({ item }: { item?: Items[number] }) {
  if (!item) return null;
  return <p className="filmstrip-caption" aria-live="polite"><span>{item.label}</span>{item.modified !== undefined && <time dateTime={new Date(item.modified).toISOString()} title={fileTimeTitle(item.modified)}>{fileTime(item.modified)}</time>}</p>;
}
// Long names keep their ending (counter, date suffix, extension) visible; the middle gives way.
function MiddleLabel({ label }: { label: string }) {
  const dot = label.lastIndexOf('.'); const keep = Math.max(8, dot > 0 ? label.length - dot + 4 : 8);
  if (label.length <= keep + 4) return <small><span className="strip-label-start">{label}</span></small>;
  return <small><span className="strip-label-start">{label.slice(0, -keep)}</span><span className="strip-label-end">{label.slice(-keep)}</span></small>;
}
export function FilmstripItems({ items, index, rail, peek }: { items: Items; index: number; rail: React.RefObject<HTMLDivElement | null>; peek?: (index: number | undefined) => void }) {
  const [range, setRange] = React.useState({ start: Math.max(0,index-16), end: index+16 });
  const windowed = items.length > 96;
  React.useEffect(() => {
    const node = rail.current; if (!node || !windowed) return;
    const update = () => {
      const first = node.firstElementChild?.getBoundingClientRect(); if (!first?.width) return;
      const step = first.width + (parseFloat(window.getComputedStyle(node).columnGap) || 0);
      const left = Math.floor((node.getBoundingClientRect().left - first.left) / step);
      const start = Math.max(0,left-8), end = left + Math.ceil(node.clientWidth / step) + 8;
      setRange(old => old.start===start && old.end===end ? old : {start,end});
    };
    update(); node.addEventListener('scroll',update,{passive:true});
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update); observer?.observe(node);
    return () => { node.removeEventListener('scroll',update); observer?.disconnect(); };
  }, [rail, windowed]);
  const row = (i:number) => {
    const item=items[i];
    return <button type="button" role="listitem" key={`${item.index}/${item.label}`} aria-posinset={item.index} aria-setsize={items.length} aria-current={item.active ? 'true' : undefined} onClick={item.select} aria-label={item.label} onPointerEnter={() => peek?.(i)} onPointerLeave={() => peek?.(undefined)} onFocus={() => peek?.(i)} onBlur={() => peek?.(undefined)}>{item.thumbnail ? <ContentThumbnail mirror loading="lazy" decoding="async" src={item.thumbnail} alt="" /> : <FileTypeIcon name={item.label} />}<MiddleLabel label={item.label} /></button>;
  };
  if (!windowed) return items.map((_item,i) => row(i));
  // Keep the endpoints and selection measurable for centering. Spacers occupy the
  // exact width of the skipped buttons and gaps so any file remains scrollable.
  const indexes = new Set([0,index-1,items.length-1]);
  for (let i=Math.max(0,range.start); i<=Math.min(items.length-1,range.end); i++) indexes.add(i);
  const nodes: React.ReactNode[]=[]; let previous=-1;
  for (const i of [...indexes].sort((a,b)=>a-b)) {
    const missing=i-previous-1;
    if (missing) nodes.push(<span key={`gap-${previous}`} aria-hidden="true" style={{ flex: `0 0 calc(${missing} * (var(--strip-item) + var(--strip-gap)) - var(--strip-gap))` }} />);
    nodes.push(row(i)); previous=i;
  }
  return nodes;
}
