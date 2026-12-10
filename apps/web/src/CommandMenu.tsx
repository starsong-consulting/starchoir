import React from 'react';
import { createPortal } from 'react-dom';
import { CommandDialog, useAnchored } from './CommandControls.tsx';
import { ActionIcon, type ActionIconName } from './ActionIcon.tsx';
import { OPEN_PANE_ACTIONS } from './useSessionSwipe.ts';

/**
 * `checked` turns an entry into a menuitemcheckbox with a check slot. `tone: 'danger'` colors it,
 * `icon` adds a leading glyph, `describedBy` points at text explaining why it is disabled.
 */
type Entry = {
  id?: string; label: string; disabled?: boolean; furtherInput?: boolean; checked?: boolean;
  icon?: ActionIconName; tone?: 'danger'; title?: string; describedBy?: string;
} & (
  | { panel: React.ReactNode | ((close: () => void) => React.ReactNode); onOpenChange?: (open: boolean) => void }
  | { run: (trigger: HTMLButtonElement) => void }
);
/** `iconRow` shows the entries as icon-only buttons side by side; each needs an `icon`, and its label stays the accessible name and tooltip. */
export interface MenuGroup { label: string; entries: Entry[]; iconRow?: boolean }


/**
 * Trigger plus role=menu on the shared floating surface (.command-popover), anchored like Select and Popover.
 * placement picks the trigger: toolbar and footer are ghost CommandButtons, icon a ghost IconButton of `size`.
 * Toolbar and icon triggers carry `label` as aria-label; footer triggers show it.
 * `portal` lets the menu escape transformed ancestors such as virtual list rows.
 */
export function CommandMenu({ label, triggerContent, placement, title, description, disabled, groups, align = 'start', side, size = 'md', portal, sheet }: {
  /** The pane's actions menu: on a phone it opens as a sheet from the right, and a swipe from the right opens it. */
  sheet?: boolean; label: string; triggerContent: React.ReactNode; placement: 'toolbar' | 'footer' | 'icon'; portal?: boolean;
  title?: string; description?: string; disabled?: boolean; groups: MenuGroup[]; align?: 'start' | 'end'; side?: 'above'; size?: 'sm' | 'md';
}) {
  const [menu, setMenu] = React.useState<'first' | 'last' | null>(null);
  const [page, setPage] = React.useState<string>();
  const root = React.useRef<HTMLDivElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const menuId = React.useId();
  const active = page && groups.flatMap(group => group.entries).find(entry => (entry.id ?? entry.label) === page);
  const open = !!menu && !disabled;
  useAnchored(open, trigger, list, align, side);
  React.useEffect(() => {
    if (!sheet) return;
    const request = (event: Event) => { const target = (event as CustomEvent<Element>).detail; if (!disabled && target && root.current?.closest('.workspace-view')?.contains(target)) setMenu('first'); };
    window.addEventListener(OPEN_PANE_ACTIONS, request);
    return () => window.removeEventListener(OPEN_PANE_ACTIONS, request);
  }, [sheet, disabled]);

  function dismissMenu() {
    setMenu(null);
    trigger.current?.focus();
  }
  function dismissDialog() {
    if (active && 'panel' in active) active.onOpenChange?.(false);
    setPage(undefined);
  }
  React.useLayoutEffect(() => {
    if (!menu) return;
    if (disabled || !root.current) { setMenu(null); return; }
    const items = list.current?.querySelectorAll<HTMLButtonElement>('[role^=menuitem]:not(:disabled)');
    if (items) items[menu === 'last' ? items.length - 1 : 0]?.focus();
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node) && !list.current?.contains(e.target as Node)) setMenu(null); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [menu, disabled]);
  if (!groups.some(group => group.entries.length)) return null;
  const menuButton = (entry: Entry, iconOnly = false) => <button type="button" role={entry.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={entry.checked} tabIndex={-1} key={entry.id ?? entry.label} disabled={entry.disabled}
          title={iconOnly ? entry.label : entry.title} aria-label={iconOnly ? entry.label : undefined} aria-describedby={entry.describedBy} data-tone={entry.tone}
          aria-haspopup={'panel' in entry ? 'dialog' : undefined} onClick={() => {
            dismissMenu();
            if ('panel' in entry) { entry.onOpenChange?.(true); setPage(entry.id ?? entry.label); } else entry.run(trigger.current!);
          }}>{entry.checked !== undefined && <span className="command-option-check">{entry.checked && <ActionIcon name="check" />}</span>}{entry.icon && <ActionIcon name={entry.icon} />}{!iconOnly && <span>{entry.label}{entry.furtherInput && <span aria-hidden="true">…</span>}</span>}</button>;
  const labelled = placement !== 'footer';
  const mountMenu = (node: React.ReactElement) => portal ? createPortal(node, trigger.current?.closest('dialog[open]') ?? document.body) : node;
  return <div className={`command-menu ${placement}`} ref={root} onBlur={e => {
    if (!e.currentTarget.contains(e.relatedTarget) && !list.current?.contains(e.relatedTarget)) setMenu(null);
  }}>
    <button type="button" ref={trigger} disabled={disabled} title={title ?? (placement === 'icon' ? label : undefined)} aria-description={description} aria-label={labelled ? label : undefined}
      className={placement === 'icon' ? 'command-icon-button' : 'command-button'} data-size={size} data-variant="ghost"
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setMenu(menu ? null : 'first')}
      onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); setMenu(e.key === 'ArrowUp' ? 'last' : 'first'); } else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setMenu(null); } }}>
      {triggerContent}
    </button>
    {open && mountMenu(<div ref={list} className="command-popover command-menu-list" data-sheet={sheet || undefined} role="menu" id={menuId} aria-label={label} onKeyDown={e => {
      if (e.key === 'Tab') { dismissMenu(); return; }
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); dismissMenu(); return; }
      const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role^=menuitem]:not(:disabled)'));
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }
    }}>
      {groups.filter(group => group.entries.length).map(group => <div role="group" aria-label={group.label} key={group.label}>
        <div className="command-menu-group" aria-hidden="true">{group.label}</div>
        {group.iconRow ? <div className="command-menu-icons">{group.entries.map(entry => menuButton(entry, true))}</div> : group.entries.map(entry => menuButton(entry))}
      </div>)}
    </div>)}
    {active && 'panel' in active && <CommandDialog title={active.label} onClose={dismissDialog} returnFocus={trigger}>
      {typeof active.panel === 'function' ? active.panel(dismissDialog) : active.panel}
    </CommandDialog>}
  </div>;
}
