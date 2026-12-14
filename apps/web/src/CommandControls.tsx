/*
 * UI primitives. Styles live in command-controls.css and use only tokens.css values.
 * Every primitive class starts with `command-`.
 *
 * Chrome rules (top bar, conversation bar, sidebar header and footer, composer toolbar):
 * - A bar is a row with className="command-bar": flex, centered, gap --s-1, every control --h-md tall.
 *   Bars are --bar-h tall (one control plus --s-1 above and below). Groups inside a bar are nested
 *   command-bar elements; push a group to the end with margin-inline-start:auto, never with spacer boxes.
 * - Icon-only actions are IconButton ghost md. Labeled actions are CommandButton ghost md (icon, then label).
 *   Outline, secondary and primary buttons belong in dialogs and forms, not bars.
 * - A bar that runs out of room hides labels before controls: wrap button text in <span className="command-label">
 *   and collapse it with a container query on the bar (the footer does this); the accessible name stays.
 * - Icons are 16px in md controls and 14px in sm/xs controls, whether or not a label follows.
 * - Numbers beside an icon or label use Count (IconButton count= or <Count> in a button). tone="accent" only
 *   for counts that ask for attention; unknown numbers are omitted, not shown as "?".
 * - Toggles set aria-pressed and get the shared pressed style (--selected, --accent-ink). A trigger whose
 *   menu, popover, panel or dialog is open (aria-expanded=true) keeps the hover background.
 * - Choices in bars are Select variant="ghost" (optional leading icon=) or a CommandMenu; 2-4 exclusive views are Segmented.
 * - Color means state: accent for selected/active, tone colors (danger, warn, attention, success) for problems
 *   and things waiting on the user. Resting controls are --muted (icons) or --text-2 (labels).
 *
 * CommandButton  variant="secondary|primary|ghost|danger" size="sm|md" (default md = --h-md)
 * IconButton     icon={ActionIconName} label="…" (required: aria-label and title) variant="ghost|outline"
 *                size="xs|sm|md|lg" pressed={bool} count={n}; extra button props pass through
 * Count          tone="neutral|accent"; tabular number after an icon or label
 * CommandInput / CommandTextarea / CommandCheck   text fields and checkbox (.command-field, .command-check)
 * Field          <Field label="Name" hint="…">{control}</Field> stacks a label over one control
 * CommandSelect  native <select>; kept for call sites not yet migrated to Select
 * Select         custom listbox, drop-in for <select>: same value, <option>/<optgroup> children,
 *                and onChange(event) with event.target.value. Or pass options=[{value,label,hint,disabled}].
 *                variant="outline|ghost" icon? (leading glyph). Keyboard: arrows, Home/End, Enter/Space,
 *                Escape, typeahead. Renders role=combobox + listbox; the trigger carries value= and each option data-value=.
 * Segmented      label="…" value options=[{value,label,icon?}] onChange(value) size="sm|md"; 2-4 choices; a value matching no option selects none
 * CommandMenu    (CommandMenu.tsx) trigger + role=menu on the .command-popover surface. placement="toolbar" is a
 *                ghost CommandButton trigger, "icon" a ghost IconButton (size=), "footer" a labeled ghost button.
 *                Entries take icon, tone="danger", title and describedBy; align="start|end" anchors the list
 * Popover        label trigger={(props, open) => <button {...props}/>} align="start|end"; free content,
 *                closes on Escape, outside pointer and focus leaving
 * CommandDialog  title onClose size="sm|md|lg" footer? headerActions? returnFocus? className?; full-height sheet on
 *                mobile; one header, close button ("Close dialog") and backdrop for every modal. Escape closes it
 *                unless a control inside handled the key first (preventDefault). className only adjusts layout.
 * Tabs           label value onChange tabs=[{value,label,icon?,badge?,name?,title?,controls?}] id orientation="horizontal|vertical";
 *                role=tablist with roving focus (arrows, Home/End). Panels use tabPanelProps(id, value). value may match no
 *                tab (none selected); manual keeps arrow keys from activating; a tab's controls names another panel, null none.
 * DialogActions / DialogCopy   right-aligned footer button row / body paragraph
 * Chip           tone="neutral|accent|danger|warn|success|attention|info|label" color (label tone: label hex)
 * Callout        tone="info|warn|danger|success" title? action?; role=status, or alert for danger
 * Toast          mount <ToastHost/> once; call toast(message, {tone, action, timeout}) anywhere
 * StatusDot      status="idle|busy|waiting|queued|compacting|error|offline|…" label?; uses .status-dot colors
 * EmptyState     icon? title actions?; children are the body text
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { ActionIcon, type ActionIconName } from './ActionIcon.tsx';

type ButtonProps = Omit<React.ComponentProps<'button'>, 'className'>;

export function CommandButton({ variant = 'secondary', size = 'md', type = 'button', ...props }: ButtonProps & {
  variant?: 'secondary' | 'primary' | 'ghost' | 'danger'; size?: 'sm' | 'md';
}) {
  return <button {...props} type={type} className="command-button" data-variant={variant} data-size={size} />;
}

export function IconButton({ icon, label, variant = 'ghost', size = 'md', pressed, count, type = 'button', title, children, ...props }: ButtonProps & {
  icon: ActionIconName; label: string; variant?: 'ghost' | 'outline'; size?: 'xs' | 'sm' | 'md' | 'lg'; pressed?: boolean; count?: React.ReactNode;
}) {
  return <button {...props} type={type} className="command-icon-button" data-variant={variant} data-size={size} data-count={count !== undefined || undefined} aria-label={label} title={title ?? label} aria-pressed={pressed}>
    <ActionIcon name={icon} />{count !== undefined && <Count>{count}</Count>}{children}
  </button>;
}

/** A number beside an icon or label. tone="accent" marks a count that wants attention (filled badge). */
export function Count({ tone = 'neutral', children }: React.PropsWithChildren<{ tone?: 'neutral' | 'accent' }>) {
  return <span className="command-count" data-tone={tone}>{children}</span>;
}

export function CommandInput(props: Omit<React.ComponentProps<'input'>, 'className'>) {
  return <input {...props} className="command-field" />;
}
export function CommandSelect(props: Omit<React.ComponentProps<'select'>, 'className'>) {
  return <select {...props} className="command-field" />;
}
export function CommandTextarea(props: Omit<React.ComponentProps<'textarea'>, 'className'>) {
  return <textarea {...props} className="command-field" />;
}
export function CommandCheck(props: Omit<React.ComponentProps<'input'>, 'className' | 'type'>) {
  return <input {...props} type="checkbox" className="command-check" />;
}
export function Field({ label, hint, children }: React.PropsWithChildren<{ label: React.ReactNode; hint?: React.ReactNode }>) {
  return <label className="command-form-field"><span className="command-form-label">{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
export function DialogActions({ children }: React.PropsWithChildren) {
  return <div className="dialog-actions">{children}</div>;
}
export function DialogCopy({ children }: React.PropsWithChildren) {
  return <p className="dialog-copy">{children}</p>;
}

/** Keeps a fixed-position surface next to its anchor; fixed positioning escapes scrolling dialog bodies. */
export function useAnchored(open: boolean, anchor: React.RefObject<HTMLElement | null>, surface: React.RefObject<HTMLElement | null>, align: 'start' | 'end' = 'start', side: 'auto' | 'above' | 'suggestions' = 'auto') {
  React.useLayoutEffect(() => {
    if (!open) return;
    // Escape the trigger's stacking context without changing focus, dismissal or pane ownership.
    const panel = surface.current;
    if (panel?.showPopover) {
      panel.popover = 'manual';
      panel.showPopover();
    }
    function place() {
      const a = anchor.current, s = surface.current; if (!a || !s) return;
      const rect = a.getBoundingClientRect(), height = s.offsetHeight, width = s.offsetWidth, gap = 4;
      if (side === 'suggestions') {
        const view = window.visualViewport;
        const top = view?.offsetTop ?? 0, left = view?.offsetLeft ?? 0;
        const available = view?.width ?? window.innerWidth;
        const above = rect.top - top - 2 * gap, below = top + (view?.height ?? window.innerHeight) - rect.bottom - 2 * gap;
        const width = Math.min(rect.width, available - 2 * gap);
        s.style.width = `${width}px`;
        s.style.left = `${Math.max(left + gap, Math.min(rect.left, left + available - width - gap))}px`;
        const up = above >= below;
        s.style.maxHeight = `${Math.max(0, Math.min(360, up ? above : below))}px`;
        s.style.top = `${up ? rect.top - gap - s.offsetHeight : rect.bottom + gap}px`;
        return;
      }
      const below = window.innerHeight - rect.bottom - gap, above = rect.top - gap;
      const up = height > below && above > below;
      if (s.getAttribute('role') === 'menu') {
        // If neither side fits, shift the menu past the trigger before making it scroll.
        const top = side === 'above' || up ? above - height : rect.bottom + gap;
        s.style.top = `${Math.max(gap, Math.min(top, window.innerHeight - height - gap))}px`;
        s.style.bottom = '';
      } else if (side === 'above') {
        s.style.top = 'auto'; s.style.bottom = `${window.innerHeight - rect.top + gap}px`;
        s.style.maxHeight = `${Math.max(0, Math.min(above, 360))}px`;
      } else {
        s.style.top = `${up ? Math.max(gap, rect.top - gap - height) : rect.bottom + gap}px`; s.style.bottom = '';
        s.style.maxHeight = `${Math.max(120, Math.min(up ? above : below, 360))}px`;
      }
      const left = align === 'end' ? rect.right - width : rect.left;
      s.style.left = `${Math.max(gap, Math.min(left, window.innerWidth - width - gap))}px`;
      s.style.minWidth = `${rect.width}px`;
    }
    place();
    const view = side === 'suggestions' ? window.visualViewport : null;
    const observer = side === 'suggestions' && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : undefined;
    if (panel) observer?.observe(panel);
    if (anchor.current) observer?.observe(anchor.current);
    view?.addEventListener('resize', place); view?.addEventListener('scroll', place);
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    return () => {
      observer?.disconnect();
      view?.removeEventListener('resize', place); view?.removeEventListener('scroll', place);
      window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true);
      if (panel?.isConnected) panel.hidePopover?.();
    };
  }, [open, anchor, surface, align, side]);
}

function useDismiss(open: boolean, root: React.RefObject<HTMLElement | null>, close: () => void) {
  const latest = React.useRef(close); latest.current = close;
  React.useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) latest.current(); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open, root]);
}

/** `short` replaces the label in a compact trigger, such as a phone composer; an empty string leaves only the icon. */
export interface SelectOption { value: string; label: React.ReactNode; short?: string; text?: string; hint?: React.ReactNode; disabled?: boolean; group?: string }
export type SelectChangeEvent = { target: { value: string; name?: string }; currentTarget: { value: string; name?: string } };

function textOf(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return textOf(node.props.children);
  return '';
}
function optionsFrom(children: React.ReactNode, group?: string): SelectOption[] {
  return React.Children.toArray(children).flatMap(child => {
    if (!React.isValidElement<{ value?: string | number; children?: React.ReactNode; disabled?: boolean; label?: string }>(child)) return [];
    if (child.type === 'optgroup') return optionsFrom(child.props.children, child.props.label);
    if (child.type === React.Fragment) return optionsFrom(child.props.children, group);
    if (child.type !== 'option') return [];
    const label = child.props.children; const text = textOf(label);
    return [{ value: String(child.props.value ?? text), label, text, disabled: child.props.disabled, group }];
  });
}

export function Select({ value, onChange, options, children, disabled, id, name, size = 'md', variant = 'outline', icon, placeholder, title, align, ...aria }: {
  value: string; onChange?: (event: SelectChangeEvent) => void; options?: SelectOption[]; children?: React.ReactNode;
  disabled?: boolean; id?: string; name?: string; size?: 'sm' | 'md'; variant?: 'outline' | 'ghost'; icon?: ActionIconName; placeholder?: string; title?: string; align?: 'start' | 'end';
  'aria-label'?: string; 'aria-labelledby'?: string; 'aria-describedby'?: string; 'aria-description'?: string;
}) {
  const items = React.useMemo(() => options ?? optionsFrom(children), [options, children]);
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(-1);
  const root = React.useRef<HTMLDivElement>(null), trigger = React.useRef<HTMLButtonElement>(null), list = React.useRef<HTMLDivElement>(null);
  const typed = React.useRef({ text: '', at: 0 });
  const listId = React.useId();
  const selected = items.findIndex(item => item.value === value);
  useAnchored(open, trigger, list, align);
  useDismiss(open, root, () => setOpen(false));
  React.useEffect(() => { if (open && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' }); }, [open, active, listId]);

  const enabled = (index: number) => index >= 0 && index < items.length && !items[index].disabled;
  function step(from: number, delta: number) {
    for (let index = from + delta, n = 0; n < items.length; index += delta, n++) {
      const wrapped = (index + items.length) % items.length; if (enabled(wrapped)) return wrapped;
    }
    return from;
  }
  function show(at = selected >= 0 ? selected : step(-1, 1)) { if (!disabled) { setActive(at); setOpen(true); } }
  function choose(index: number) {
    setOpen(false); trigger.current?.focus();
    if (!enabled(index) || items[index].value === value) return;
    const target = { value: items[index].value, name }; onChange?.({ target, currentTarget: target });
  }
  function search(key: string) {
    const now = Date.now(); const text = (now - typed.current.at > 700 ? '' : typed.current.text) + key.toLowerCase();
    typed.current = { text, at: now };
    const start = (open ? active : selected) + (text.length === 1 ? 1 : 0);
    for (let n = 0; n < items.length; n++) {
      const index = ((start + n) % items.length + items.length) % items.length;
      if (enabled(index) && (items[index].text ?? textOf(items[index].label)).toLowerCase().startsWith(text)) return index;
    }
    return -1;
  }
  function keyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    const key = event.key;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(key)) { event.preventDefault(); show(); }
      else if (key === 'Home' || key === 'End') { event.preventDefault(); show(key === 'Home' ? step(-1, 1) : step(items.length, -1)); }
      else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) { const index = search(key); if (index >= 0) { event.preventDefault(); show(index); } }
      return;
    }
    if (key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); return; }
    if (key === 'Tab') { setOpen(false); return; }
    event.preventDefault();
    if (key === 'ArrowDown') setActive(step(active, 1));
    else if (key === 'ArrowUp') setActive(step(active, -1));
    else if (key === 'Home') setActive(step(-1, 1));
    else if (key === 'End') setActive(step(items.length, -1));
    else if (key === 'Enter' || key === ' ') choose(active);
    else if (key.length === 1) { const index = search(key); if (index >= 0) setActive(index); }
  }
  const current = items[selected];
  return <div className="command-select" data-size={size} data-variant={variant} ref={root} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <button type="button" ref={trigger} id={id} role="combobox" className="command-select-trigger" disabled={disabled} title={title} value={value}
      aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
      aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined} {...aria}
      onClick={() => open ? setOpen(false) : show()} onKeyDown={keyDown}>
      {icon && <ActionIcon name={icon} />}<span className="command-select-value" data-short={current?.short !== undefined || undefined}>{current ? <><span className="command-select-full">{current.label}</span>{current.short !== undefined && <span className="command-select-short">{current.short}</span>}</> : <span className="command-select-placeholder">{placeholder ?? 'Choose…'}</span>}</span>
      <ActionIcon name="chevron-down" />
    </button>
    {name && <input type="hidden" name={name} value={value} />}
    {open && <div ref={list} id={listId} role="listbox" className="command-popover command-listbox" aria-label={aria['aria-label']} aria-labelledby={aria['aria-labelledby']}>
      {items.map((item, index) => <React.Fragment key={`${item.group ?? ''}/${item.value}`}>
        {item.group && item.group !== items[index - 1]?.group && <div className="command-listbox-group" role="presentation">{item.group}</div>}
        <div role="option" id={`${listId}-${index}`} data-value={item.value} aria-selected={index === selected} aria-disabled={item.disabled || undefined} data-active={index === active || undefined}
          onPointerDown={event => event.preventDefault()} onPointerMove={() => { if (enabled(index)) setActive(index); }} onClick={() => choose(index)}>
          <span className="command-option-check">{index === selected && <ActionIcon name="check" />}</span>
          <span className="command-option-label">{item.label}</span>{item.hint && <small>{item.hint}</small>}
        </div>
      </React.Fragment>)}
    </div>}
  </div>;
}

export function Segmented<T extends string>({ label, value, options, onChange, size = 'md', disabled }: {
  label: string; value: T; options: readonly { value: T; label: React.ReactNode; icon?: ActionIconName; title?: string }[];
  onChange: (value: T) => void; size?: 'sm' | 'md'; disabled?: boolean;
}) {
  const buttons = React.useRef<(HTMLButtonElement | null)[]>([]);
  function keyDown(event: React.KeyboardEvent, index: number) {
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!delta) return;
    event.preventDefault(); const next = (index + delta + options.length) % options.length;
    buttons.current[next]?.focus(); onChange(options[next].value);
  }
  return <div className="command-segmented" role="radiogroup" aria-label={label} data-size={size}>
    {options.map((option, index) => <button key={option.value} ref={element => { buttons.current[index] = element; }} type="button" role="radio"
      aria-checked={option.value === value} tabIndex={option.value === value || (index === 0 && !options.some(o => o.value === value)) ? 0 : -1} disabled={disabled} title={option.title}
      onClick={() => onChange(option.value)} onKeyDown={event => keyDown(event, index)}>
      {option.icon && <ActionIcon name={option.icon} />}{option.label}
    </button>)}
  </div>;
}

export function Popover({ label, trigger, align = 'start', children }: {
  label: string; align?: 'start' | 'end';
  trigger: (props: { ref: React.Ref<HTMLButtonElement>; 'aria-expanded': boolean; 'aria-haspopup': 'dialog'; 'aria-controls'?: string; onClick: () => void }, open: boolean) => React.ReactNode;
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
}) {
  const [open, setOpen] = React.useState(false);
  const root = React.useRef<HTMLDivElement>(null), anchor = React.useRef<HTMLButtonElement>(null), surface = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const close = React.useCallback(() => { setOpen(false); anchor.current?.focus(); }, []);
  useAnchored(open, anchor, surface, align);
  useDismiss(open, root, () => setOpen(false));
  return <div className="command-popover-root" ref={root} onBlur={event => { if (open && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => { if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}>
    {trigger({ ref: anchor, 'aria-expanded': open, 'aria-haspopup': 'dialog', 'aria-controls': open ? id : undefined, onClick: () => setOpen(value => !value) }, open)}
    {open && <div ref={surface} id={id} role="dialog" aria-label={label} className="command-popover command-popover-panel">
      {typeof children === 'function' ? children(close) : children}
    </div>}
  </div>;
}

export function CommandDialog({ title, onClose, returnFocus, size = 'md', footer, headerActions, className, children }: React.PropsWithChildren<{
  title: React.ReactNode; onClose: () => void; returnFocus?: React.RefObject<HTMLElement | null>;
  size?: 'sm' | 'md' | 'lg'; footer?: React.ReactNode; headerActions?: React.ReactNode; className?: string;
}>) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  React.useEffect(() => {
    const el = dialog.current!;
    const opener = returnFocus?.current ?? document.activeElement as HTMLElement | null;
    if (el.showModal) el.showModal(); else el.setAttribute('open', '');
    (el.querySelector<HTMLElement>('[data-initial-focus]') ?? el.querySelector('button'))?.focus();
    return () => { if (el.open) el.close?.(); opener?.focus({ preventScroll: true }); };
  }, [returnFocus]);
  return createPortal(<dialog ref={dialog} className={className ? `command-dialog ${className}` : 'command-dialog'} data-size={size} aria-labelledby={titleId}
    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onClose(); } }} onCancel={e => { e.preventDefault(); onClose(); }}
    onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <header className="dialog-header"><h2 id={titleId}>{title}</h2>
      {headerActions}
      <IconButton icon="close" label="Close dialog" title="Close (Esc)" size="sm" onClick={onClose} />
    </header>
    <div className="dialog-body">{children}</div>
    {footer && <footer className="dialog-footer">{footer}</footer>}
  </dialog>, document.body);
}

export interface TabItem<T extends string> {
  value: T; label: React.ReactNode; icon?: ActionIconName; badge?: React.ReactNode; name?: string; title?: string; controls?: string | null;
  /** Set (even to null) to wrap the tab in a `.command-tab` box with this content, such as a close button, beside the tab button. */
  after?: React.ReactNode;
  /** Style for the `.command-tab` box, such as a label color. */
  style?: React.CSSProperties;
  /** Marks where a dragged tab would land. */
  drop?: 'before' | 'after';
  /** The tab's session waits for the user: the tab pulses. */
  attention?: boolean;
}
/** Element id fragment for any string (tab ids join two): letters, digits and hyphens pass through; everything else (quotes, slashes) is hex-escaped. */
export const idPart = (value: string) => value.replace(/[^A-Za-z0-9-]/g, char => `_${char.charCodeAt(0).toString(16)}_`);
export const tabId = (id: string, value: string) => `${idPart(id)}-${idPart(value)}-tab`;
export const tabPanelId = (id: string, value: string) => `${idPart(id)}-${idPart(value)}-panel`;
export const tabPanelProps = (id: string, value: string) => ({ role: 'tabpanel', id: tabPanelId(id, value), 'aria-labelledby': tabId(id, value), tabIndex: -1 } as const);
export function Tabs<T extends string>({ label, value, onChange, tabs, id, orientation = 'horizontal', manual = false, onDragTab }: {
  label: string; value: T | undefined; onChange: (value: T) => void; tabs: readonly TabItem<T>[]; id: string; orientation?: 'horizontal' | 'vertical'; manual?: boolean;
  onDragTab?: (value: T, transfer: DataTransfer) => void;
}) {
  const focusable = tabs.some(tab => tab.value === value) ? value : tabs[0]?.value;
  const buttons = React.useRef<(HTMLButtonElement | null)[]>([]);
  function keyDown(event: React.KeyboardEvent, index: number) {
    const [next, previous] = orientation === 'vertical' ? ['ArrowDown', 'ArrowUp'] : ['ArrowRight', 'ArrowLeft'];
    const target = event.key === next ? (index + 1) % tabs.length : event.key === previous ? (index - 1 + tabs.length) % tabs.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
    if (target < 0) return;
    event.preventDefault(); event.stopPropagation(); buttons.current[target]?.focus(); if (!manual) onChange(tabs[target].value);
  }
  return <div className="command-tabs" role="tablist" aria-label={label} aria-orientation={orientation} data-orientation={orientation}>
    {tabs.map((tab, index) => {
      const button = <button key={tab.value} ref={element => { buttons.current[index] = element; }} type="button" role="tab"
        id={tabId(id, tab.value)} aria-label={tab.name} title={tab.title} aria-controls={tab.controls === null ? undefined : tab.controls ?? tabPanelId(id, tab.value)} aria-selected={tab.value === value} tabIndex={tab.value === focusable ? 0 : -1}
        draggable={onDragTab ? true : undefined} onDragStart={onDragTab && (event => onDragTab(tab.value, event.dataTransfer))}
        onClick={() => onChange(tab.value)} onKeyDown={event => keyDown(event, index)}>
        {tab.icon && <ActionIcon name={tab.icon} />}<span className="command-tab-label">{tab.label}</span>{tab.badge}
      </button>;
      return tab.after === undefined ? button : <span key={tab.value} className="command-tab" role="presentation" data-selected={tab.value === value || undefined} data-labelled={tab.style ? true : undefined} data-drop={tab.drop} data-attention={tab.attention || undefined} style={tab.style}>{button}{tab.after}</span>;
    })}
  </div>;
}

const toneIcons = { info: 'info', warn: 'warning', danger: 'error', success: 'success' } as const;
export function Callout({ tone = 'info', title, action, children }: React.PropsWithChildren<{
  tone?: 'info' | 'warn' | 'danger' | 'success'; title?: React.ReactNode; action?: React.ReactNode;
}>) {
  return <div className="command-callout" data-tone={tone} role={tone === 'danger' ? 'alert' : 'status'}>
    <ActionIcon name={toneIcons[tone]} />
    <div className="command-callout-body">{title && <strong>{title}</strong>}{children && <div>{children}</div>}</div>
    {action && <div className="command-callout-action">{action}</div>}
  </div>;
}

export function Chip({ tone = 'neutral', color, title, children }: React.PropsWithChildren<{
  tone?: 'neutral' | 'accent' | 'danger' | 'warn' | 'success' | 'attention' | 'info' | 'label'; color?: string; title?: string;
}>) {
  return <span className="command-chip" data-tone={tone} title={title} style={color ? { '--label-color': color } as React.CSSProperties : undefined}>{children}</span>;
}

export function StatusDot({ status, label, title = label }: { status: string; label?: string; title?: string }) {
  return <span className={`status-dot ${status}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} title={title} />;
}

export function EmptyState({ icon, title, actions, children }: React.PropsWithChildren<{ icon?: ActionIconName; title: React.ReactNode; actions?: React.ReactNode }>) {
  return <div className="command-empty">
    {icon && <ActionIcon name={icon} />}
    <strong>{title}</strong>{children && <p>{children}</p>}
    {actions && <div className="command-empty-actions">{actions}</div>}
  </div>;
}

type ToastItem = { id: number; message: React.ReactNode; tone: 'neutral' | 'danger' | 'success'; action?: { label: string; run: () => void } };
let toasts: ToastItem[] = []; let nextToast = 1;
const toastEvents = new EventTarget();
function setToasts(next: ToastItem[]) { toasts = next; toastEvents.dispatchEvent(new Event('change')); }
export function dismissToast(id: number) { setToasts(toasts.filter(item => item.id !== id)); }
/** Shows a transient message in the shared toast stack; returns its id. */
export function toast(message: React.ReactNode, { tone = 'neutral', action, timeout = 5000 }: { tone?: ToastItem['tone']; action?: ToastItem['action']; timeout?: number } = {}) {
  const id = nextToast++; setToasts([...toasts.slice(-3), { id, message, tone, action }]);
  if (timeout > 0) setTimeout(() => dismissToast(id), timeout);
  return id;
}
function subscribeToasts(fn: () => void) { toastEvents.addEventListener('change', fn); return () => toastEvents.removeEventListener('change', fn); }
export function NotificationCard({ title, children, tone = 'info', activate, actions, dismiss, urgent }: React.PropsWithChildren<{ title: React.ReactNode; tone?: string; activate?: () => void; actions?: React.ReactNode; dismiss?: () => void; urgent?: boolean }>) {
  const content = <><strong>{title}</strong>{children}</>;
  return <div className="in-page-alert" data-tone={tone} role={urgent ? 'alert' : 'status'}>
    <StatusDot status={tone} />
    {activate ? <button type="button" className="in-page-alert-body" onClick={activate}>{content}</button> : <div className="in-page-alert-body">{content}</div>}
    {actions}{dismiss && <IconButton icon="close" label="Dismiss" size="sm" onClick={dismiss} />}
  </div>;
}
export function useToastItems() { return React.useSyncExternalStore(subscribeToasts, () => toasts, () => toasts); }
export function ToastCard({ item }: { item: ToastItem }) {
  return <NotificationCard title={item.message} tone={item.tone === 'danger' ? 'provider-error' : item.tone === 'success' ? 'idle' : 'info'} dismiss={() => dismissToast(item.id)} actions={item.action && <CommandButton size="sm" onClick={() => { dismissToast(item.id); item.action!.run(); }}>{item.action.label}</CommandButton>} />;
}
export function ToastHost() {
  const items = useToastItems();
  return <div className="command-toasts" aria-live="polite">{items.map(item => <ToastCard key={item.id} item={item} />)}</div>;
}
