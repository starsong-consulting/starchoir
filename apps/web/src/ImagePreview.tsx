import React from 'react';
import { StructuredPreview } from './StructuredPreview.tsx';
import { structuredFormat } from './structured-data.ts';
import { FilePreviewDialog, PersistentFilePreview } from './FilePreviewDialog.tsx';
import { ZoomableImage } from './ZoomableImage.tsx';
import { HtmlPreview, HTML_PREVIEW_LIMIT } from './HtmlPreview.tsx';
import { FormatPreview, previewFormat } from './FormatPreview.tsx';
import { MediaPlayer } from './MediaPlayer.tsx';
import { fileDetails } from './preview-info.ts';
import { isTextPreview } from './text-preview.ts';
import { MARKDOWN_FILE, MarkdownFilePreview } from './MarkdownFilePreview.tsx';
import { playbackFormat } from '../../../packages/protocol/src/playback.ts';
import { imageBackgroundClass, imageBackgroundStyle, useImageBackground } from './image-background.ts';
import { copyImageToClipboard } from './clipboard.ts';
const images = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
function save(url: string, name: string) { const link = document.createElement('a'); link.href = url; link.download = name; link.click(); }
export function ImagePreview({ src, alt, name, className, sessionId }: { src: string; alt: string; name: string; className?: string; sessionId?: string }) {
  const [background] = useImageBackground(sessionId);
  const [open, setOpen] = React.useState(false); const [notice, setNotice] = React.useState(''); const trigger = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => { setOpen(false); setNotice(''); }, [src]);
  async function copyImage() {
    setNotice('');
    try { await copyImageToClipboard(src); setNotice('Image copied to clipboard.'); }
    catch (error) { setNotice((error as Error).message || 'Unable to copy image.'); }
  }
  return <><button ref={trigger} type="button" className="image-preview-trigger" aria-label={`Enlarge ${alt}`} onClick={() => setOpen(true)}><img className={`${className ?? ''}${imageBackgroundClass(background)}`} style={imageBackgroundStyle(background)} src={src} alt={alt} loading="lazy" /></button>{open && <PersistentFilePreview dispose={() => {}}><FilePreviewDialog label={name} fileName={name} busy={false} downloadable download={() => save(src, name)} copy={() => void copyImage()} copyLabel="Copy image" close={() => setOpen(false)} notice={notice} restoreFocus={trigger}><ZoomableImage key={src} src={src} alt={alt} sessionId={sessionId} /></FilePreviewDialog></PersistentFilePreview>}</>;
}
export function LocalFileDialog({ file, label, close }: { file: File; label: string; close: () => void }) {
  const [preview, setPreview] = React.useState<{ url: string; text?: string }>(); const [html, setHtml] = React.useState<string>(); const [htmlMode, setHtmlMode] = React.useState<'source' | 'preview' | 'split'>('source'); const [copyNotice, setCopyNotice] = React.useState(''); const currentFile = React.useRef(file); currentFile.current = file;
  const markdown = MARKDOWN_FILE.test(file.name), dataFormat = structuredFormat(file.name);
  const format = previewFormat(file.name); const media = playbackFormat(file.name);
  const [markdownMode, setMarkdownMode] = React.useState<'source' | 'preview' | 'split'>('preview');
  React.useEffect(() => {
    const url = URL.createObjectURL(file); let alive = true; setPreview({ url }); setHtml(undefined); setHtmlMode('source'); setMarkdownMode('preview'); setCopyNotice('');
    if (!images.has(file.type) && !format && !media) {
      const sample = file.slice(0, 64 * 1024, file.type);
      void isTextPreview(sample, sample.size < file.size).then(async isText => {
        if (!isText || !alive) return;
        const text = await sample.text();
        if (alive) setPreview({ url, text });
      }).catch(() => {});
    }
    return () => { alive = false; URL.revokeObjectURL(url); };
  }, [file]);
  const htmlFile = /\.html?$/i.test(file.name); const isHtml = htmlFile && file.size <= HTML_PREVIEW_LIMIT;
  async function selectHtmlMode(next: 'source' | 'preview' | 'split') {
    if (next === 'source') { setHtmlMode('source'); return; }
    if (html === undefined) { if (!window.confirm('Previewing this local HTML sends a temporary copy to the coordinator. Continue?')) return; try { const value = await file.text(); if (currentFile.current !== file) return; setHtml(value); } catch { return; } }
    setHtmlMode(next);
  }
  async function copyFile() {
    setCopyNotice('');
    try {
      if (images.has(file.type)) { await copyImageToClipboard(file); setCopyNotice('Image copied to clipboard.'); }
      else { if (!navigator.clipboard?.writeText) throw new Error('Unable to copy text.'); await navigator.clipboard.writeText(await file.text()); setCopyNotice('Text copied to clipboard.'); }
    } catch (error) { setCopyNotice((error as Error).message || 'Unable to copy to clipboard.'); }
  }
  const canCopy = !!preview && (images.has(file.type) || preview.text !== undefined);
  const markdownPreview = markdown && preview?.text !== undefined && <MarkdownFilePreview text={preview.text} truncated={file.size > 64 * 1024} />;
  return <FilePreviewDialog mediaKind={preview && media?.kind} label={`${label}: ${file.name}`} fileName={file.name} modified={file.lastModified || undefined} busy={!preview} downloadable={!!preview} download={() => { if (preview) save(preview.url, file.name); }} copy={canCopy ? () => void copyFile() : undefined} copyLabel={images.has(file.type) ? 'Copy image' : 'Copy file text'} viewMode={isHtml && preview ? { label: 'HTML view', mode: htmlMode, select: next => void selectHtmlMode(next) } : markdownPreview ? { label: 'Markdown view', mode: markdownMode, select: setMarkdownMode } : undefined} close={close} notice={copyNotice || (htmlFile && !isHtml ? 'HTML preview is limited to 1 MiB. Showing a source excerpt.' : '')}>{preview && media ? <MediaPlayer src={preview.url} format={media} name={file.name} /> : preview && format && file.size <= 16 * 1024 * 1024 ? <FormatPreview format={format} blob={file} name={file.name} /> : preview && images.has(file.type) ? <ZoomableImage key={preview.url} src={preview.url} alt={`${label}: ${file.name}`} details={fileDetails(file.name, file.size)} /> : htmlMode === 'preview' && html !== undefined ? <HtmlPreview html={html} name={file.name} /> : htmlMode === 'split' && html !== undefined ? <div className="markdown-split"><pre>{preview?.text ?? html}</pre><div className="markdown-split-preview"><HtmlPreview html={html} name={file.name} /></div></div> : dataFormat && preview?.text !== undefined ? <StructuredPreview key={file.name} format={dataFormat} text={preview.text} partial={file.size > 64 * 1024} /> : markdownPreview && markdownMode === 'preview' ? markdownPreview : markdownPreview && markdownMode === 'split' ? <div className="markdown-split markdown-file-split"><pre>{preview?.text}</pre>{markdownPreview}</div> : preview?.text !== undefined ? <pre>{preview.text}{file.size > 64 * 1024 ? '\n[Preview limited to 64 KiB]' : ''}</pre> : <p>Download this file to open it.</p>}</FilePreviewDialog>;
}
