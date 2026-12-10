import React from 'react';
import { ActionIcon } from './ActionIcon.tsx';

/** One header for Recent, Labels and Projects groups. Passing onToggle makes it a disclosure button. */
export function SidebarGroupHeader({ title, count, expanded, onToggle, lead, badge, depth = 0, children, ...props }: {
  title: React.ReactNode; count: number; expanded?: boolean; onToggle?: () => void; lead?: React.ReactNode; badge?: React.ReactNode; depth?: number;
} & Omit<React.ComponentProps<'h3'>, 'title' | 'className'>) {
  const body = <>{onToggle && <ActionIcon name="chevron-right" />}{lead}<span className="sidebar-group-title">{title}</span>{badge}<small className="sidebar-group-count">{count}</small></>;
  return <h3 {...props} className="sidebar-group-header" style={depth ? { '--group-depth': depth } as React.CSSProperties : undefined}>
    {onToggle ? <button type="button" aria-expanded={expanded} onClick={onToggle}>{body}</button> : <span className="sidebar-group-static">{body}</span>}
    {children}
  </h3>;
}
