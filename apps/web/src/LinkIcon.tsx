import React from 'react';
import { ActionIcon, type ActionIconName } from './ActionIcon.tsx';

/** Icons a link can use, with the names shown in the editor. */
export const LINK_ICONS: readonly { value: ActionIconName; label: string }[] = [
  { value: 'commands', label: 'Terminal' }, { value: 'previews', label: 'App window' }, { value: 'machine', label: 'Server' },
  { value: 'remote', label: 'Network' }, { value: 'usage', label: 'Gauge' }, { value: 'notifications', label: 'Bell' },
  { value: 'search', label: 'Search' }, { value: 'branch', label: 'Git branch' }, { value: 'workflow', label: 'Workflow' },
  { value: 'harness', label: 'Robot' }, { value: 'providers', label: 'Key' }, { value: 'scheduled', label: 'Clock' },
  { value: 'files', label: 'Open folder' }, { value: 'projects', label: 'Folder tree' }, { value: 'file-text', label: 'Document' },
  { value: 'open-work', label: 'Clipboard' }, { value: 'grid', label: 'Grid' }, { value: 'label', label: 'Tag' },
  { value: 'favorite', label: 'Star' }, { value: 'settings', label: 'Gear' }, { value: 'info', label: 'Info' },
];
const known = new Set<string>(LINK_ICONS.map(icon => icon.value));

/** The link's chosen glyph, or a colored tile with its first letter. */
export function LinkIcon({ link }: { link: { name: string; icon: string } }) {
  if (known.has(link.icon)) return <span className="link-icon" aria-hidden="true"><ActionIcon name={link.icon as ActionIconName} /></span>;
  let hue = 0; for (const char of link.name) hue = (hue * 31 + char.charCodeAt(0)) % 360;
  return <span className="link-icon link-card-tile" aria-hidden="true" style={{ '--link-hue': hue } as React.CSSProperties}>{([...link.name.trim()][0] ?? '?').toUpperCase()}</span>;
}
