import React from 'react';
import { SafeMarkdown } from './SafeMarkdown.tsx';

export const MARKDOWN_FILE = /\.(?:md|markdown|mdown|mkd)$/i;

export function MarkdownFilePreview({ text, path, truncated, children }: React.PropsWithChildren<{ text: string; path?: string; truncated?: boolean }>) {
  return <article className="markdown-file-preview" aria-label="Markdown preview">
    <SafeMarkdown text={text} documentPath={path} />
    {truncated && <p className="markdown-file-note" role="status">Showing the first 64 KiB. Download the file to read the rest.</p>}
    {children}
  </article>;
}
