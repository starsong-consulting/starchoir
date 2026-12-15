import React from 'react';
import { useFileChanged, useLatestChange } from './file-changes.ts';
import { StructuredPreview } from './StructuredPreview.tsx';
import { structuredFormat } from './structured-data.ts';
import { ContentThumbnail } from './ContentThumbnail.tsx';
import { imageUrl as versionedImageUrl, useFileVersion } from './image-versions.ts';
import { copyImageToClipboard } from './clipboard.ts';
import { approveFileFolder, FileAccessError, isRetryableFileError, readFile } from './files.ts';
import { FilePreviewDialog, PersistentFilePreview, useFilePreviewHost } from './FilePreviewDialog.tsx';
import { ZoomableImage } from './ZoomableImage.tsx';
import { HtmlPreview, HTML_PREVIEW_LIMIT } from './HtmlPreview.tsx';
import { usePreviewGroupItem, type DetachedPreview, type PreviewNavigation } from './PreviewGroup.tsx';
import { isTextPreview } from './text-preview.ts';
import { MARKDOWN_FILE, MarkdownFilePreview } from './MarkdownFilePreview.tsx';
import { FormatPreview, previewFormat, type PreviewFormat } from './FormatPreview.tsx';
import { MediaPlayer } from './MediaPlayer.tsx';
import { fileDetails } from './preview-info.ts';
import { CompositePreview, openComposite } from './PreviewFrames.tsx';
import { LAYOUT_BYTES, LAYOUT_FILE, nUpLayout, parseLayout, type PreviewLayout } from './preview-layout.ts';
import { playbackFormat } from '../../../packages/protocol/src/playback.ts';
import { canDragFiles, setFileDrag } from './file-drag.ts';
import { imageBackgroundClass, imageBackgroundStyle, useImageBackground } from './image-background.ts';
export { FileUpload, type FileUploadHandle } from './FileUpload.tsx';
export const FileContext = React.createContext<{ session: string; available: boolean; unavailableReason?: string; folderApproval?: boolean; sessionGrant?: boolean; largeFileReads?: boolean; reference?: (path:string) => string } | undefined>(undefined);
let previewBytes = 0;

const imagePath = /\.(?:png|jpe?g|gif|webp|avif|bmp)$/i;
function InlineThumbnail({ session, src, alt, fail, children }: React.PropsWithChildren<{ session: string; src?: string; alt: string; fail: () => void }>) {
  const [background] = useImageBackground(session);
  return <span className="file-thumbnail"><ContentThumbnail className={`file-thumbnail-image${imageBackgroundClass(background)}`} style={imageBackgroundStyle(background)} src={src} onError={fail} decoding="async" alt={alt} loading="lazy" /><span className="file-thumbnail-caption">{children}</span></span>;
}
function InlineFigure({ session, src, alt, caption, fail }: { session: string; src: string; alt: string; caption?: string; fail: () => void }) {
  const [background] = useImageBackground(session);
  return <span className="file-figure"><ContentThumbnail className={`file-figure-image${imageBackgroundClass(background)}`} style={imageBackgroundStyle(background)} src={src} onError={fail} decoding="async" alt={alt} loading="lazy" />{caption && <span className="file-figure-caption">{caption}</span>}</span>;
}
export function FileLink({ path, fragment = '', children, inline = false, figure = false, imageUrl, detached, modified }: { detached?: DetachedPreview; path: string; fragment?: string; children: React.ReactNode; inline?: boolean; /** Markdown image syntax: show the picture itself in the message, not a thumbnail chip. */ figure?: boolean; imageUrl?: string; modified?: number }) {
  const context = React.useContext(FileContext); const previewHost = useFilePreviewHost();
  const [open, setOpen] = React.useState(false); const [loading, setLoading] = React.useState(false); const [notice, setNotice] = React.useState(''); const [loadFailed, setLoadFailed] = React.useState(false);
  const [preview, setPreview] = React.useState<{ text?: string; url?: string; blob?: Blob; format?: PreviewFormat; media?: NonNullable<ReturnType<typeof playbackFormat>>; name: string; total: number; version?: string; modified?: number; html?: boolean; htmlLarge?: boolean; direct?: boolean; composite?: PreviewLayout }>();
  const [markdownMode, setMarkdownMode] = React.useState<'source' | 'preview' | 'split'>('preview'); const [htmlMode, setHtmlMode] = React.useState<'source' | 'preview' | 'split'>('preview'); const [accessDenied, setAccessDenied] = React.useState(false);
  const owned = React.useRef<{ url?: string; bytes: number }>({ bytes: 0 });
  const image = !!context?.available && imagePath.test(path);
  // Folder tiles pass their listed URL; inline message thumbnails look up the version token.
  const token = useFileVersion(image && inline && !imageUrl ? context.session : undefined, path);
  const source = image ? imageUrl ?? (token === undefined && inline ? undefined : versionedImageUrl(context.session, path, token ?? null)) : undefined;
  const thumbSrc = source && `${source}&thumb=1`;
  const [failedThumb, failThumb] = React.useState<string>(); const thumbnail = inline && image && (!thumbSrc || thumbSrc !== failedThumb); const thumbnailSrc = thumbnail ? thumbSrc : undefined;
  const controller = React.useRef<AbortController | undefined>(undefined); const trigger = React.useRef<HTMLElement>(null); const previewOwner = React.useRef<object>({});
  const retryTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined); const running = React.useRef(false); const currentContext = React.useRef(context); const openRef = React.useRef(open); openRef.current = open; const openedContext = React.useRef(context); if (!openRef.current) currentContext.current = context;
  const previewContext = open ? openedContext.current ?? context : context;
  // Changes the session reports after this preview loaded offer a refresh.
  const latestChange = useLatestChange(); const latestRef = React.useRef(latestChange); latestRef.current = latestChange;
  const [loadedSince, setLoadedSince] = React.useState<number>();
  function clear() { clearTimeout(retryTimer.current); retryTimer.current = undefined; controller.current?.abort(); running.current = false; controller.current = undefined; if (owned.current.url) URL.revokeObjectURL(owned.current.url); previewBytes -= owned.current.bytes; owned.current = { bytes: 0 }; }
  function close() { clear(); setLoadFailed(false); setOpen(false); setPreview(undefined); setMarkdownMode('preview'); setHtmlMode('preview'); setAccessDenied(false); setLoading(false); }
  const group = usePreviewGroupItem(trigger, !!context?.available, replaceOwner => {
    if (!currentContext.current?.available || running.current) return false;
    if (replaceOwner) previewHost?.replace(replaceOwner, previewOwner.current);
    void load(); return true;
  }, close, path.split('/').at(-1) ?? path, previewOwner.current, thumbSrc, props => <FileContext.Provider value={context}><FileLink path={path} fragment={fragment} inline={inline} imageUrl={imageUrl} detached={props}>{children}</FileLink></FileContext.Provider>, open && !detached, modified, path);
  React.useEffect(() => { if (detached) { void load(); return clear; } }, []);
  // Switching sessions unmounts the conversation, and with it this link. An open preview would be left showing a
  // frozen element, so hand its window to a detached copy that the preview host keeps alive.
  // A loaded audio or video, or a layout of frames, keeps its elements (and playback) instead: the window keeps the same dialog.
  // Either way the window keeps its file list: the group's entries are gone by then, so each render of an open
  // preview records a detached navigation to hand over.
  const keptNavigation = React.useRef<PreviewNavigation | undefined>(undefined); if (open && !detached) keptNavigation.current = group.detachedNavigation();
  const handover = React.useRef<() => void>(undefined); const lastDialog = React.useRef<React.ReactElement<{ close: () => void }> | null>(null);
  handover.current = () => {
    if (detached || !previewHost || !openRef.current) return;
    const owner = previewOwner.current, at = openedContext.current ?? currentContext.current;
    if ((preview?.media || preview?.composite) && lastDialog.current) { previewHost.present(owner, React.cloneElement(lastDialog.current, { close: () => previewHost.dismiss(owner), navigation: keptNavigation.current, restoreFocus: undefined } as object), () => {}); return; }
    previewHost.present(owner, <FileContext.Provider value={at}><FileLink path={path} fragment={fragment} inline={inline} imageUrl={imageUrl} detached={{ navigation: keptNavigation.current ?? { index: 0, total: 1 }, close: () => previewHost.dismiss(owner) }}>{children}</FileLink></FileContext.Provider>, () => {});
  };
  React.useEffect(() => () => handover.current?.(), []);
  React.useLayoutEffect(() => {
    if (previewHost && openRef.current) return () => { if (!openRef.current) clear(); };
    setLoadFailed(false); setOpen(false); setPreview(undefined); setMarkdownMode('preview'); setHtmlMode('preview'); setAccessDenied(false); setLoading(false); return clear;
  }, [context?.session, path, fragment, previewHost]);
  React.useEffect(() => { if (!context?.available && retryTimer.current) { clearTimeout(retryTimer.current); retryTimer.current = undefined; setNotice('The Pi session is unavailable. Reconnect it and try again.'); } }, [context?.available]);
  if (!context) return <>{children}</>;
  async function load(attempt = 0, granted?: string, inspect = false) {
    if (!previewContext?.available || !currentContext.current?.available || running.current) return;
    clear(); openedContext.current = previewContext; currentContext.current = previewContext; running.current = true; setLoadedSince(latestRef.current); setOpen(true); setLoading(true); setPreview(undefined); setLoadFailed(false); setNotice(granted ?? ''); setAccessDenied(false); setMarkdownMode('preview'); setHtmlMode('preview'); const transfer = new AbortController(); controller.current = transfer;
    try {
      const direct = imageUrl ?? (inline && /\.(?:png|jpe?g|gif|webp)$/i.test(path) ? versionedImageUrl(previewContext.session, path, previewContext.session === context?.session ? token ?? null : null) : undefined);
      if (direct && !inspect) { setPreview({ name: path.split('/').at(-1) ?? path, total: 0, url: direct, direct:true }); return; }
      const streamed = playbackFormat(path) || previewFormat(path) === 'pdf';
      const probe = await readFile(previewContext.session, path, streamed ? 4096 : 64 * 1024, transfer.signal, undefined, !!previewContext.largeFileReads); const info = probe.info;
      if (inspect && info.mime?.startsWith('image/')) throw Error('Could not display this image. Try again or open the original file.');
      const format = previewFormat(info.name ?? path); const media = playbackFormat(info.name ?? path);
      if (LAYOUT_FILE.test(info.name ?? path) && info.mime === 'text/plain' && info.total! <= LAYOUT_BYTES) {
        const file = probe.truncated ? await readFile(previewContext.session, path, LAYOUT_BYTES, transfer.signal, probe.seed, !!previewContext.largeFileReads) : probe;
        const text = await file.bytes.text(); if (transfer.signal.aborted) return;
        // An invalid layout shows its reason above the file's text, so its author can fix it.
        try { setPreview({ name: info.name!, total: info.total!, version: info.version, modified: info.modified, composite: parseLayout(text, path) }); }
        catch (error) { setNotice((error as Error).message); setPreview({ name: info.name!, total: info.total!, version: info.version, modified: info.modified, text }); }
        return;
      }
      if (info.mime === 'text/plain' && /\.html?$/i.test(info.name ?? path) && info.total! > HTML_PREVIEW_LIMIT) {
        if (!transfer.signal.aborted) setPreview({ name: info.name!, total: info.total!, version: info.version, modified: info.modified, text: '', html: true, htmlLarge: true });
        return;
      }
      const result = streamed && probe.truncated && !media && format !== 'pdf' ? await readFile(previewContext.session, path, 64 * 1024, transfer.signal, probe.seed, !!previewContext.largeFileReads) : probe;
      if (media) { if (!transfer.signal.aborted) setPreview({ name: info.name!, total: info.total!, version: info.version, modified: info.modified, media }); }
      else if (format === 'pdf') { if (!transfer.signal.aborted) setPreview({ name: info.name!, total: info.total!, version: info.version, modified: info.modified, blob: new Blob(), format }); }
      else if (format && info.total! <= 16 * 1024 * 1024) {
        const file = result.truncated ? await readFile(previewContext.session, path, 16 * 1024 * 1024, transfer.signal, result.seed, !!previewContext.largeFileReads) : result;
        if (transfer.signal.aborted) return;
        if (file.info.version !== info.version) throw new Error('File changed. Reopen the preview.');
        if (previewBytes + file.bytes.size > 16 * 1024 * 1024) throw new Error('Close another file preview first.');
        previewBytes += file.bytes.size; owned.current = { bytes: file.bytes.size };
        setPreview({ name: info.name!, total: info.total!, version: info.version, modified: info.modified, blob: file.bytes, format });
      } else if (await isTextPreview(result.bytes, result.truncated)) {
        const htmlFile = info.mime === 'text/plain' && /\.html?$/i.test(info.name ?? path); const isHtml = htmlFile && info.total! <= HTML_PREVIEW_LIMIT;

        const file = isHtml && result.truncated ? await readFile(previewContext.session, path, HTML_PREVIEW_LIMIT, transfer.signal, result.seed, !!previewContext.largeFileReads) : result;
        if (transfer.signal.aborted) return;
        if (file.info.version !== info.version) throw new Error('File changed. Reopen the preview.');
        if (isHtml) { if (previewBytes + file.bytes.size > 16 * 1024 * 1024) throw new Error('Close another file preview first.'); previewBytes += file.bytes.size; owned.current = { bytes: file.bytes.size }; }
        const text = await file.bytes.text(); if (!transfer.signal.aborted) setPreview({ name: info.name!, total: info.total!, version: info.version, modified: info.modified, text, ...(htmlFile ? { html: true, ...(!isHtml ? { htmlLarge: true } : {}) } : {}) });
      }
      else if (info.mime?.startsWith('image/') && info.total! <= 4 * 1024 * 1024) {
        const image = result.truncated ? await readFile(previewContext.session, path, 4 * 1024 * 1024, transfer.signal, result.seed, !!previewContext.largeFileReads) : result;
        if (transfer.signal.aborted) return;
        if (image.info.version !== info.version) throw new Error('File changed. Reopen the preview.');
        if (previewBytes + image.bytes.size > 16 * 1024 * 1024) throw new Error('Close another image preview first.');
        const url = URL.createObjectURL(image.bytes); previewBytes += image.bytes.size; owned.current = { url, bytes: image.bytes.size }; setPreview({ name: info.name!, total: info.total!, version: info.version, modified: info.modified, url });
      } else if (!transfer.signal.aborted) setPreview({ name: info.name!, total: info.total!, version: info.version, modified: info.modified });
    } catch (error) {
      if (!transfer.signal.aborted && controller.current === transfer) {
        const retry = isRetryableFileError(error) && attempt < 3; const delay = 2 ** attempt;
        setLoadFailed(true); setAccessDenied(error instanceof FileAccessError && error.code === 'denied');
        const message = error instanceof Error && error.name === 'TimeoutError' ? 'The file preview timed out.' : (error as Error).message || 'Could not load this file.';
        setNotice(`${granted ? `${granted} ` : ''}${retry ? `${message} Retrying in ${delay} ${delay === 1 ? 'second' : 'seconds'} (${attempt + 1}/3).` : message}`);
        if (retry) retryTimer.current = setTimeout(() => { retryTimer.current = undefined; if (currentContext.current?.available && !transfer.signal.aborted) void load(attempt + 1, granted); }, delay * 1000);
      }
    }
    finally { if (controller.current === transfer) { running.current = false; setLoading(false); } }
  }
  async function approveFolder(selection: string) {
    if (!previewContext?.available || loading) return;
    setLoading(true); setNotice(''); const transfer = new AbortController(); controller.current = transfer;
    try { const folder = await approveFileFolder(previewContext.session, path, transfer.signal, selection); if (transfer.signal.aborted || controller.current !== transfer) return; controller.current = undefined; setLoading(false); await load(0, `${folder ? `${folder} and its subfolders` : 'The containing folder and its subfolders'} are approved for ${previewContext.sessionGrant ? 'this conversation' : 'all file-sharing sessions on this host'}.`); }
    catch (error) { if (!transfer.signal.aborted && controller.current === transfer) setNotice((error as Error).message); }
    finally { if (controller.current === transfer) setLoading(false); }
  }
  async function copyText() {
    if (!previewContext?.available || loading || preview?.text === undefined) return;
    setLoading(true); setNotice(''); const transfer = new AbortController(); controller.current = transfer;
    try { if (!navigator.clipboard?.writeText) throw new Error(); const file = await readFile(previewContext.session, path, undefined, transfer.signal, undefined, !!previewContext.largeFileReads); if (transfer.signal.aborted || controller.current !== transfer) return; if (preview.version && file.info.version !== preview.version) throw new Error('File changed. Reopen the preview.'); if (file.truncated) throw new Error('This file is too large to copy. Download it instead.'); await navigator.clipboard.writeText(await file.bytes.text()); if (!transfer.signal.aborted && controller.current === transfer) setNotice('Text copied to clipboard.'); }
    catch (error) { if (!transfer.signal.aborted && controller.current === transfer) { setNotice((error as Error).message || 'Unable to copy text. Check clipboard permissions and try again.'); setAccessDenied(error instanceof FileAccessError && error.code === 'denied'); } }
    finally { if (controller.current === transfer) setLoading(false); }
  }
  async function copyImage() {
    if (loading || !preview?.url) return;
    setLoading(true); setNotice('');
    try { await copyImageToClipboard(preview.url); setNotice('Image copied to clipboard.'); }
    catch (error) { setNotice((error as Error).message || 'Unable to copy image. Check clipboard permissions and try again.'); }
    finally { setLoading(false); }
  }
  const markdownText = preview && MARKDOWN_FILE.test(preview.name) ? preview.text : undefined;
  const dataFormat = preview?.text !== undefined && !LAYOUT_FILE.test(preview.name) && structuredFormat(preview.name);
  const supportsMarkdown = markdownText !== undefined;
  const markdownPreview = supportsMarkdown && <FileContext.Provider value={previewContext}><MarkdownFilePreview path={path} text={markdownText} truncated={(preview?.total ?? 0) > 64 * 1024} /></FileContext.Provider>;
  const activate = () => { if (context.available) { group.begin(); void load(); } };
  const title = context.available ? path : context.unavailableReason ?? 'File preview requires a connected session that supports file sharing.';
  const interactiveHref = previewContext?.available && /\.html?$/i.test(path) ? `/api/html-file?${new URLSearchParams({ session: previewContext.session, path })}${fragment ? `#${fragment}` : ''}` : undefined;
  const shownNavigation = (nav => nav && nav.total > 1 ? nav : undefined)(detached?.navigation ?? group.navigation());
  // Opens this file with the others of its message or folder as one layout of frames.
  const surveyPaths = shownNavigation?.items?.flatMap(item => item.path ?? []);
  const survey = previewHost && previewContext?.available && surveyPaths && surveyPaths.length > 1 ? (count: number | 'all') => { openComposite(previewHost, previewContext, nUpLayout(surveyPaths, count, path)); } : undefined;
  const changed = useFileChanged(previewContext?.session, path, preview ? loadedSince : undefined);
  // A direct image keeps its versioned URL, so a refresh asks for it once more past the browser cache.
  const refresh = previewContext?.available ? () => {
    if (preview?.direct && preview.url) { setLoadedSince(latestRef.current); setPreview({ ...preview, url: `${preview.url}${preview.url.includes('?') ? '&' : '?'}refresh=${Date.now()}` }); }
    else void load();
  } : undefined;
  const dialog = open ? <FilePreviewDialog refresh={refresh} changed={changed} reopen={{ kind: 'file', path, fragment }} mediaKind={preview?.media?.kind} modified={preview?.modified} sessionId={previewContext?.session} reference={previewContext?.reference ? () => previewContext.reference!(path) : undefined} label={preview?.composite?.title ? preview.composite.title : preview?.direct ? preview.name : preview ? `${preview.name} · ${Math.ceil(preview.total / 1024)} KiB` : path} busy={loading} downloadable={!!previewContext?.available && !!preview} download={() => {}} downloadHref={previewContext ? `/api/download?${new URLSearchParams({ session: previewContext.session, path })}` : undefined} copy={preview?.text !== undefined && !preview.htmlLarge ? () => void copyText() : preview?.url ? () => void copyImage() : undefined} copyLabel={preview?.url ? 'Copy image' : 'Copy file text'} viewMode={preview?.html && !preview.htmlLarge ? { label: 'HTML view', mode: htmlMode, select: setHtmlMode } : supportsMarkdown ? { label: 'Markdown view', mode: markdownMode, select: setMarkdownMode } : undefined} sessionGrant={previewContext?.sessionGrant} approvalTarget={path} approveFolder={accessDenied && previewContext?.available && previewContext.folderApproval ? selection => void approveFolder(selection) : undefined} retry={loadFailed && previewContext?.available ? () => void load() : undefined} interactiveHref={interactiveHref} survey={survey} close={detached?.close ?? close} restoreFocus={group.restoreFocus} navigation={shownNavigation} expandedState={group.expanded} notice={notice}>{preview?.composite ? <CompositePreview key={preview.version} context={previewContext!} layout={preview.composite} base={path.slice(0, path.lastIndexOf('/')) || '/'} file={path} close={detached?.close ?? close} /> : preview?.media ? <MediaPlayer src={`/api/playback?${new URLSearchParams({ session: previewContext!.session, path, revision: preview.version! })}`} format={preview.media} name={preview.name} details={fileDetails(preview.name, preview.total)} /> : preview?.format && preview.blob ? <FormatPreview format={preview.format} blob={preview.blob} name={preview.name} sessionId={previewContext?.session} pdfUrl={preview.format === 'pdf' && preview.version ? `/api/pdf?${new URLSearchParams({ session: previewContext!.session, path, version: preview.version })}` : undefined} /> : preview?.url ? <ZoomableImage key={preview.url} src={preview.url} thumbnail={preview.direct ? `${preview.url}&thumb=1` : undefined} onUnavailable={preview.direct ? () => void load(0, undefined, true) : undefined} alt={preview.name} sessionId={previewContext?.session} details={fileDetails(preview.name, preview.total)} /> : preview?.text !== undefined ? dataFormat ? <StructuredPreview key={path} format={dataFormat} text={preview.text} partial={preview.total > 64 * 1024} /> : preview.html && (preview.htmlLarge || htmlMode === 'preview') ? <HtmlPreview html={preview.htmlLarge ? undefined : preview.text} name={preview.name} fragment={fragment} externalInteractive /> : preview.html && htmlMode === 'split' ? <div className="markdown-split"><pre>{preview.text}</pre><div className="markdown-split-preview"><HtmlPreview html={preview.text} name={preview.name} fragment={fragment} externalInteractive /></div></div> : supportsMarkdown && markdownMode === 'preview' ? markdownPreview : supportsMarkdown && markdownMode === 'split' ? <div className="markdown-split markdown-file-split"><pre>{preview.text}</pre>{markdownPreview}</div> : <pre>{preview.text}{preview.total > 64 * 1024 && !preview.html ? '\n[Preview limited to 64 KiB]' : ''}</pre> : loading ? <p role="status">Loading file...</p> : !notice ? <p>No preview available. Download to open this file.</p> : null}</FilePreviewDialog> : null;
  lastDialog.current = dialog;
  const [failedFigure, failFigure] = React.useState<string>();
  // The pane sizes the hosted dialog as a direct child, without the attachment's trigger wrapper.
  if (detached) return dialog;
  const showFigure = figure && inline && image && !!source && source !== failedFigure;
  const inlineContents = showFigure ? <InlineFigure session={context.session} src={source} alt={typeof children === 'string' && children !== 'Image' ? children : path.split('/').at(-1) ?? 'Image'} caption={typeof children === 'string' && children !== 'Image' && children !== path.split('/').at(-1) ? children : undefined} fail={() => failFigure(source)} /> : thumbnail ? <InlineThumbnail session={context.session} src={thumbnailSrc} alt={path.split('/').at(-1) ?? 'Image'} fail={() => failThumb(thumbSrc)}>{children}</InlineThumbnail> : children;
  return <span className="file-attachment" draggable={context.available && canDragFiles() || undefined} onDragStart={event => { if (event.currentTarget.contains(event.target as Node)) setFileDrag(event.dataTransfer, context.session, path); }}>{inline ? <span ref={node => { trigger.current = node; }} role="button" tabIndex={context.available ? 0 : -1} aria-disabled={!context.available || undefined} className={`file-link file-link-inline${showFigure ? ' file-link-figure' : thumbnail ? ' file-link-thumbnail' : ''}`} title={title} onClick={activate} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } }}>{inlineContents}</span> : <button ref={node => { trigger.current = node; }} type="button" className="file-link" disabled={!context.available} title={title} onClick={activate}>{children}</button>}{dialog && <PersistentFilePreview owner={previewOwner.current} dispose={clear}>{dialog}</PersistentFilePreview>}</span>;
}
