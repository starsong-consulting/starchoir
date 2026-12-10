import { fileTime, fileTimeTitle } from './file-time.ts';
import React from 'react';
import { ContentThumbnail } from './ContentThumbnail.tsx';
import { FileContext, FileLink } from './FileAttachment.tsx';
import { approveFileFolder, FileAccessError, fileApi } from './files.ts';
import { FilePreviewDialog, PreviewTools, PersistentFilePreview, useFilePreviewHost } from './FilePreviewDialog.tsx';
import { PreviewGroup, usePreviewGroupItem, type PreviewNavigation } from './PreviewGroup.tsx';
import { imageUrl, useFileVersion } from './image-versions.ts';
import { CommandButton, IconButton, Select } from './CommandControls.tsx';
import { FileTypeIcon, TileViewToggle } from './FileTiles.tsx';
import { FileSelectionContext, SelectFile, SelectionBar, useFileSelection } from './FileSelection.tsx';

type Entry = { name: string; kind: 'file' | 'folder'; version?: string; modified?: number };
const trimFolder = (path: string) => /^(?:[A-Za-z]:)?\/+$/.test(path) ? path.replace(/\/+$/, '/') : path.replace(/\/+$/, '');
/** The folder above, up to the filesystem root ("/" or a drive such as "C:/"). */
export function parentFolder(path: string) {
  const folder = trimFolder(path); if (/^(?:[A-Za-z]:)?\/$/.test(folder)) return;
  const cut = folder.lastIndexOf('/'); if (cut < 0) return;
  const parent = folder.slice(0, cut);
  return parent === '' ? '/' : /^[A-Za-z]:$/.test(parent) ? `${parent}/` : parent;
}
/** Crumbs from the root down to the folder, each with the path it opens. */
export function folderCrumbs(path: string) {
  const crumbs: { label: string; path: string }[] = [];
  for (let at: string | undefined = trimFolder(path); at; at = parentFolder(at)) crumbs.unshift({ label: /^(?:[A-Za-z]:)?\/$/.test(at) ? at : at.slice(at.lastIndexOf('/') + 1), path: at });
  return crumbs;
}
/** A typed destination: absolute, or relative to the current folder; ".." steps up. */
export function resolveFolder(input: string, from: string) {
  const text = input.trim().replace(/\\/g, '/'); if (!text) return;
  const absolute = /^(?:[A-Za-z]:)?\//.test(text);
  let folder: string | undefined = absolute ? (text.match(/^(?:[A-Za-z]:)?\//)![0]) : trimFolder(from);
  for (const part of (absolute ? text.replace(/^(?:[A-Za-z]:)?\//, '') : text).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { folder = parentFolder(folder!) ?? folder; continue; }
    folder = folder!.endsWith('/') ? folder + part : `${folder}/${part}`;
  }
  return folder;
}
const emptyEntries: Entry[] = [];
const image = /\.(?:png|jpe?g|gif|webp)$/i;
export function FolderLink({ path, children }: { path: string; children: React.ReactNode }) {
  const context = React.useContext(FileContext); const [open, setOpen] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null); const owner = React.useRef({}); const host = useFilePreviewHost(); const close = () => setOpen(false);
  const group = usePreviewGroupItem(trigger, !!context?.available, previous => { if (previous) host?.replace(previous, owner.current); setOpen(true); return true; }, close, (path.split('/').filter(Boolean).at(-1) ?? 'Folder') + '/', owner.current, undefined, props => context && <FolderBrowser context={context} root={path} trigger={trigger} {...props} />, false, undefined, path.replace(/\/*$/, '/'));
  return <><button ref={trigger} type="button" className="file-link file-link-inline" title={context?.available ? path : context?.unavailableReason} disabled={!context?.available} onClick={() => { group.begin(); setOpen(true); }}>{children}</button>{open && context && <PersistentFilePreview owner={owner.current} dispose={() => {}}><FolderBrowser context={context} root={path} close={close} trigger={group.restoreFocus} navigation={group.navigation()} expandedState={group.expanded} /></PersistentFilePreview>}</>;
}

export function FolderBrowser({ context, root, close, trigger, navigation, expandedState }: { context: NonNullable<React.ContextType<typeof FileContext>>; root: string; close: () => void; trigger?: React.RefObject<HTMLElement | null>; navigation?: PreviewNavigation; expandedState?: React.RefObject<boolean> }) {
  const {session} = context; const [folder, setFolder] = React.useState(() => trimFolder(root)); const [editing, setEditing] = React.useState<string>();
  React.useEffect(() => { setFolder(trimFolder(root)); setEditing(undefined); }, [root]); const [listing, setListing] = React.useState<{ key:string; entries:Entry[] }>();
  const [busy, setBusy] = React.useState(true); const [error, setError] = React.useState(''); const [denied, setDenied] = React.useState(false);
  const [revision, refresh] = React.useReducer(x => x + 1, 0); const [compact, setCompact] = React.useState(false); const [filter, setFilter] = React.useState(''); const [newest, setNewest] = React.useState(false);
  const current = React.useRef<AbortController | null>(null);
  const key = JSON.stringify([session, folder, revision]);
  const entries = context.available && listing?.key === key ? listing.entries : emptyEntries;
  React.useEffect(() => {
    const controller = new AbortController(); current.current = controller; setBusy(true); setError(''); setDenied(false); setListing(undefined); setFilter('');
    if (!context.available) { setBusy(false); return () => controller.abort(); }
    void (async () => { let offset=0; do { const result=await fileApi(session,{kind:'list_folder',path:folder,offset},controller.signal); if(controller.signal.aborted)return; const page=result.entries??[]; setListing(previous=>({key, entries: (previous?.key === key ? previous.entries : emptyEntries).concat(page)})); if(!result.more)return; if(!page.length)throw Error('Folder listing did not advance.'); offset+=page.length; } while(!controller.signal.aborted); })().catch(e => { if (!controller.signal.aborted) { setListing(undefined); setError(e.message); setDenied(e instanceof FileAccessError && e.code === 'denied'); } }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [session, folder, key, context.available]);
  async function act(selection: string) {
    const signal = current.current?.signal; setBusy(true); setError('');
    try { await approveFileFolder(session, folder, signal, selection); if (!signal?.aborted) refresh(); }
    catch (e) { if (!signal?.aborted) setError(e instanceof Error ? e.message : 'Folder unavailable.'); } finally { if (!signal?.aborted) setBusy(false); }
  }
  const visible = React.useMemo(() => { const query = filter.toLowerCase(); const shown = query ? entries.filter(e => e.name.toLowerCase().includes(query)) : entries; return newest ? [...shown].sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0)) : shown; }, [entries, filter, newest]);
  const descend = React.useCallback((name: string) => setFolder(previous => previous.endsWith('/') ? previous + name : `${previous}/${name}`), []);
  const parent = parentFolder(folder); const crumbs = folderCrumbs(folder);
  // Long paths keep the root and the last three folders; the path field reaches the rest.
  const shown = crumbs.length > 4 ? [crumbs[0], undefined, ...crumbs.slice(-3)] : crumbs;
  function go() { const target = editing === undefined ? undefined : resolveFolder(editing, folder); setEditing(undefined); if (target) setFolder(target); }
  const selection = useFileSelection(); const clearSelection = selection.clear;
  React.useEffect(() => { clearSelection(); }, [session, folder, clearSelection]);
  const filePaths = React.useMemo(() => visible.filter(entry => entry.kind !== 'folder').map(entry => `${folder}/${entry.name}`), [visible, folder]);
  return <FilePreviewDialog sessionId={session} reference={context.reference ? () => context.reference!(folder + '/') : undefined} directory label={folder} busy={busy} downloadable={false} download={() => {}} close={close} restoreFocus={trigger} navigation={navigation} expandedState={expandedState} notice={error} retry={error ? refresh : undefined} sessionGrant={context.sessionGrant} approvalTarget={folder} approveFolder={denied && context.folderApproval ? value => void act(value) : undefined}>
    <PreviewTools><nav className="preview-controls folder-crumbs" aria-label="Folder navigation"><IconButton icon="parent-folder" size="sm" label="Up" title={parent ? `Parent folder (${parent})` : 'Already at the top'} disabled={!parent} onClick={() => parent && setFolder(parent)} />{editing !== undefined ? <form className="folder-path-form" onSubmit={event => { event.preventDefault(); go(); }}><input className="command-field" aria-label="Go to folder" autoFocus value={editing} onChange={event => setEditing(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setEditing(undefined); } }} onBlur={() => setEditing(undefined)} /></form>
      : <>{shown.map(crumb => crumb ? <CommandButton key={crumb.path} variant="ghost" size="sm" title={crumb.path} disabled={crumb.path === folder} onClick={() => setFolder(crumb.path)}>{crumb.label}</CommandButton> : <span key="more" className="folder-crumb-gap" aria-hidden="true">…</span>)}<IconButton icon="rename" size="sm" label="Go to folder" title="Type a folder path" onClick={() => setEditing(folder)} /></>}<IconButton icon="reload" size="sm" label="Refresh" title="Refresh folder" onClick={refresh} disabled={busy} /></nav>
    <div className="preview-controls folder-toolbar"><input className="command-field" type="search" aria-label="Filter loaded entries" placeholder="Filter" value={filter} onChange={e => setFilter(e.target.value)} />{entries.some(entry => entry.modified !== undefined) && <Select size="sm" variant="ghost" aria-label="Sort entries" value={newest ? 'newest' : 'name'} onChange={event => setNewest(event.target.value === 'newest')}><option value="name">Name</option><option value="newest">Newest</option></Select>}<TileViewToggle list={compact} change={setCompact} /></div></PreviewTools>
    <FileContext.Provider value={context}><FileSelectionContext.Provider value={selection}><SelectionBar files={filePaths} archive={folder.split('/').filter(Boolean).at(-1) ?? 'files'} /><PreviewGroup><div className={'folder-grid' + (compact ? ' compact' : '')}>{visible.map(entry => <FolderTile key={`${session}/${folder}/${entry.name}`} entry={entry} folder={folder} session={session} descend={descend} />)}</div></PreviewGroup></FileSelectionContext.Provider></FileContext.Provider>
    {busy && <p role="status">Loading folder…</p>}{!busy && !visible.length && !error && <p>{entries.length ? 'No matching entries.' : 'This folder is empty.'}</p>}
  </FilePreviewDialog>;
}

const FolderTile = React.memo(function FolderTile({ entry, folder, session, descend }: { entry: Entry; folder: string; session: string; descend: (name:string) => void }) {
  const path = `${folder}/${entry.name}`; const isImage = image.test(entry.name);
  // The listing's token is current when the page arrives; returning to the window checks
  // again. A host whose listing has no tokens can't report them, so it gets plain URLs.
  const token = useFileVersion(isImage && entry.version ? session : undefined, path, entry.version);
  const src = isImage ? imageUrl(session, path, token ?? null) : undefined;
  const time = entry.modified !== undefined && <small className="folder-item-time" title={fileTimeTitle(entry.modified)}>{fileTime(entry.modified)}</small>;
  return <div className="folder-item">{entry.kind !== 'folder' && <SelectFile path={path} />}{entry.kind === 'folder' ? <button type="button" onClick={() => descend(entry.name)}><FileTypeIcon name={`${entry.name}/`} /><span>{entry.name}</span>{time}</button> : <FileLink path={path} imageUrl={src} modified={entry.modified}>{src ? <ContentThumbnail loading="lazy" decoding="async" alt="" src={`${src}&thumb=1`}/> : <FileTypeIcon name={entry.name} />}<span>{entry.name}</span>{time}</FileLink>}</div>;
});
