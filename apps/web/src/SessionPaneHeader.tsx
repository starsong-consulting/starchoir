import React from 'react';
import { nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { CommandButton, StatusDot } from './CommandControls.tsx';
import { CommandMenu, type MenuGroup } from './CommandMenu.tsx';
import { CopyIdentifier } from './CopyIdentifier.tsx';
import { HarnessMark } from './HarnessMark.tsx';
import { PaneHeading } from './PaneHeading.tsx';
import { useSessionLabelPicker, type SessionLabelProps } from './SessionLabels.tsx';
import { threadStateName, type ThreadActivity } from './ThreadStrip.tsx';
import { WorkspaceCompact, WorkspacePaneMenu, WorkspaceTabbedHeader } from './WorkspaceTiles.tsx';
import type { ThreadSession } from './threads.ts';

/** Menu entries with these ids also show as labelled buttons when the header has room. */
const QUICK: Record<string, string> = { 'new-thread': 'Thread', clear: 'Clear', compact: 'Compact' };
export const ORGANIZE_GROUP = 'Organize';

/**
 * The title bar of every session and thread pane. Identity reads like a sidebar row: status, harness, name, badges, label chip.
 * All session actions live in one menu; `quick` also shows the everyday ones as buttons, and `details` is the drawer toggle.
 */
export function SessionPaneHeader({ session, title, kind, activity, badges, rename, label, groups, quick = false, files, details, className }: {
  session: ThreadSession; title: string; kind: 'session' | 'thread'; activity: ThreadActivity; badges?: React.ReactNode;
  rename?: () => void;
  label?: SessionLabelProps; groups: MenuGroup[]; quick?: boolean; files?: React.ReactNode; details?: React.ReactNode; className?: string;
}) {
  const picker = useSessionLabelPicker(label ?? { session: session.id, labels: [], disabled: true, mutate: async () => {} });
  const labelEntry = label && { label: label.current ? 'Change label' : 'Set label', icon: 'label' as const, furtherInput: true, disabled: label.disabled, run: (trigger: HTMLButtonElement) => picker.open(trigger) };
  // A phone header keeps only the menu and Close: the drawers' own buttons hide, and the menu opens them.
  const compact = React.useContext(WorkspaceCompact); const filesButton = React.useRef<HTMLSpanElement>(null); const detailsButton = React.useRef<HTMLSpanElement>(null);
  const press = (holder: React.RefObject<HTMLSpanElement | null>) => () => holder.current?.querySelector('button')?.click();
  const panels: MenuGroup[] = compact ? [{ label: 'Panels', entries: [...(details ? [{ label: 'Session details', icon: 'info' as const, run: press(detailsButton) }] : []), ...(files ? [{ label: 'Shared files', icon: 'files' as const, run: press(filesButton) }] : kind === 'thread' ? [{ label: 'Shared files', icon: 'files' as const, run: (trigger: HTMLButtonElement) => trigger.closest('.workspace-pane-chrome')?.querySelector<HTMLButtonElement>('[aria-label="Shared media, files and links"]')?.click() }] : [])] }] : [];
  const menu = labelEntry ? groups.some(group => group.label === ORGANIZE_GROUP)
    ? groups.map(group => group.label === ORGANIZE_GROUP ? { ...group, entries: [labelEntry, ...group.entries] } : group)
    : [...groups, { label: ORGANIZE_GROUP, entries: [labelEntry] }] : groups;
  const openGroups = React.useContext(WorkspacePaneMenu);
  const actionsMenu = [...panels, ...menu, ...(compact ? openGroups : [])];
  const shortcuts = quick ? groups.flatMap(group => group.entries).filter(entry => entry.id && QUICK[entry.id] && 'run' in entry) : [];
  const tabbed = React.useContext(WorkspaceTabbedHeader);
  const noun = kind === 'thread' ? 'Thread' : 'Session';
  return <>
    <PaneHeading className={className} name={title} aria-label={`${noun}: ${title}`}
      status={<StatusDot status={activity.kind} label={activity.label ?? threadStateName(activity.kind)} />}
      icon={<HarnessMark harness={nativeIdentity(session.localId)?.harness} />}
      titleControl={<button type="button" className="nav-session-name" data-compact={tabbed || undefined} aria-label="Rename session" aria-haspopup="dialog" title={`Rename session: ${title}`} disabled={!rename} onClick={rename}>{!tabbed && <span>{title}</span>}<ActionIcon name="rename" /></button>}
      meta={<>{badges}{label && picker.chip}</>}
      actions={<>
        {shortcuts.length > 0 && <div className="pane-heading-quick command-bar" role="group" aria-label={`${noun} quick actions`}>{shortcuts.map(entry => 'run' in entry && <CommandButton key={entry.id} variant="ghost" aria-label={entry.label} title={entry.title ?? entry.label} disabled={entry.disabled} onClick={event => entry.run(event.currentTarget)}>{entry.icon && <ActionIcon name={entry.icon} />}{QUICK[entry.id!]}</CommandButton>)}</div>}
        {files && <span className="pane-heading-extra" ref={filesButton}>{files}</span>}
        <CopyIdentifier label="Copy local session ID" value={session.localId} icon="copy" />
        <CommandMenu sheet placement="icon" align="end" label={`${noun} actions: ${title}`} title={`${noun} actions`} triggerContent={<ActionIcon name="more" />} groups={actionsMenu} />
        {details && <span className="pane-heading-extra" ref={detailsButton}>{details}</span>}
      </>} />
    {picker.dialog}
  </>;
}
