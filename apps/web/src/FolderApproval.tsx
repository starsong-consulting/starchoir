import React from 'react';
import { CommandButton, Select } from './CommandControls.tsx';

export function FolderApproval({ target, sessionGrant, directory, busy, approve }: { target: string; sessionGrant?: boolean; directory?: boolean; busy: boolean; approve: (folder: string) => void }) {
  const paths: string[] = []; let path = target.replace(/[\\/]+$/, '');
  if (!directory) path = path.replace(/[\\/][^\\/]*$/, '');
  while (path && !/^(?:[A-Za-z]:|\/[A-Za-z]:)$/.test(path)) { paths.push(path); const parent = path.replace(/[\\/][^\\/]*$/, ''); if (parent === path) break; path = parent; }
  const [selection, setSelection] = React.useState(''); const value = paths.includes(selection) ? selection : paths[0];
  const hidden = target.split(/[\\/]/).some(part => part.startsWith('.') && part !== '.' && part !== '..');
  return value ? <div className="file-folder-approval">
    <div className="file-folder-approval-row">
      <Select size="sm" aria-label="Folder to approve" title="Folder to approve" value={value} onChange={event => setSelection(event.target.value)} options={paths.map(p => ({ value: p, label: p }))} />
      <CommandButton variant="primary" size="sm" disabled={busy} onClick={() => approve(value)}>Allow this folder</CommandButton>
    </div>
    <small>{sessionGrant ? 'This conversation' : 'All file-sharing sessions on this host'} can preview ordinary files in this folder and its subfolders. {hidden ? 'This approval includes hidden files and subfolders. Known credential paths, private coordinator state, and links stay blocked.' : 'Hidden files and links stay blocked.'}</small>
  </div> : null;
}
