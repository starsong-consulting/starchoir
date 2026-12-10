import React from 'react';
import { createPortal } from 'react-dom';
import { PreviewFitContext, PreviewToolbarContext, PreviewTools } from './FilePreviewDialog.tsx';
import { PreviewStepper } from './PreviewStepper.tsx';
import { PreviewZoomControls, stepPreviewZoom, type ZoomDirection } from './PreviewZoomControls.tsx';
import { CommandButton, IconButton } from './CommandControls.tsx';

import { loadPdfModules, type PdfModuleLoader } from './pdf-modules.ts';
export type { PdfModuleLoader } from './pdf-modules.ts';
export function PdfViewer({ blob, name, url, load = loadPdfModules }: { blob: Blob; name: string; url?: string; load?: PdfModuleLoader }) {
  const container = React.useRef<HTMLDivElement>(null); const viewerNode = React.useRef<HTMLDivElement>(null);
  const viewer = React.useRef<import('pdfjs-dist/web/pdf_viewer.mjs').PDFViewer | null>(null);
  const bus = React.useRef<import('pdfjs-dist/web/pdf_viewer.mjs').EventBus | null>(null); const searched = React.useRef('');
  const toolbar = React.useContext(PreviewToolbarContext); const reportFit = React.useContext(PreviewFitContext);
  const [fitted, setFitted] = React.useState(true); React.useEffect(() => { reportFit?.(fitted); }, [fitted, reportFit]);
  const [attempt, setAttempt] = React.useState(0); const [generation, setGeneration] = React.useState(0);
  React.useEffect(() => { setAttempt(0); }, [blob, url]);
  const [page, setPage] = React.useState(1); const [total, setTotal] = React.useState(0); const [zoom, setZoom] = React.useState(1); const [query, setQuery] = React.useState(''); const [findStatus, setFindStatus] = React.useState(''); const [error, setError] = React.useState('');
  React.useEffect(() => {
    let disposed = false; let cleanup: (() => void) | undefined; let retryTimer: ReturnType<typeof setTimeout> | undefined; setPage(1); setTotal(0); setZoom(1); setQuery(''); setFindStatus(''); searched.current = ''; setError('');
    async function initialize() {
      const [pdfjs, worker, ui] = await load();
      if (disposed) return; pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      const source = url ? { url, disableStream: true, disableAutoFetch: true, rangeChunkSize: 256 * 1024 } : { data: new Uint8Array(await blob.arrayBuffer()) };
      if (disposed) return;
      const task = pdfjs.getDocument({ ...source, isEvalSupported: false, disableFontFace: false, standardFontDataUrl: '/assets/' });
      const lifetime = new AbortController(); cleanup = () => { lifetime.abort(); void task.destroy(); };
      const pdf = await task.promise; if (disposed) return;
      if (pdf.numPages > 10_000) throw new Error('PDF has too many pages to preview.');
      const events = new ui.EventBus(); const links = new ui.PDFLinkService({ eventBus: events, externalLinkTarget: ui.LinkTarget.BLANK, externalLinkRel: 'noopener noreferrer' });
      const addLink = links.addLinkAttributes.bind(links); links.addLinkAttributes = (link, href, newWindow) => { try { const parsed = new URL(href); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(); addLink(link, href, newWindow); } catch { link.removeAttribute('href'); } };
      const find = new ui.PDFFindController({ eventBus: events, linkService: links });
      const options = { container: container.current!, viewer: viewerNode.current!, eventBus: events, linkService: links, findController: find, maxCanvasPixels: 16_000_000, enableAutoLinking: false, abortSignal: lifetime.signal };
      const instance = new ui.PDFViewer(options);
      links.setViewer(instance); links.setDocument(pdf); find.setDocument(pdf); viewer.current = instance; bus.current = events;
      events.on('pagesinit', () => { if (!disposed) { instance.currentScaleValue = 'page-width'; setFitted(false); } });
      events.on('pagechanging', (event: { pageNumber: number }) => { if (!disposed) setPage(event.pageNumber); });
      events.on('scalechanging', (event: { scale: number }) => { if (!disposed && Number.isFinite(event.scale) && event.scale > 0) setZoom(event.scale); });
      events.on('updatefindmatchescount', (event: { matchesCount: { current: number; total: number } }) => { if (!disposed) setFindStatus(event.matchesCount.total ? `${event.matchesCount.current}/${event.matchesCount.total}` : 'No matches'); });
      setTotal(pdf.numPages); instance.setDocument(pdf);
      cleanup = () => { viewer.current = null; bus.current = null; instance.setDocument(null as never); lifetime.abort(); void task.destroy(); };
    }
    void initialize().catch(reason => { if (!disposed) {
      cleanup?.(); cleanup = undefined;
      const status = (reason as { status?: number })?.status;
      const transient = reason instanceof TypeError || reason instanceof Error && (reason.name === 'TimeoutError' || /timed?\s*out|network/i.test(reason.message)) || status === 408 || status === 429 || status === 409 || typeof status === 'number' && status >= 500;
      const retry = transient && attempt < 3; const delay = 2 ** attempt;
      setError(`${reason instanceof Error ? reason.message : 'Unable to preview this PDF.'} ${retry ? `Retrying in ${delay} ${delay === 1 ? 'second' : 'seconds'} (${attempt + 1}/3).` : 'Download it to open it.'}`);
      if (retry) retryTimer = setTimeout(() => { setAttempt(value => value + 1); setGeneration(value => value + 1); }, delay * 1000);
    } });
    return () => { disposed = true; clearTimeout(retryTimer); cleanup?.(); };
  }, [blob, url, load, generation]);
  function changeZoom(value: string) { if (viewer.current) { viewer.current.currentScaleValue = value; const numeric = Number(value); if (Number.isFinite(numeric) && numeric > 0) setZoom(numeric); } }
  function stepZoom(direction: ZoomDirection) { changeZoom(String(Math.max(.1, Math.min(4, stepPreviewZoom(zoom, direction))))); setFitted(false); }
  function goToPage(value: number) { if (viewer.current && Number.isInteger(value) && value >= 1 && value <= total) viewer.current.currentPageNumber = value; }
  function findText(value: string, again = false, backwards = false) { bus.current?.dispatch('find', { source: null, type: again ? 'again' : '', query: value, phraseSearch: true, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: backwards, matchDiacritics: false }); }
  const controls = total > 0 && <div className="pdf-controls"><PreviewZoomControls label="PDF zoom" scale={zoom} canOut={zoom > .1} canIn={zoom < 4} zoomOut={() => stepZoom(-1)} zoomIn={() => stepZoom(1)} fit={() => { changeZoom('page-fit'); setFitted(true); }} actual={() => { changeZoom('1'); setFitted(false); }} fitWidth={() => { changeZoom('page-width'); setFitted(false); }} />{total > 1 && <PreviewStepper label="PDF pages" item="page" index={page} total={total} previous={page > 1 ? () => goToPage(page - 1) : undefined} next={page < total ? () => goToPage(page + 1) : undefined} jump={goToPage} />}<form className="preview-controls" role="search" aria-label="Find in PDF" onSubmit={event => { event.preventDefault(); findText(query, query === searched.current); searched.current = query; }}><input className="command-field" aria-label="Find in PDF" value={query} onChange={event => { setQuery(event.target.value); setFindStatus(''); }} placeholder="Find" /><IconButton type="submit" icon="chevron-down" size="sm" disabled={!query} label="Next match" /><output className="preview-count" aria-live="polite">{findStatus}</output></form></div>;
  return <>{controls && (toolbar ? createPortal(controls, toolbar) : controls)}<div className="pdf-viewer-wrap"><div ref={container} className="pdf-viewer-container" aria-label="PDF preview" title={name} tabIndex={0}><div ref={viewerNode} className="pdfViewer" /></div></div>{error && <><p role="status">{error}</p><PreviewTools><CommandButton size="sm" onClick={() => { setAttempt(0); setGeneration(value => value + 1); }}>Try again</CommandButton></PreviewTools></>}</>;
}
