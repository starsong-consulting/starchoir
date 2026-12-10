import React from 'react';
import { ActionIcon } from './ActionIcon.tsx';
import { CommandMenu, type MenuGroup } from './CommandMenu.tsx';
import { FooterDialogContext } from './FooterSection.tsx';

export type { MenuGroup } from './CommandMenu.tsx';
/** Sidebar footer menu: icon plus visible label, opening upward from the footer. */
export function SidebarControl({ label, icon, groups }: { label: string; icon: 'profile' | 'actions' | 'split-pane'; groups: MenuGroup[] }) {
  return <FooterDialogContext.Provider value={true}><CommandMenu placement="footer" label={label} title={label} groups={groups} triggerContent={<><ActionIcon name={icon} /><span className="command-label">{label}</span></>} /></FooterDialogContext.Provider>;
}
