import React from 'react';
import { StructuredPreview } from './StructuredPreview.tsx';
import { structuredFormat } from './structured-data.ts';
import { useVirtualizer } from '@tanstack/react-virtual';
import { playbackFormat } from '../../../packages/protocol/src/playback.ts';
import { CommandButton, Segmented } from './CommandControls.tsx';
import { FileContext, FileLink } from './FileAttachment.tsx';
import { PreviewTools } from './FilePreviewDialog.tsx';
import { FormatPreview, previewFormat, type PreviewFormat } from './FormatPreview.tsx';
import { HtmlPreview, HTML_PREVIEW_LIMIT } from './HtmlPreview.tsx';
import { MediaPlayer, type MediaEvents } from './MediaPlayer.tsx';
import type { VisualLink } from './AudioVisual.tsx';
import { MARKDOWN_FILE, MarkdownFilePreview } from './MarkdownFilePreview.tsx';
import { ZoomableImage } from './ZoomableImage.tsx';
import { readChunk, readFile } from './files.ts';
import { imageUrl } from './image-versions.ts';
import { baseName, type FileView } from './preview-layout.ts';

type Session = NonNullable<React.ContextType<typeof FileContext>>;
const FORMAT_BYTES = 16 * 1024 * 1024, IMAGE_BYTES = 4 * 1024 * 1024, TEXT_BYTES = 64 * 1024;
type Loaded =
  | { kind: 'media'; media: NonNullable<ReturnType<typeof playbackFormat>>; version: string; name: string }
  | { kind: 'image'; url: string; thumbnail?: string }
  | { kind: 'format'; format: PreviewFormat; blob: Blob; name: string; pdfUrl?: string }
  | { kind: 'html'; text?: string; name: string }
  | { kind: 'text'; start: TextStart; markdown: boolean }
  | { kind: 'data'; text: string; format: string; partial: boolean }
  | { kind: 'other' } | { kind: 'error'; message: string };

/** Loads a file the way its own preview window does, so a frame shows it with the same viewer. */
function useFrameFile(context: Session, path: string) {
  const [state, setState] = React.useState<Loaded>(); const [attempt, retry] = React.useReducer((count: number) => count + 1, 0);
  const { session, available, unavailableReason } = context; const large = !!context.largeFileReads;
  React.useEffect(() => {
    setState(undefined);
    if (!available) { setState({ kind: 'error', message: unavailableReason ?? 'The session is not connected.' }); return; }
    if (/\.(?:png|jpe?g|gif|webp)$/i.test(path)) { const url = imageUrl(session, path, null); setState({ kind: 'image', url, thumbnail: `${url}&thumb=1` }); return; }
    const controller = new AbortController(); const signal = controller.signal; let owned: string | undefined;
    const read = (limit: number, seed?: Parameters<typeof readFile>[4]) => readFile(session, path, limit, signal, seed, large);
    void (async (): Promise<Loaded> => {
      const probe = await read(16 * 1024); const info = probe.info;
      const name = info.name ?? path; const total = info.total ?? 0; const media = playbackFormat(name); const format = previewFormat(name);
      const whole = async (limit: number) => { const file = probe.truncated ? await read(limit, probe.seed) : probe; if (file.info.version !== info.version) throw new Error('File changed. Reopen it.'); return file; };
      if (media) return { kind: 'media', media, version: info.version!, name };
      if (format === 'pdf') return { kind: 'format', format, blob: new Blob(), name, pdfUrl: info.version ? `/api/pdf?${new URLSearchParams({ session, path, version: info.version })}` : undefined };
      if (format && total <= FORMAT_BYTES) return { kind: 'format', format, blob: (await whole(FORMAT_BYTES)).bytes, name };
      const dataFormat = structuredFormat(name);
      const legacyText = info.mime === 'application/octet-stream' && (dataFormat || /\.(?:srt|vtt)$/i.test(name)) && !new Uint8Array(await probe.bytes.slice(0, 4096).arrayBuffer()).includes(0);
      if (info.mime === 'text/plain' || legacyText) {
        if (dataFormat) { const file = await whole(TEXT_BYTES); return { kind: 'data', format: dataFormat, text: await file.bytes.text(), partial: file.truncated }; }
        if (/\.html?$/i.test(name)) return total > HTML_PREVIEW_LIMIT ? { kind: 'html', name } : { kind: 'html', name, text: await (await whole(HTML_PREVIEW_LIMIT)).bytes.text() };
        const file = await whole(TEXT_BYTES);
        return { kind: 'text', start: { bytes: new Uint8Array(await file.bytes.arrayBuffer()), version: info.version!, complete: !file.truncated }, markdown: MARKDOWN_FILE.test(name) };
      }
      if (info.mime?.startsWith('image/') && total <= IMAGE_BYTES) { owned = URL.createObjectURL((await whole(IMAGE_BYTES)).bytes); return { kind: 'image', url: owned }; }
      return { kind: 'other' };
    })().then(result => { if (!signal.aborted) setState(result); }, error => { if (!signal.aborted) setState({ kind: 'error', message: (error as Error).message || 'Could not load this file.' }); });
    return () => { controller.abort(); if (owned) URL.revokeObjectURL(owned); };
  }, [session, available, unavailableReason, large, path, attempt]);
  return [state, retry] as const;
}

interface TextStart { bytes: Uint8Array; version: string; complete: boolean }
/** A text file: the first part at once, the rest read in chunks when it is scrolled to or asked for. */
function useFileText(context: Session, path: string, start: TextStart) {
  const reader = React.useRef<{ decoder: TextDecoder; offset: number; busy: boolean; whole: boolean; signal?: AbortSignal }>(undefined);
  reader.current ??= { decoder: new TextDecoder(), offset: start.bytes.length, busy: false, whole: false };
  const [text, setText] = React.useState(() => reader.current!.decoder.decode(start.bytes, { stream: !start.complete }));
  const [complete, setComplete] = React.useState(start.complete), [error, setError] = React.useState('');
  React.useEffect(() => { const controller = new AbortController(); reader.current!.signal = controller.signal; return () => controller.abort(); }, []);
  const more = React.useCallback(async (whole = false) => {
    const state = reader.current!; state.whole ||= whole;
    if (state.busy || !state.signal) return;
    state.busy = true; setError('');
    try {
      for (;;) {
        const chunk = await readChunk(context.session, path, state.offset, start.version, state.signal, !!context.largeFileReads);
        state.offset += chunk.bytes.length;
        const piece = state.decoder.decode(chunk.bytes, { stream: !chunk.complete });
        setText(previous => previous + piece);
        if (chunk.complete) { setComplete(true); break; }
        if (!state.whole) break;
      }
    } catch (failure) { if (!state.signal.aborted) setError((failure as Error).message || 'Could not load the rest of this file.'); }
    finally { state.busy = false; }
  }, [context.session, context.largeFileReads, path, start.version]);
  return { text, complete, error, more };
}

/** Lines of text rendered only near the viewport of the frame body, which scrolls. Nearing the end loads the next chunk. */
function TextLines({ text, complete, more }: { text: string; complete: boolean; more: () => void }) {
  const block = React.useRef<HTMLPreElement>(null); const [margin, setMargin] = React.useState(0);
  const scroller = React.useCallback(() => block.current?.closest<HTMLElement>('.preview-frame-body') ?? null, []);
  React.useLayoutEffect(() => {
    const node = block.current, parent = scroller(); if (!node || !parent) return;
    setMargin(node.getBoundingClientRect().top - parent.getBoundingClientRect().top + parent.scrollTop);
  }, [scroller]);
  const lines = React.useMemo(() => text.split('\n'), [text]);
  const virtualizer = useVirtualizer({ count: lines.length, getScrollElement: scroller, estimateSize: () => 22, overscan: 40, scrollMargin: margin });
  const rows = virtualizer.getVirtualItems(); const last = rows.at(-1)?.index ?? -1;
  React.useEffect(() => { if (!complete && last >= lines.length - 200) more(); }, [complete, last, lines.length, more]);
  return <pre ref={block} className="frame-text" style={{ height: virtualizer.getTotalSize() }}>
    {rows.map(row => <span key={row.key} data-index={row.index} ref={virtualizer.measureElement} style={{ transform: `translateY(${row.start - margin}px)` }}>{lines[row.index] || ' '}</span>)}
  </pre>;
}

function TextFile({ path, start, markdown, view, choose }: { path: string; start: TextStart; markdown: boolean; view: FileView; choose: (view: FileView) => void }) {
  const context = React.useContext(FileContext)!; const { text, complete, error, more } = useFileText(context, path, start);
  const next = React.useCallback(() => { void more(); }, [more]);
  const status = error ? <FrameMessage path={path} retry={next}>{error}</FrameMessage> : !complete && <p role="status">Loading the rest of the file...</p>;
  // A file that fit in the first read renders whole; a larger one renders the lines near the viewport.
  const source = start.complete ? <pre>{text}</pre> : <div className="frame-text-block"><TextLines text={text} complete={complete || !!error} more={next} />{status}</div>;
  if (!markdown) return source;
  const rendered = <MarkdownFilePreview path={path} text={text}>{error ? status : !complete && <div className="markdown-file-note"><CommandButton size="sm" onClick={() => void more(true)}>Load the whole file</CommandButton></div>}</MarkdownFilePreview>;
  return <><PreviewTools><Segmented size="sm" label="Markdown view" value={view} onChange={choose} options={modes} /></PreviewTools>
    {view === 'source' ? source : view === 'split' ? <div className="markdown-split markdown-file-split">{source}{rendered}</div> : rendered}</>;
}

function FrameMessage({ path, retry, children }: React.PropsWithChildren<{ path: string; retry?: () => void }>) {
  // The file's own preview offers the folder approval and the download.
  return <div className="preview-frame-message"><p>{children}</p><FileLink path={path}>Open {baseName(path)}</FileLink>{retry && <CommandButton size="sm" onClick={retry}>Try again</CommandButton>}</div>;
}
const modes = [{ value: 'source', label: 'Source' }, { value: 'preview', label: 'Preview' }, { value: 'split', label: 'Both' }] as const;

/** A file in a frame, with the viewer its own preview window uses: zoomable image, PDF, HTML, Markdown, text, 3D and office formats, audio and video. */
// Memoized: resizing a layout re-renders its frames many times a second, and a viewer has nothing to redo for that.
export const FrameFile = React.memo(function FrameFile({ path, view = 'preview', onView, element, events, link }: { path: string; view?: FileView; onView?: (view: FileView) => void; element?: (media: HTMLMediaElement | null) => void; events?: MediaEvents; link?: VisualLink }) {
  const context = React.useContext(FileContext)!; const [state, retry] = useFrameFile(context, path); const [broken, setBroken] = React.useState(false);
  const [chosen, setChosen] = React.useState(view); React.useEffect(() => setChosen(view), [view]);
  const choose = (next: FileView) => { setChosen(next); onView?.(next); };
  if (!state) return <p role="status">Loading file...</p>;
  if (state.kind === 'error') return <FrameMessage path={path} retry={retry}>{state.message}</FrameMessage>;
  if (state.kind === 'media') return <MediaPlayer src={`/api/playback?${new URLSearchParams({ session: context.session, path, revision: state.version })}`} format={state.media} name={state.name} element={element} events={events} link={link} />;
  if (state.kind === 'image') return broken ? <FrameMessage path={path}>Could not display this image.</FrameMessage> : <ZoomableImage key={state.url} src={state.url} thumbnail={state.thumbnail} alt={baseName(path)} sessionId={context.session} onUnavailable={() => setBroken(true)} />;
  if (state.kind === 'format') return <FormatPreview format={state.format} blob={state.blob} name={state.name} sessionId={context.session} pdfUrl={state.pdfUrl} />;
  if (state.kind === 'html') {
    const page = <HtmlPreview html={state.text} name={state.name} interactiveHref={`/api/html-file?${new URLSearchParams({ session: context.session, path })}`} />;
    if (state.text === undefined) return page;
    return <><PreviewTools><Segmented size="sm" label="HTML view" value={chosen} onChange={choose} options={modes} /></PreviewTools>
      {chosen === 'source' ? <pre>{state.text}</pre> : chosen === 'split' ? <div className="markdown-split"><pre>{state.text}</pre><div className="markdown-split-preview">{page}</div></div> : page}</>;
  }
  if (state.kind === 'data') return <StructuredPreview key={path} format={state.format} text={state.text} partial={state.partial} view={chosen} choose={choose} />;
  if (state.kind === 'text') return <TextFile key={state.start.version} path={path} start={state.start} markdown={state.markdown} view={chosen} choose={choose} />;
  return <FrameMessage path={path}>No preview is available for this file type.</FrameMessage>;
});
