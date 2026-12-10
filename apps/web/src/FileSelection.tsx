import React from 'react';
import { CommandButton, toast } from './CommandControls.tsx';
import { FileContext } from './FileAttachment.tsx';
import { downloadZip, MAX_ZIP_FILES } from './zip.ts';

export interface FileSelection { paths: ReadonlySet<string>; toggle: (path: string) => void; set: (paths: readonly string[]) => void; clear: () => void }
export const FileSelectionContext = React.createContext<FileSelection | undefined>(undefined);
export function useFileSelection(): FileSelection {
  const [paths, setPaths] = React.useState<ReadonlySet<string>>(new Set());
  // The callbacks keep their identity, so an effect that clears the selection runs only when its own inputs change.
  const toggle = React.useCallback((path: string) => setPaths(previous => { const next = new Set(previous); if (!next.delete(path)) next.add(path); return next; }), []);
  const set = React.useCallback((items: readonly string[]) => setPaths(new Set(items)), []);
  const clear = React.useCallback(() => setPaths(previous => previous.size ? new Set() : previous), []);
  return React.useMemo(() => ({ paths, toggle, set, clear }), [paths, toggle, set, clear]);
}

/** A tile's checkbox. Without a selection around it, files cannot be selected. */
export function SelectFile({ path }: { path: string }) {
  const selection = React.useContext(FileSelectionContext);
  if (!selection) return null;
  const name = path.split('/').filter(Boolean).at(-1) ?? path;
  return <input type="checkbox" className="file-select" aria-label={`Select ${name}`} checked={selection.paths.has(path)} onChange={() => selection.toggle(path)} />;
}

/** Select all, clear and the ZIP download for what is selected. `files` are the paths the surrounding view lists. */
export function SelectionBar({ files, archive }: { files: readonly string[]; archive: string }) {
  const selection = React.useContext(FileSelectionContext); const context = React.useContext(FileContext);
  const [progress, setProgress] = React.useState<number>();
  if (!selection || !context || !files.length) return null;
  const chosen = files.filter(path => selection.paths.has(path));
  async function download() {
    if (!context?.available || !chosen.length || progress !== undefined) return;
    setProgress(0);
    try { await downloadZip(context.session, chosen, archive, setProgress); toast(`Saved ${chosen.length} ${chosen.length === 1 ? 'file' : 'files'} as a ZIP.`, { tone: 'success' }); }
    catch (error) { toast((error as Error).message || 'Could not build the ZIP.', { tone: 'danger' }); }
    finally { setProgress(undefined); }
  }
  return <div className="file-selection-bar" role="group" aria-label="File selection">
    <CommandButton variant="ghost" size="sm" onClick={() => selection.set(chosen.length === files.length ? [] : files.slice(0, MAX_ZIP_FILES))}>{chosen.length === files.length ? 'Select none' : `Select all (${Math.min(files.length, MAX_ZIP_FILES)})`}</CommandButton>
    {chosen.length > 0 && <>
      <span role="status">{chosen.length} selected</span>
      <CommandButton size="sm" disabled={!context.available || progress !== undefined} onClick={() => void download()}>{progress === undefined ? 'Download ZIP' : `Zipping ${progress}/${chosen.length}…`}</CommandButton>
      <CommandButton variant="ghost" size="sm" onClick={selection.clear}>Clear</CommandButton>
    </>}
  </div>;
}
