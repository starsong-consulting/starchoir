import React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

export interface VirtualItem { key: string; render: () => React.ReactNode }

/**
 * Renders only the sidebar items near the viewport. The scroll container is the enclosing
 * session list; content above this block (the list heading) is passed as scrollMargin.
 */
export function VirtualSessionList({ items, selectedKey }: { items: VirtualItem[]; selectedKey?: string }) {
  const block = React.useRef<HTMLDivElement>(null);
  const [margin, setMargin] = React.useState(0);
  const scroller = React.useCallback(() => block.current?.closest<HTMLElement>('.session-list') ?? null, []);
  React.useLayoutEffect(() => {
    const node = block.current, parent = scroller(); if (!node || !parent) return;
    const measure = () => setMargin(node.getBoundingClientRect().top - parent.getBoundingClientRect().top + parent.scrollTop);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure); for (const child of [...parent.children[0]?.children ?? []]) if (child !== node) observer.observe(child);
    return () => observer.disconnect();
  }, [scroller]);
  const virtualizer = useVirtualizer({ count: items.length, getScrollElement: scroller, estimateSize: () => 40, overscan: 12, scrollMargin: margin, getItemKey: index => items[index].key });
  // Keep the selected row reachable: scroll it into range when the selection changes.
  React.useEffect(() => {
    const index = selectedKey ? items.findIndex(item => item.key === selectedKey) : -1;
    if (index >= 0) virtualizer.scrollToIndex(index, { align: 'auto' });
  }, [selectedKey]);
  return <div ref={block} style={{ position: 'relative', height: virtualizer.getTotalSize() }}>
    {virtualizer.getVirtualItems().map(row => <div key={row.key} data-index={row.index} ref={virtualizer.measureElement}
      style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${row.start - virtualizer.options.scrollMargin}px)` }}>{items[row.index].render()}</div>)}
  </div>;
}
