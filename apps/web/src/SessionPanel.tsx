import React, { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ActionIcon } from './ActionIcon.tsx';
import { CommandButton, IconButton, Tabs, tabPanelProps } from './CommandControls.tsx';
import { ReloadStatusTarget } from './DeferredReload.tsx';

type Tab = 'info' | 'manage' | 'activity' | 'scratchpad';
const TABS = [{ value: 'info', label: 'Info' }, { value: 'manage', label: 'Manage' }, { value: 'activity', label: 'Activity' }] as const;

/**
 * Right-hand session details drawer: Info / Manage / Activity tabs. Actions live in the pane header menu; Manage holds the
 * controls with their own state (scheduled reloads, history, uploads, workflow, migration) next to organization settings.
 * The drawer stays mounted while hidden so portals into it (the History button) and in-flight forms keep their state.
 */
export function SessionPanel({ info, maintenance, manage, activity, migration, notes, records, scratchpad }: {
  info: ReactNode; maintenance?: ReactNode; manage?: ReactNode; activity?: ReactNode;
  migration?: ReactNode; notes?: ReactNode; records?: ReactNode; scratchpad?: ReactNode;
}) {
  const [open, setOpen] = useState(false); const [tab, setTab] = useState<Tab>('info'); const [moving, setMoving] = useState(false);
  const retainedScratchpad = useRef(scratchpad); if (scratchpad) retainedScratchpad.current = scratchpad;
  const visibleTab = !scratchpad && tab === 'scratchpad' ? 'info' : tab;
  // Tab contents mount on first open and then stay: building them for every closed drawer on every update was slow.
  const [visited, setVisited] = useState(false); if (open && !visited) setVisited(true);
  const id = useId(); const root = useRef<HTMLDivElement>(null); const panel = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null); const move = useRef<HTMLButtonElement>(null); const form = useRef<HTMLElement>(null);
  const [statusTarget, setStatusTarget] = useState<HTMLDivElement | null>(null);
  const [paneBody, setPaneBody] = useState<HTMLElement | null>(null);
  React.useLayoutEffect(() => { setPaneBody(root.current?.closest('.workspace-view')?.querySelector<HTMLElement>('.workspace-pane-body') ?? null); }, []);
  function close(focus = true) { setOpen(false); if (focus) trigger.current?.focus({ preventScroll: true }); }
  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => { if (event.target instanceof window.Node && !root.current?.contains(event.target) && !panel.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('click', outside, true);
    return () => document.removeEventListener('click', outside, true);
  }, [open]);
  useEffect(() => { if (open) panel.current?.focus({ preventScroll: true }); }, [open]);
  useEffect(() => { if (moving && open) form.current?.focus({ preventScroll: true }); }, [moving]);
  function show(value: boolean) { setMoving(value); if (panel.current) panel.current.scrollTop = 0; if (!value) move.current?.focus({ preventScroll: true }); }
  const drawer = <aside ref={panel} id={id} className="nav-details-panel" aria-label="Session details panel" tabIndex={-1} hidden={!open}>
      <header className="sheet-header"><h2 className="nav-details-title">Session details</h2><IconButton icon="close" size="sm" label="Close session details" title="Close (Esc)" onClick={() => close()} /></header>
      <div className="sheet-body" hidden={moving}>
        <Tabs label="Session detail sections" id={id} value={visibleTab} onChange={setTab} tabs={scratchpad ? [...TABS, { value: 'scratchpad' as const, label: 'Scratchpad' }] : TABS} />
        <div className="sheet-panel" {...tabPanelProps(id, 'info')} hidden={visibleTab !== 'info'}>{notes}{open && records}{visited && info}</div>
        <div className="sheet-panel" {...tabPanelProps(id, 'manage')} hidden={tab !== 'manage'}>
          {(maintenance || migration) && <section className="sheet-section" aria-labelledby={`${id}-maintenance`}><h3 id={`${id}-maintenance`}>Maintenance</h3>
            <ReloadStatusTarget.Provider value={statusTarget}><div className="sheet-buttons">{maintenance}
              {migration && <button ref={move} type="button" className="sheet-action" aria-label="Migrate session" aria-expanded={moving} aria-controls={`${id}-migration`} title="Move session to another machine" onClick={() => show(!moving)}><ActionIcon name="machine" /><span>Migrate</span></button>}
            </div></ReloadStatusTarget.Provider>
            <div className="sheet-action-status" ref={setStatusTarget} />
          </section>}
          {visited && manage}
        </div>
        {retainedScratchpad.current && <div className="sheet-panel" {...tabPanelProps(id, 'scratchpad')} hidden={!scratchpad || tab !== 'scratchpad'}>{visited && retainedScratchpad.current}</div>}
        <div className="sheet-panel" {...tabPanelProps(id, 'activity')} hidden={tab !== 'activity'}>{!visited ? null : activity || <p className="sheet-empty">No dashboard actions or activity for this session yet.</p>}</div>
      </div>
      <section ref={form} id={`${id}-migration`} className="sheet-panel sheet-migration" aria-label="Migration" tabIndex={-1} hidden={!moving}><CommandButton variant="ghost" size="sm" onClick={() => show(false)}><ActionIcon name="back" />Back</CommandButton>{migration}</section>
    </aside>;
  return <div className="nav-session-details" ref={root} onKeyDown={event => { if (open && event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); close(); } }}>
    <button ref={trigger} type="button" className="command-icon-button nav-details-toggle" data-variant="ghost" data-size="md" aria-label="Session details" title="Session info and quick actions"
      aria-expanded={open} aria-controls={id} onClick={() => open ? close() : setOpen(true)}><ActionIcon name="info" /></button>
    {paneBody ? createPortal(drawer, paneBody) : drawer}
  </div>;
}
