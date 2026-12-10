import React from 'react';
import { createPortal } from 'react-dom';
import { Marked } from 'marked';
import { historyPage, type ContentEntry, type HistoryPage, type LiveContent } from '../../../packages/protocol/src/index.ts';
import { WorkspacePaneBody, WorkspaceViewVisible } from './WorkspaceTiles.tsx';
import { CopyIdentifier } from './CopyIdentifier.tsx';
import { ContentThumbnail } from './ContentThumbnail.tsx';
import { FileContext, FileLink } from './FileAttachment.tsx';
import { FileSelectionContext, SelectFile, SelectionBar, useFileSelection } from './FileSelection.tsx';
import { FolderLink } from './FolderBrowser.tsx';
import { CommandButton, IconButton, Segmented, Select } from './CommandControls.tsx';
import { useFilePreviewHost } from './FilePreviewDialog.tsx';
import { FileTypeIcon, TileViewToggle } from './FileTiles.tsx';
import { PreviewGroup } from './PreviewGroup.tsx';
import { imageUrl, useFileVersion } from './image-versions.ts';
import { localFileReference } from './files.ts';
import { IMAGE_EXT, MEDIA_EXT, SHARE_VIEW_KEY, arrangeShares, dayLabel, directionLabel, mergeShares, orderCaption, parseShareView, rowShares, shareName, shareTime, uniqueShares, type GroupBy, type Share, type ShareGroup, type ShareOrigin, type ShareView, type Shares, type SortBy } from './shared-items.ts';

const markdown = new Marked({ gfm: true });

export function sharedPaths(rows: ContentEntry[]) {
  const paths = new Set<string>();
  for (const { row } of rows) {
    if (row.kind !== 'message' || row.failure) continue;
    markdown.walkTokens(markdown.lexer(row.text), token => {
      if (token.type !== 'link' && token.type !== 'image') return;
      const ref = localFileReference(token.href);
      if (ref) paths.add(ref.path);
    });
  }
  return [...paths];
}

const isMedia = (share: Share) => !share.key.endsWith('/') && MEDIA_EXT.test(share.key);
const ORIGIN: Record<ShareOrigin, string> = { assistant: 'Linked by the agent', user: 'Linked by the user', message: 'Linked in a message', tool: 'Written by tools' };
const NOUN = { media: 'media file', files: 'file', links: 'link' } as const;
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

function Stamp({ at, now, full }: { at: number; now: number; full?: boolean }) {
  return at ? <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>{shareTime(at, now, full)}</time> : null;
}
/** Title and a readable address for a link card; a bare URL gets its path as the title so the two lines differ. */
function linkDisplay(href: string, label: string) {
  let url: URL; try { url = new URL(href); } catch { return { host: href, address: href, title: label || href }; }
  const host = url.host.replace(/^www\./, '');
  let path = url.pathname; try { path = decodeURIComponent(path); } catch { /* keep encoded */ }
  const address = `${host}${path.replace(/\/$/, '')}${url.search}${url.hash}`;
  const bare = !label || label === href || label.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') === address;
  const rest = address.slice(host.length).replace(/^\//, '');
  return { host, address, title: bare ? rest || host : label };
}
function LinkCard({ href, label = '', at, now }: { href: string; label?: string; at: number; now: number }) {
  const { host, address, title } = linkDisplay(href, label);
  let hue = 0; for (const char of host) hue = (hue * 31 + char.charCodeAt(0)) % 360;
  return <li className="link-card">
    <a href={href} title={href} target="_blank" rel="noopener noreferrer">
      <span className="link-card-tile" aria-hidden="true" style={{ '--link-hue': hue } as React.CSSProperties}>{(host[0] ?? '?').toUpperCase()}</span>
      <span className="link-card-text"><span className="link-card-title">{title}</span><span className="link-card-address">{address}</span></span>
      <span className="link-card-time"><Stamp at={at} now={now} /></span>
    </a>
    <CopyIdentifier value={href} label={`Copy link to ${host}`} icon="copy-link" size="sm" />
  </li>;
}
function MediaTile({ share, now, session }: { share: Share; now: number; session?: string }) {
  const path = share.key; const image = !!session && IMAGE_EXT.test(path); const token = useFileVersion(image ? session : undefined, path);
  const src = image && token !== undefined ? imageUrl(session!, path, token) : undefined;
  return <div className="folder-item" title={path}><SelectFile path={path} /><FileLink path={path} imageUrl={src}>{image ? <ContentThumbnail loading="lazy" decoding="async" alt="" src={src && `${src}&thumb=1`} /> : <FileTypeIcon name={path} />}<span>{shareName(share)}</span><small><Stamp at={share.at} now={now} /></small></FileLink></div>;
}
function FileTile({ share, now }: { share: Share; now: number }) {
  const path = share.key, name = shareName(share), stamp = <small><Stamp at={share.at} now={now} /></small>;
  return <div className="folder-item" title={path}>{!path.endsWith('/') && <SelectFile path={path} />}{path.endsWith('/') ? <FolderLink path={path}><FileTypeIcon name={`${name}/`} /><span>{name}/</span>{stamp}</FolderLink> : <FileLink path={path}><FileTypeIcon name={name} /><span>{name}</span>{stamp}</FileLink>}</div>;
}
function GroupHead({ group, noun, now, jump }: { group: ShareGroup; noun: string; now: number; jump?: () => void }) {
  const title = group.kind === 'message' ? ORIGIN[group.origin ?? 'message'] : group.kind === 'tools' ? ORIGIN.tool : group.kind === 'day' ? dayLabel(group.at, now) : group.label;
  const body = <><span className="shared-group-title">{(group.kind === 'message' || group.kind === 'tools') && <Stamp at={group.at} now={now} full />}<strong>{title}</strong><span className="shared-files-count" title={plural(group.items.length, noun)}>{group.items.length}</span></span>{group.excerpt && <span className="shared-group-excerpt">{group.excerpt}</span>}</>;
  return <h3 className="shared-group-head">{jump ? <a href={`#message-${group.entryId}`} title="Show this message in the conversation" onClick={jump}>{body}</a> : body}</h3>;
}

/** A file as the coordinator lists it; older coordinators send only the path. */
export interface WrittenFile { path: string; at?: number; entryId?: string; origin?: ShareOrigin; excerpt?: string }
/** A page of recorded files, newest first; next is the offset of the following page. */
export interface WrittenPage { files: WrittenFile[]; next: number | null }

const emptyRows: ContentEntry[] = [];
export function SessionFiles({ access, content, online, request }: {
  access: NonNullable<React.ContextType<typeof FileContext>>; content?: LiveContent; online: boolean;
  request: (path: string, body: unknown, signal: AbortSignal) => Promise<any>;
}) {
  const { session } = access;
  return <FileContext.Provider value={access}><SharedFiles key={session} rows={content?.rows ?? emptyRows}
    load={online && content?.historyAvailable ? async (before, signal) => historyPage.parse((await request('history', { session, before, compact: true }, signal)).page) : undefined}
    written={async (offset, signal) => { const page = await request('session-files', { session, offset }, signal); return { files: page.files as WrittenFile[], next: typeof page.next === 'number' ? page.next : null }; }} /></FileContext.Provider>;
}

export function SharedFiles({ rows, load, written }: { rows: ContentEntry[]; load?: (before: string | null, signal: AbortSignal) => Promise<HistoryPage>; /** Files the session's messages link and its tools wrote, as the coordinator recorded them. */ written?: (offset: number, signal: AbortSignal) => Promise<WrittenPage> }) {
  const context = React.useContext(FileContext);
  const pane = React.useContext(WorkspacePaneBody), shownInWorkspace = React.useContext(WorkspaceViewVisible);
  const [open, setOpen] = React.useState(false);
  const [tab, setTab] = React.useState<'media' | 'files' | 'links'>('media');
  const [tabChosen, setTabChosen] = React.useState(false);
  // Opening a preview hides the drawer without unmounting it: tiles own their loading previews.
  const [hidden, setHidden] = React.useState(false);
  const [view, setView] = React.useState(() => { try { return parseShareView(window.localStorage.getItem(SHARE_VIEW_KEY)); } catch { return parseShareView(null); } });
  const changeView = (change: Partial<ShareView>) => { const next = { ...view, ...change }; setView(next); setLimit(48); try { window.localStorage.setItem(SHARE_VIEW_KEY, JSON.stringify(next)); } catch { /* The choice still applies to this page. */ } };
  const host = useFilePreviewHost();
  const [older, setOlder] = React.useState<Shares>({ files: [], links: [] });
  const [tools, setTools] = React.useState<Share[]>([]);
  // Offset of the coordinator's next page of older files: undefined before the first page, null once all are loaded.
  const [toolsNext, setToolsNext] = React.useState<number | null>();
  const [toolsBusy, setToolsBusy] = React.useState(false);
  const fetchWritten = React.useRef(written); fetchWritten.current = written;
  const addTools = (files: WrittenFile[]) => setTools(previous => {
    const merged = new Map(previous.map(share => [`${share.key}\0${share.entryId ?? ''}`, share]));
    for (const file of files) merged.set(`${file.path}\0${file.entryId ?? ''}`, { key: file.path, at: file.at ?? 0, entryId: file.entryId, origin: file.origin ?? 'tool', excerpt: file.excerpt });
    return [...merged.values()];
  });
  // The newest page is refreshed when the drawer opens and as the conversation grows; older pages load on request.
  React.useEffect(() => {
    if (!open || !shownInWorkspace || !fetchWritten.current) return;
    const controller = new AbortController();
    void fetchWritten.current(0, controller.signal).then(page => {
      if (controller.signal.aborted) return;
      addTools(page.files); setToolsNext(current => current === undefined ? page.next : current === null ? null : Math.max(current, page.next ?? 0));
    }, () => {});
    return () => controller.abort();
  }, [open, shownInWorkspace, rows.length]);
  async function olderTools() {
    if (!fetchWritten.current || typeof toolsNext !== 'number') return;
    setToolsBusy(true); setError(false);
    try { const page = await fetchWritten.current(toolsNext, new AbortController().signal); addTools(page.files); setToolsNext(page.next); }
    catch { setError(true); }
    finally { setToolsBusy(false); }
  }
  const [more, setMore] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [limit, setLimit] = React.useState(48);
  const [filter, setFilter] = React.useState('');
  const cursor = React.useRef<string | null>(null);
  const pending = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => pending.current?.abort(), []);
  React.useEffect(() => { if (open) return host?.onOpen(() => setHidden(true)); }, [open, host]);
  React.useEffect(() => {
    if (!open || hidden || !shownInWorkspace) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || pane && !pane.closest('[data-focused]')) return;
      if (document.querySelector('.file-preview[open]')) return;
      event.preventDefault(); setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, hidden, pane, shownInWorkspace]);

  const items = React.useMemo(() => {
    if (!open || !shownInWorkspace) return { media: [], files: [], links: [], counts: { media: 0, files: 0, links: 0 } };
    const live = rowShares(rows), files = mergeShares(live.files, older.files, tools), links = mergeShares(live.links, older.links);
    const media = files.filter(isMedia), other = files.filter(share => !isMedia(share));
    return { media, files: other, links, counts: { media: uniqueShares(media).length, files: uniqueShares(other).length, links: uniqueShares(links).length } };
  }, [rows, older, tools, open, shownInWorkspace]);
  const loaded = React.useMemo(() => new Set(open ? rows.flatMap(entry => entry.row.kind === 'message' ? [entry.row.id] : []) : []), [rows, open]);
  React.useEffect(() => {
    if (!open || tabChosen) return;
    if (items.counts.media) setTab('media');
    else if (items.counts.files) setTab('files');
    else if (items.counts.links) setTab('links');
  }, [open, tabChosen, items.counts.media, items.counts.files, items.counts.links]);

  const needle = filter.trim().toLowerCase();
  const visible = React.useMemo(() => items[tab].filter(share => share.key.toLowerCase().includes(needle) || !!share.label?.toLowerCase().includes(needle)), [items, tab, needle]);
  const groups = React.useMemo(() => arrangeShares(visible, view), [visible, view]);
  const activeCount = groups.reduce((sum, group) => sum + group.items.length, 0), matching = uniqueShares(visible).length;
  // The item budget runs across groups, so "Show more" extends the last group shown before starting the next.
  let budget = limit;
  const shown = groups.flatMap(group => { const items = group.items.slice(0, budget); budget -= items.length; return items.length ? [{ group, items }] : []; });
  const selection = useFileSelection(); const clearSelection = selection.clear; const selectable = tab === 'links' ? [] : shown.flatMap(({ items: list }) => list.map(share => share.key).filter(key => !key.endsWith('/')));
  React.useEffect(() => { clearSelection(); }, [tab, context?.session, clearSelection]);

  async function scan() {
    if (!load || pending.current) return;
    const controller = new AbortController(); pending.current = controller; setBusy(true); setError(false);
    try {
      for (;;) {
        const page = await load(cursor.current, controller.signal);
        if (controller.signal.aborted) return;
        if (page.hasMore && (!page.cursor || page.cursor === cursor.current)) throw Error();
        const additions = rowShares(page.rows);
        if (additions.files.length || additions.links.length) setOlder(previous => ({ files: mergeShares(previous.files, additions.files), links: mergeShares(previous.links, additions.links) }));
        cursor.current = page.cursor;
        if (!page.hasMore) { setMore(false); break; }
      }
    } catch { if (!controller.signal.aborted) setError(true); }
    finally { if (pending.current === controller) { pending.current = null; setBusy(false); } }
  }

  function close() { pending.current?.abort(); setOpen(false); setHidden(false); }
  function toggle() { if (open && hidden) setHidden(false); else if (open) close(); else setOpen(true); }
  const compact = tab === 'links' || view.lists[tab];
  function selectTab(next: 'media' | 'files' | 'links') { setTabChosen(true); setTab(next); setLimit(48); }
  // The message is in the page when its row is loaded; on a narrow screen the drawer covers it, so jumping closes the drawer.
  const jump = (group: ShareGroup) => group.kind === 'message' && group.entryId && /^[\w-]+$/.test(group.entryId) && (loaded.has(group.entryId) || document.getElementById(`message-${group.entryId}`))
    ? () => { if (window.matchMedia?.('(max-width:700px)').matches) close(); } : undefined;

  const now = Date.now();
  const count = (label: string, n: number) => <>{label}<span className="shared-files-count">{n}</span></>;
  const reverse = view.reverse[view.sort], direction = directionLabel(view.sort, reverse);
  const empty = tab === 'media' ? ['No matching media.', 'No media shared in checked messages.'] : tab === 'files' ? ['No matching files.', 'No files shared in checked messages.'] : ['No matching links.', 'No external links shared in checked messages.'];
  const drawer = open && shownInWorkspace && createPortal(<aside className="shared-files-drawer" hidden={hidden} aria-label="Shared media, files and links">
    <header className="shared-files-header">
      <h2>Media, files &amp; links</h2>
      <IconButton icon="close" size="sm" label="Close shared files" title="Close" onClick={close} />
    </header>
    <div className="shared-files-toolbar">
      <Segmented size="sm" label="Shared content categories" value={tab} onChange={selectTab} options={[{ value: 'media', label: count('Media', items.counts.media) }, { value: 'files', label: count('Files', items.counts.files) }, { value: 'links', label: count('Links', items.counts.links) }]} />
      {tab !== 'links' && <TileViewToggle list={compact} change={list => changeView({ lists: { ...view.lists, [tab]: list } })} />}
    </div>
    <div className="shared-files-toolbar">
      <input className="command-field" type="search" aria-label="Filter shared items" placeholder="Filter" value={filter} onChange={event => { setFilter(event.target.value); setLimit(48); }} />
      {more && load && <CommandButton size="sm" disabled={busy} onClick={() => void scan()} title="Scan older history for shared items">{busy ? 'Scanning…' : 'Include older'}</CommandButton>}
    </div>
    <div className="shared-files-toolbar shared-files-order">
      <Select size="sm" aria-label="Group by" value={view.group} onChange={event => changeView({ group: event.target.value as GroupBy })}>
        <option value="message">Group: message</option><option value="type">Group: type</option><option value="day">Group: day</option><option value="none">Group: none</option>
      </Select>
      <Select size="sm" aria-label="Sort by" value={view.sort} onChange={event => changeView({ sort: event.target.value as SortBy })}>
        <option value="time">Sort: time</option><option value="name">Sort: name</option><option value="type">Sort: type</option>
      </Select>
      <CommandButton size="sm" title={`Switch to ${directionLabel(view.sort, !reverse).toLowerCase()}`} onClick={() => changeView({ reverse: { ...view.reverse, [view.sort]: !reverse } })}>{direction}</CommandButton>
    </div>
    {error && <p className="shared-files-status" role="status">Could not finish checking history. Try again.</p>}
    <div className="shared-files-body">
      {shown.length ? <>
        <p className="shared-files-caption">{orderCaption(view)} · {needle ? `${matching} of ${plural(items.counts[tab], NOUN[tab])}` : plural(matching, NOUN[tab])}</p>
        <FileContext.Provider value={context}><FileSelectionContext.Provider value={selection}><SelectionBar files={selectable} archive="shared-files" /><PreviewGroup>{shown.map(({ group, items: list }) => <section className="shared-group" key={group.id}>
          {group.kind !== 'all' && <GroupHead group={group} noun={NOUN[tab]} now={now} jump={jump(group)} />}
          {tab === 'links' ? <ul className="shared-links-list">{list.map(link => <LinkCard key={link.key} href={link.key} label={link.label} at={link.at} now={now} />)}</ul>
            : <div className={`folder-grid${compact ? ' compact' : ''}`}>{list.map(share => tab === 'media' ? <MediaTile key={share.key} share={share} now={now} session={context?.available ? context.session : undefined} /> : <FileTile key={share.key} share={share} now={now} />)}</div>}
        </section>)}</PreviewGroup></FileSelectionContext.Provider></FileContext.Provider>
      </> : <p className="shared-files-empty">{empty[items.counts[tab] ? 0 : 1]}</p>}
      {activeCount > limit && <CommandButton variant="ghost" size="sm" onClick={() => setLimit(limit + 48)}>Show more</CommandButton>}
      {activeCount <= limit && tab !== 'links' && typeof toolsNext === 'number' && <CommandButton variant="ghost" size="sm" disabled={toolsBusy} onClick={() => void olderTools()}>{toolsBusy ? 'Loading…' : 'Show older files'}</CommandButton>}
    </div>
  </aside>, pane ?? document.body);

  return <><IconButton icon="files" label="Shared media, files and links" aria-expanded={open && !hidden} onClick={toggle} />{drawer}</>;
}
