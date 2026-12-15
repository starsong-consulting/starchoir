import React from 'react';
import { ActionIcon, type ActionIconName } from './ActionIcon.tsx';
import { CommandDialog, Tabs, tabPanelProps } from './CommandControls.tsx';
import { FooterDialogContext } from './FooterSection.tsx';
import { OpenSessionLink } from './SessionNavigation.tsx';

export interface SettingsSection { id: string; label: string; icon: ActionIconName; warning?: boolean; content: () => React.ReactNode }

/** Sidebar footer Settings button and its dialog: a section list beside one section at a time. */
export function SettingsButton({ sections, warning }: { sections: SettingsSection[]; warning?: boolean }) {
  const [open, setOpen] = React.useState(false); const trigger = React.useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} type="button" className="command-button" data-variant="ghost" data-size="md" title="Settings" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <ActionIcon name="settings" /><span className="command-label">Settings</span>{warning && <span className="sidebar-controls-warning" title="Storage warning"><span className="sr-only">Storage warning</span></span>}
    </button>
    {open && <SettingsDialog sections={sections} returnFocus={trigger} close={() => setOpen(false)} />}
  </>;
}

function SettingsDialog({ sections, returnFocus, close }: { sections: SettingsSection[]; returnFocus: React.RefObject<HTMLElement | null>; close: () => void }) {
  const [active, setActive] = React.useState(sections[0]?.id ?? ''); const id = React.useId();
  const current = sections.find(section => section.id === active) ?? sections[0];
  const openSession = React.useContext(OpenSessionLink);
  const [narrow, setNarrow] = React.useState(() => window.innerWidth <= 700);
  React.useEffect(() => {
    const resize = () => setNarrow(window.innerWidth <= 700);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  return <CommandDialog title="Settings" size="lg" className="settings-dialog" returnFocus={returnFocus} onClose={close}>
    {narrow ? <label className="settings-jump">Section<select className="command-field" value={current?.id} onChange={event => setActive(event.target.value)}>
      {sections.map(section => <option key={section.id} value={section.id}>{section.label}{section.warning ? ' (needs attention)' : ''}</option>)}
    </select></label> : <Tabs label="Settings sections" orientation="vertical" manual id={id} value={current?.id ?? ''} onChange={setActive}
      tabs={sections.map(section => ({ value: section.id, label: section.label, icon: section.icon, badge: section.warning && <span className="sidebar-controls-warning" title="Needs attention"><span className="sr-only">Needs attention</span></span> }))} />}
    {current && <div key={current.id} className="settings-panel" {...(narrow ? { role: 'region', 'aria-label': current.label } : tabPanelProps(id, current.id))}>
      <OpenSessionLink.Provider value={(href, from) => {
        if (!openSession?.(href, from)) return false;
        close(); return true;
      }}><FooterDialogContext.Provider value={true}>{current.content()}</FooterDialogContext.Provider></OpenSessionLink.Provider>
    </div>}
  </CommandDialog>;
}
