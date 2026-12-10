import React from 'react';
import { listArchiveFolder, parseArchive, type ArchiveEntry, type ParsedArchive } from './archive.ts';
import { PersistentFilePreview, PreviewTools } from './FilePreviewDialog.tsx';
import { LocalFileDialog } from './ImagePreview.tsx';
import { CommandButton, IconButton } from './CommandControls.tsx';
import { FileTypeIcon, TileViewToggle } from './FileTiles.tsx';

function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
}

export function ArchivePreview({ blob, name }: { blob: Blob; name: string }) {
  const [archive, setArchive] = React.useState<ParsedArchive>();
  const [error, setError] = React.useState('');
  const [parts, setParts] = React.useState<string[]>([]);
  const [filter, setFilter] = React.useState('');
  const [compact, setCompact] = React.useState(true);
  const [opened, setOpened] = React.useState<{ key: string; file: File; label: string }[]>([]);

  React.useEffect(() => {
    let alive = true;
    setArchive(undefined); setError(''); setParts([]); setFilter('');
    void blob.arrayBuffer().then(data => {
      if (!alive) return;
      setArchive(parseArchive(name, data));
    }).catch(reason => {
      if (alive) setError(reason instanceof Error ? reason.message : 'Unable to read archive.');
    });
    return () => { alive = false; };
  }, [blob, name]);

  function openEntry(entry: ArchiveEntry) {
    if (!archive) return;
    setError('');
    try {
      const file = archive.extract(entry);
      const key = `${name}/${entry.path}`;
      setOpened(previous => [...previous.filter(item => item.key !== key), { key, file, label: `${name} › ${entry.path}` }]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to open file from archive.');
    }
  }

  const needle = filter.trim().toLowerCase();
  const folder = React.useMemo(() => archive ? listArchiveFolder(archive.entries, parts) : { folders: [], files: [] }, [archive, parts]);
  const flatMatches = React.useMemo(() => {
    if (!archive || !needle) return undefined;
    return archive.entries.filter(entry => !entry.isDir && entry.path.toLowerCase().includes(needle));
  }, [archive, needle]);

  return <>
    <PreviewTools>
      <nav className="preview-controls folder-crumbs" aria-label="Archive navigation">
        <IconButton icon="parent-folder" size="sm" label="Up" title="Parent folder" disabled={!parts.length} onClick={() => setParts(parts.slice(0, -1))} />
        {[name, ...parts].map((segment, index) => <CommandButton key={index} variant="ghost" size="sm" disabled={index === parts.length} onClick={() => setParts(parts.slice(0, index))}>{segment}</CommandButton>)}
      </nav>
      <div className="preview-controls folder-toolbar">
        <input className="command-field" type="search" aria-label="Filter archive entries" placeholder="Filter" value={filter} onChange={event => setFilter(event.target.value)} />
        <TileViewToggle list={compact} change={setCompact} />
      </div>
    </PreviewTools>
    {error && <p role="status">{error}</p>}
    {!archive && !error && <p role="status">Reading archive…</p>}
    {archive && <div className={`folder-grid archive-grid${compact ? ' compact' : ''}`}>
      {flatMatches ? flatMatches.map(entry => (
        <div className="folder-item" key={entry.path}>
          <button type="button" title={entry.path} onClick={() => openEntry(entry)}>
            <FileTypeIcon name={entry.path} />
            <span>{entry.path}</span>
            <small>{formatBytes(entry.size)}</small>
          </button>
        </div>
      )) : <>
        {folder.folders.map(dir => (
          <div className="folder-item" key={`dir:${dir}`}>
            <button type="button" onClick={() => setParts([...parts, dir])}>
              <FileTypeIcon name={`${dir}/`} />
              <span>{dir}/</span>
            </button>
          </div>
        ))}
        {folder.files.map(({ name: itemName, entry }) => (
          <div className="folder-item" key={entry.path}>
            <button type="button" title={entry.path} onClick={() => openEntry(entry)}>
              <FileTypeIcon name={itemName} />
              <span>{itemName}</span>
              <small>{formatBytes(entry.size)}</small>
            </button>
          </div>
        ))}
      </>}
    </div>}
    {archive && !error && (flatMatches ? !flatMatches.length : !folder.folders.length && !folder.files.length) && <p>{needle ? 'No matching files in archive.' : 'This archive is empty.'}</p>}
    {opened.map(item => <PersistentFilePreview key={item.key} dispose={() => {}}><LocalFileDialog file={item.file} label={item.label} close={() => setOpened(previous => previous.filter(other => other.key !== item.key))} /></PersistentFilePreview>)}
  </>;
}
