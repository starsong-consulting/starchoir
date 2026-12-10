import React from 'react';
import { ActionIcon } from './ActionIcon.tsx';
import { copyTextToClipboard } from './clipboard.ts';
import { markdownFromNodes } from './rich-paste.ts';

function selectedMarkdown(rendered: HTMLElement | null) {
  const selection = rendered?.ownerDocument.getSelection();
  if (!rendered || !selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!rendered.contains(range.startContainer) || !rendered.contains(range.endContainer)) return;
  const contents = range.cloneContents();
  // cloneContents omits the common ancestor. A word selected inside a quote or bold span still needs those wrappers.
  const common = range.commonAncestorContainer;
  for (let parent = common.nodeType === 1 ? common as Element : common.parentElement; parent && parent !== rendered; parent = parent.parentElement) {
    const wrapper = parent.cloneNode(false) as Element;
    wrapper.append(contents); contents.append(wrapper);
  }
  for (const control of contents.querySelectorAll('[data-markdown-control], [aria-hidden=true]')) control.remove();
  return markdownFromNodes(contents, true);
}

export async function copyMessage(raw: string, rendered: HTMLElement | null, formatted: boolean, selection?: string) {
  if (!formatted) { await copyTextToClipboard(selection ?? raw); return selection === undefined ? 'Copied raw Markdown' : 'Copied Markdown selection'; }
  if (!navigator.clipboard) throw new Error('Clipboard unavailable. Select the message text to copy it.');
  const text = rendered?.innerText ?? rendered?.textContent ?? raw;
  if (rendered && typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
    const clone = rendered.cloneNode(true) as HTMLElement;
    for (const button of clone.querySelectorAll('button')) button.replaceWith(...button.childNodes);
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([clone.innerHTML], { type: 'text/html' }) })]);
    return 'Copied formatted text';
  }
  await navigator.clipboard.writeText(text); return 'Copied text without Markdown';
}
export function useMessageCopy(text: string, article: React.RefObject<HTMLElement | null>) {
  const [notice, setNotice] = React.useState(''); const [busy, setBusy] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const selection = React.useRef<string>(undefined);
  const rendered = () => article.current?.querySelector<HTMLElement>('.markdown') ?? null;
  function captureSelection() { selection.current = selectedMarkdown(rendered()); }
  React.useEffect(() => () => clearTimeout(timer.current), []);
  async function copy(formatted: boolean) {
    if (busy) return; setBusy(true); clearTimeout(timer.current);
    const source = rendered();
    const chosen = formatted ? undefined : selectedMarkdown(source) ?? selection.current;
    selection.current = undefined;
    try {
      setNotice(await copyMessage(text, source, formatted, chosen));
      clearTimeout(timer.current); timer.current = setTimeout(() => setNotice(''), 2500);
    } catch (error) { setNotice((error as Error).message || 'Copy failed. Select the message text to copy it.'); }
    finally { setBusy(false); }
  }
  return { notice, busy, copy, captureSelection };
}
export function CopyNotice({ notice }: { notice: string }) {
  return notice ? <span className={notice.startsWith('Copied') ? 'sr-only' : 'message-copy-error'} role={notice.startsWith('Copied') ? 'status' : 'alert'}>{notice}</span> : null;
}
export function MessageCopy({ text, article, disabled }: { disabled?: boolean; text: string; article: React.RefObject<HTMLElement | null> }) {
  const { notice, busy, copy, captureSelection } = useMessageCopy(text, article);
  const copiedRaw = notice === 'Copied raw Markdown' || notice === 'Copied Markdown selection'; const copiedFormatted = notice.startsWith('Copied') && !copiedRaw;
  return <><button type="button" className="message-icon" disabled={busy || disabled} aria-label="Copy raw Markdown" title={copiedRaw ? notice : 'Copy Markdown (selection or whole message)'} onPointerDown={captureSelection} onKeyDown={captureSelection} onClick={() => void copy(false)}><ActionIcon name={copiedRaw ? 'copied' : 'markdown'} /></button><button type="button" className="message-icon" disabled={busy || disabled} aria-label="Copy formatted text" title={copiedFormatted ? 'Copied formatted text' : 'Copy formatted text'} onClick={() => void copy(true)}><ActionIcon name={copiedFormatted ? 'copied' : 'copy'} /></button><CopyNotice notice={notice} /></>;
}
