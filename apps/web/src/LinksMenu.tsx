import React from 'react';
import { ActionIcon } from './ActionIcon.tsx';
import { useAnchored } from './CommandControls.tsx';
import { LinkIcon } from './LinkIcon.tsx';
import { linkAddress, useLinks, type JumpLink } from './links.ts';
import { linkHref } from '../../../packages/protocol/src/links.ts';

/** Links button with a menu of the pinned links. Hidden while there are none. */
export function LinksMenu({ align = 'start' }: { align?: 'start' | 'end' }) {
  const { links, refresh } = useLinks();
  const [menu, setMenu] = React.useState<'first' | 'last' | null>(null);
  const root = React.useRef<HTMLDivElement>(null), trigger = React.useRef<HTMLButtonElement>(null), list = React.useRef<HTMLDivElement>(null);
  const menuId = React.useId();
  const open = !!menu;
  useAnchored(open, trigger, list, align);
  React.useLayoutEffect(() => {
    if (!menu) return;
    const items = root.current!.querySelectorAll<HTMLElement>('[role=menuitem]');
    items[menu === 'last' ? items.length - 1 : 0]?.focus();
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setMenu(null); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [menu]);
  if (!links.length) return null;
  function show(at: 'first' | 'last') { void refresh(); setMenu(at); }
  function dismiss() { setMenu(null); trigger.current?.focus(); }
  return <div className="command-menu footer links-menu" ref={root} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenu(null); }}>
    <button type="button" ref={trigger} className="command-button" data-variant="ghost" data-size="md" title="Links"
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => open ? setMenu(null) : show('first')}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); show(event.key === 'ArrowUp' ? 'last' : 'first'); }
        else if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setMenu(null); }
      }}>
      <ActionIcon name="open" /><span className="command-label">Links</span>
    </button>
    {open && <div ref={list} className="command-popover command-menu-list links-menu-list" role="menu" id={menuId} aria-label="Links" onKeyDown={event => {
      if (event.key === 'Tab') { dismiss(); return; }
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); dismiss(); return; }
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]'));
      const index = items.indexOf(document.activeElement as HTMLElement);
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }
    }}>
      {links.map(link => {
        const href = linkHref(link, window.location.hostname);
        return <a key={link.id} role="menuitem" tabIndex={-1} href={href} target="_blank" rel="noopener noreferrer" title={href} onClick={dismiss}>
          <LinkIcon link={link} />
          <span className="links-menu-text"><span>{link.name}</span><small>{linkAddress(href)}</small></span>
        </a>;
      })}
    </div>}
  </div>;
}

/** Links for the jump dialog, with a way to open one by id in a new tab. */
export function useJumpLinks() {
  const { links } = useLinks();
  const href = (id: string) => { const link = links.find(item => item.id === id); return link && linkHref(link, window.location.hostname); };
  const entries: JumpLink[] = links.map(link => ({ id: link.id, name: link.name, address: linkAddress(linkHref(link, window.location.hostname)) }));
  return { links: entries, open: (id: string) => { const target = href(id); if (target) window.open(target, '_blank', 'noopener,noreferrer'); } };
}
