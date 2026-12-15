import React, { useState } from 'react';
import { SessionAnchor } from './SessionNavigation.tsx';
import { Marked, type Token, type Tokens } from 'marked';
import { decodeHTML } from 'entities';
import { MathExpression } from './MathExpression.tsx';
import { MermaidDiagram } from './MermaidDiagram.tsx';
import { FileLink } from './FileAttachment.tsx';
import { FolderLink } from './FolderBrowser.tsx';
import { localFileReference } from './files.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { PreviewGroup } from './PreviewGroup.tsx';
import { parseSessionMentionAddress, type SessionMentionAddress } from './session-mentions.ts';
import { SessionMentionSource } from './SessionMentionInput.tsx';
import { sessionForAddress } from './session-link.ts';
import { setSessionDrag } from './thread-sidebar.ts';
import { finePointer } from './pointer.ts';
import { copyTextToClipboard } from './clipboard.ts';

interface MathToken { type: 'math'; raw: string; source: string; format: 'latex' | 'mathml'; display: boolean; }
const mathml = /^<(?:[\w.-]+:)?math\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?math\s*>/;
function mathToken(raw: string, source: string, display: boolean, format: MathToken['format'] = 'latex'): MathToken { return { type: 'math', raw, source, format, display }; }
const lexer = new Marked({ gfm: true, extensions: [
  { name: 'displayMath', level: 'block', start: source => source.search(/(?:^|\n) {0,3}(?:\$\$|\\\[|<(?:[\w.-]+:)?math\b)/), tokenizer(source) {
    const trimmed = source.replace(/^ {0,3}/, '');
    const match = trimmed.match(/^\$\$([\s\S]*?)\$\$[ \t]*(?:\n|$)/) ?? trimmed.match(/^\\\[([\s\S]*?)\\\][ \t]*(?:\n|$)/);
    if (match) return mathToken(source.slice(0, source.length - trimmed.length + match[0].length), match[1].trim(), true);
    const xml = trimmed.match(mathml);
    if (xml && /^(?:[ \t]*\n|[ \t]*$)/.test(trimmed.slice(xml[0].length))) return mathToken(source.slice(0, source.length - trimmed.length + xml[0].length), xml[0], true, 'mathml');
    return;
  } },
  { name: 'inlineMath', level: 'inline', start: source => source.search(/(?<!\\)\$|\\[([]|<(?:[\w.-]+:)?math\b/), tokenizer(source) {
    const xml = source.match(mathml); if (xml) return mathToken(xml[0], xml[0], false, 'mathml');
    const bracket = source.match(/^\\\(([\s\S]*?)\\\)/) ?? source.match(/^\\\[([\s\S]*?)\\\]/);
    if (bracket) return mathToken(bracket[0], bracket[1], bracket[0].startsWith('\\['));
    const double = source.match(/^\$\$([^\n]+?)\$\$/);
    if (double) return mathToken(double[0], double[1], true);
    const single = source.match(/^\$(?![\s$])(?!\d+(?:[.,]\d+)?[.,]?\s+[a-zA-Z]{2})((?:\\.|[^\\$\n])+?)(?<!\s)\$(?!\d)/);
    if (single) return mathToken(single[0], single[1], false);
    return;
  } },
] });
function safeUrl(value: string, literal = false) {
  const url = literal ? value : decodeHTML(value);
  return /^https?:\/\//i.test(url) && !/[\x00-\x20\x7f]/.test(url) ? url : undefined;
}
function documentFile(raw: string, documentPath?: string) {
  const file = localFileReference(raw);
  if (!file || !documentPath || /^(?:[A-Za-z]:)?\//.test(file.path)) return file;
  // Leave dot segments to the source machine's scoped file API.
  const base = /^[A-Za-z]:[\\/]/.test(documentPath) ? documentPath.replaceAll('\\', '/') : documentPath;
  return { ...file, path: base.slice(0, base.lastIndexOf('/') + 1) + file.path };
}
interface Budget { math: number; tokens: number; diagrams?: number; preview?: boolean; documentPath?: string; }
function CopyableCode({ text }: { text: string }) {
  const [status, setStatus] = useState<'ready' | 'copied' | 'failed'>('ready');
  React.useEffect(() => { if (status === 'ready') return; const timer = setTimeout(() => setStatus('ready'), 2000); return () => clearTimeout(timer); }, [status]);
  return <button type="button" className={`code-copy${status === 'copied' ? ' copied' : ''}`} title={status === 'copied' ? 'Copied' : status === 'failed' ? 'Copy failed' : 'Tap to copy'} aria-label={`${status === 'copied' ? 'Copied' : 'Copy'} code: ${text}`} onClick={() => {
    void copyTextToClipboard(text).then(() => setStatus('copied'), () => setStatus('failed'));
  }}><code>{text}</code></button>;
}
function CopyBlock({ text, quote = false }: { text: string; quote?: boolean }) {
  const [status, setStatus] = useState<'ready' | 'copied' | 'failed'>('ready');
  const current = React.useRef(text); current.current = text;
  const label = quote ? 'Copy quote as Markdown' : 'Copy code block';
  React.useEffect(() => { setStatus('ready'); }, [text]);
  React.useEffect(() => { if (status !== 'copied') return; const timer = setTimeout(() => setStatus('ready'), 2000); return () => clearTimeout(timer); }, [status]);
  return <><button type="button" data-markdown-control className={quote ? 'quote-block-copy' : 'code-block-copy'} aria-label={label} title={status === 'copied' ? 'Copied' : status === 'failed' ? 'Copy failed' : label} onClick={() => {
    void copyTextToClipboard(text).then(() => { if (current.current === text) setStatus('copied'); }, () => { if (current.current === text) setStatus('failed'); });
  }}><ActionIcon name={status === 'copied' ? 'copied' : quote ? 'markdown' : 'copy'} /></button>{status !== 'ready' && <span data-markdown-control className={status === 'copied' ? 'sr-only' : 'code-block-error'} role={status === 'copied' ? 'status' : 'alert'}>{status === 'copied' ? quote ? 'Quote copied as Markdown.' : 'Code block copied.' : quote ? 'Could not copy the quote.' : 'Could not copy. Select the code instead.'}</span>}</>;
}
export function SessionMentionLink({ raw, address, children }: React.PropsWithChildren<{ raw?: string; address: SessionMentionAddress }>) {
  const source = React.useContext(SessionMentionSource);
  const title = `Open session ${address.machine}/${address.localId}`;
  const href = `/?${new URLSearchParams({ conversation: raw ?? `starchoir-session:${address.machine}/${encodeURIComponent(address.localId)}` })}`;
  const attributes = { className: 'internal-ref session-mention', title };
  return <SessionAnchor {...attributes} href={href} draggable={source && finePointer() ? true : undefined} onDragStart={event => {
    // Resolve at drag time: Pi may have reloaded since the message was rendered.
    const session = source && sessionForAddress(address, source.sessions);
    if (session && finePointer()) setSessionDrag(event.dataTransfer, session.id);
  }}>{raw && <span aria-hidden="true">@</span>}{children}</SessionAnchor>;
}
function render(tokens: Token[], budget: Budget, depth = 0, inLink = false): React.ReactNode[] {
  return tokens.map((token, key) => {
    if (++budget.tokens > 4096 || depth > 32) return token.raw;
    const children = (linked = inLink) => render('tokens' in token ? token.tokens ?? [] : [], budget, depth + 1, linked);
    switch (token.type) {
      case 'space': case 'def': return null;
      case 'math': {
        const math = token as unknown as MathToken;
        return budget.math-- > 0 ? <MathExpression key={key} source={math.source} format={math.format} display={math.display} fallback={math.raw} /> : math.raw;
      }
      case 'paragraph': return <p key={key}>{children()}</p>;
      case 'heading': return React.createElement(`h${(token as Tokens.Heading).depth}`, { key }, children());
      case 'strong': return <strong key={key}>{children()}</strong>;
      case 'em': return <em key={key}>{children()}</em>;
      case 'del': return <del key={key}>{children()}</del>;
      case 'blockquote': return <blockquote className="copyable-quote" key={key}>{children()}<CopyBlock quote text={(token as Tokens.Blockquote).text.replace(/\n+$/, '')} /></blockquote>;
      case 'hr': return <hr key={key} />;
      case 'br': return <br key={key} />;
      case 'code': {
        const code = token as Tokens.Code;
        const fallback = <div className="code-block"><pre><code>{code.text}</code></pre><CopyBlock text={code.text} /></div>;
        const closedFence = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*\n {0,3}\1[ \t]*(?:\n|$)/.test(code.raw);
        if (code.lang?.trim().toLowerCase() === 'mermaid' && closedFence && code.text.length <= 8192 && (budget.diagrams ?? 0) > 0) {
          budget.diagrams!--;
          return <MermaidDiagram key={key} source={code.text} fallback={fallback} />;
        }
        return <React.Fragment key={key}>{fallback}</React.Fragment>;
      }
      case 'codespan': return inLink || budget.preview ? <code key={key}>{(token as Tokens.Codespan).text}</code> : <CopyableCode key={key} text={(token as Tokens.Codespan).text} />;
      // Only tokens become React nodes. Marked's generated HTML is never used.
      case 'html': return token.raw;
      case 'escape': return (token as Tokens.Escape).text;
      case 'text': return token.tokens ? <React.Fragment key={key}>{children()}</React.Fragment> : decodeHTML((token as Tokens.Text).text);
      case 'link': {
        if (budget.preview) return <React.Fragment key={key}>{children(true)}</React.Fragment>;
        const link = token as Tokens.Link; const href = safeUrl(link.href, link.autolink);
        const raw = decodeHTML(link.href);
        const address = parseSessionMentionAddress(raw);
        if (address) return <SessionMentionLink key={key} raw={raw} address={address}>{children(true)}</SessionMentionLink>;
        if (typeof window !== 'undefined' && (raw.startsWith('/s/') || raw.startsWith('/m/') || /^https?:\/\//i.test(raw) || raw.startsWith('#message-'))) {
          const url = URL.canParse(raw, window.location.href) ? new URL(raw, window.location.href) : undefined;
          if (url && url.origin === window.location.origin && (/^#message-[\w-]+$/.test(raw) || /^\/(?:s\/[^/]+|m\/[^/]+\/[^/]+)$/.test(url.pathname)) && (!url.hash || /^#message-[\w-]+$/.test(url.hash))) return <SessionAnchor className="internal-ref" key={key} href={raw.startsWith('#') ? raw : url.href} title={url.hash ? 'Open referenced message' : 'Open referenced session'}><span aria-hidden="true">{url.hash ? '↩' : '§'}</span> {children(true)}</SessionAnchor>;
        }
        const file = documentFile(raw, budget.documentPath);
        if (!href && file) return /[\\/]$/.test(file.path) ? <FolderLink key={key} path={file.path}>{children(true)}</FolderLink> : <FileLink key={key} path={file.path} fragment={file.fragment} inline>{children(true)}</FileLink>;
        return href ? <a key={key} href={href} title={link.title ? decodeHTML(link.title) : undefined} target="_blank" rel="noreferrer noopener">{children(true)}</a> : <React.Fragment key={key}>{children()}</React.Fragment>;
      }
      case 'image': {
        const image = token as Tokens.Image; const href = safeUrl(image.href); const alt = decodeHTML(image.text) || 'Image';
        if (budget.preview) return alt;
        // External images are links, not automatic requests to a model-supplied host.
        const file = documentFile(decodeHTML(image.href), budget.documentPath);
        if (!href && file) return <FileLink key={key} path={file.path} fragment={file.fragment} inline figure>{alt}</FileLink>;
        return href ? <a key={key} href={href} target="_blank" rel="noreferrer noopener">{alt}</a> : alt;
      }
      case 'list': {
        const list = token as Tokens.List;
        const items = list.items.map((item, index) => <li key={index}>{item.task && <input type="checkbox" disabled checked={!!item.checked} readOnly />}{render(item.tokens, budget, depth + 1)}</li>);
        return list.ordered ? <ol key={key} start={typeof list.start === 'number' ? list.start : undefined}>{items}</ol> : <ul key={key}>{items}</ul>;
      }
      case 'table': {
        const table = token as Tokens.Table;
        return <div className="table-wrap" key={key}><table><thead><tr>{table.header.map((cell, index) => <th key={index} style={{ textAlign: table.align[index] ?? undefined }}>{render(cell.tokens, budget, depth + 1)}</th>)}</tr></thead><tbody>{table.rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column} style={{ textAlign: table.align[column] ?? undefined }}>{render(cell.tokens, budget, depth + 1)}</td>)}</tr>)}</tbody></table></div>;
      }
      default: return token.raw;
    }
  });
}
// Updating Text.data resets DOM Range offsets even when React reuses the code/paragraph node.
// Keep a reader's anchor in that node when only the tail changes.
type SurfaceProps = React.PropsWithChildren;
class MarkdownSurface extends React.Component<SurfaceProps> {
  private root = React.createRef<HTMLDivElement>();
  getSnapshotBeforeUpdate() {
    const selection = this.root.current?.ownerDocument.getSelection();
    if (!selection || selection.isCollapsed || !(this.root.current?.contains(selection.anchorNode) || this.root.current?.contains(selection.focusNode))) return null;
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    return { selection, anchorNode, anchorOffset, focusNode, focusOffset };
  }
  componentDidUpdate(_props: SurfaceProps, _state: unknown, saved: ReturnType<MarkdownSurface['getSnapshotBeforeUpdate']>) {
    if (!saved) return;
    const { selection, anchorNode, anchorOffset, focusNode, focusOffset } = saved;
    if (anchorNode?.isConnected && focusNode?.isConnected && (selection.anchorOffset !== anchorOffset || selection.focusOffset !== focusOffset)) {
      const length = (node: Node) => node.nodeType === 3 ? node.nodeValue!.length : node.childNodes.length;
      selection.setBaseAndExtent(anchorNode, Math.min(anchorOffset, length(anchorNode)), focusNode, Math.min(focusOffset, length(focusNode)));
    }
  }
  render() { return <div ref={this.root} className="markdown">{this.props.children}</div>; }
}
/** Inline formatting without interactive elements, for a disclosure's summary line. */
export function InlineMarkdownPreview({ text }: { text: string }) {
  const line = text.replace(/^ {0,3}#{1,6}[\t ]+/, '');
  try { return <>{render(lexer.Lexer.lexInline(line, lexer.defaults), { math: 0, tokens: 0, preview: true })}</>; }
  catch { return <>{text}</>; }
}
/** One line of Markdown with links, code, math and inline images, for labels and titles. */
export function InlineMarkdown({ text }: { text: string }) {
  try { return <span className="markdown markdown-inline">{render(lexer.Lexer.lexInline(text, lexer.defaults), { math: 16, tokens: 0 })}</span>; }
  catch { return <>{text}</>; }
}
export const SafeMarkdown = React.memo(function SafeMarkdown({ text, documentPath }: { text: string; documentPath?: string }) {
  try { return <PreviewGroup><MarkdownSurface>{render(lexer.lexer(text), { math: 64, tokens: 0, diagrams: 8, documentPath })}</MarkdownSurface></PreviewGroup>; }
  catch { return <div className="markdown">{text}</div>; }
});
