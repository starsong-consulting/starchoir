import React from 'react';
import { IconButton } from './CommandControls.tsx';
import { FileContext, FileLink } from './FileAttachment.tsx';
import { localFile } from './files.ts';
import { LocalFilePreview } from './LocalFilePreview.tsx';
export function draftAttachments(text: string) {
  return [...text.matchAll(/\[([^\]\n]+)\]\(([^)\s]+)\)/g)].flatMap(match => {
    const path = localFile(match[2]);
    return path ? [{ name: match[1], path, start: match.index, end: match.index + match[0].length }] : [];
  });
}
export function DraftAttachments({ session, available, text, change, files = {} }: { session: string; available: boolean; text: string; change: (text: string) => void; files?: Record<string, File> }) {
  const attachments = draftAttachments(text);
  if (!attachments.length) return null;
  return <FileContext.Provider value={{ session, available }}><ul className="draft-attachments" aria-label="Message attachments">{attachments.map(item => <li key={`${item.start}/${item.path}`}><FileLink path={item.path}><LocalFilePreview file={files[item.path]} /><span>{item.name}</span><small>Preview</small></FileLink><IconButton icon="close" size="sm" label={`Remove attachment ${item.name}`} title="Remove from this message; unlinked uploads expire after 24 hours" onClick={() => change(text.slice(0, item.start) + text.slice(item.end))} /></li>)}</ul><small className="attachment-help">Removing an attachment detaches it from this message. Unlinked uploads expire after 24 hours.</small></FileContext.Provider>;
}
