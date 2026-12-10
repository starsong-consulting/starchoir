import React from 'react';
import { ContentThumbnail } from './ContentThumbnail.tsx';
import { FileTypeIcon } from './FileTiles.tsx';
import type { PreviewNavigation } from './PreviewGroup.tsx';
import { fileTime, fileTimeTitle } from './file-time.ts';

type Items = NonNullable<PreviewNavigation['items']>;
// Long names keep their ending (counter, date suffix, extension) visible; the middle gives way.
function MiddleLabel({ label }: { label: string }) {
  const dot = label.lastIndexOf('.'); const keep = Math.max(8, dot > 0 ? label.length - dot + 4 : 8);
  if (label.length <= keep + 4) return <span className="file-list-name"><span className="strip-label-start">{label}</span></span>;
  return <span className="file-list-name"><span className="strip-label-start">{label.slice(0, -keep)}</span><span className="strip-label-end">{label.slice(-keep)}</span></span>;
}
/** The files of a preview group as a vertical list beside the open file; the open one stays in view. */
export function FileList({ items }: { items: Items }) {
  const list = React.useRef<HTMLDivElement>(null);
  const current = items.findIndex(item => item.active);
  React.useEffect(() => { list.current?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: 'nearest' }); }, [current]);
  return <aside className="file-list" aria-label="Files"><div ref={list} className="file-list-items" role="list" aria-label="Message files">
    {items.map((item, index) => <button type="button" role="listitem" key={`${item.index}/${item.label}`} aria-posinset={item.index} aria-setsize={items.length} aria-current={item.active ? 'true' : undefined} onClick={item.select} aria-label={item.label} title={item.path ?? item.label}>
      {item.thumbnail ? <ContentThumbnail mirror loading="lazy" decoding="async" src={item.thumbnail} alt="" /> : <FileTypeIcon name={item.label} />}
      <MiddleLabel label={item.label} />
      {item.modified !== undefined && <time dateTime={new Date(item.modified).toISOString()} title={fileTimeTitle(item.modified)}>{fileTime(item.modified)}</time>}
    </button>)}
  </div></aside>;
}
