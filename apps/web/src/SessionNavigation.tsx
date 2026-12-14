import React from 'react';

export const OpenSessionLink = React.createContext<((href: string, from?: HTMLElement) => boolean) | undefined>(undefined);
export const SessionMessageJump = React.createContext<{ session: string; row: string; done: () => void } | undefined>(undefined);

export function SessionAnchor({ href, children, ...props }: React.PropsWithChildren<{ href: string; className?: string; title?: string; draggable?: boolean; onDragStart?: React.DragEventHandler<HTMLAnchorElement> }>) {
  const open = React.useContext(OpenSessionLink);
  return <a {...props} href={href} onClick={event => {
    if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && open?.(href, event.currentTarget)) event.preventDefault();
  }}>{children}</a>;
}
