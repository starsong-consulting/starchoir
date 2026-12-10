import React from 'react';
import { FileContext, FileLink } from './FileAttachment.tsx';
import { FilePreviewDialog } from './FilePreviewDialog.tsx';
import { LocalFileDialog } from './ImagePreview.tsx';
import { FolderBrowser } from './FolderBrowser.tsx';
import { CompositeWindow } from './PreviewFrames.tsx';
import { parseLayout } from './preview-layout.ts';
import type { SavedPreview } from './workspace-memory.ts';

export function RestoredPreview({ preview, context, close }: { preview: SavedPreview; context?: React.ContextType<typeof FileContext>; close: () => void }) {
  const layout = React.useMemo(() => {
    if (preview.kind === 'layout') try { return parseLayout(preview.path, '/layout.starchoir-preview.json'); } catch { return; }
  }, [preview]);
  const [picked, setPicked] = React.useState<File>();
  if (preview.kind === 'attachment' || !context?.available) {
    if (picked) return <LocalFileDialog file={picked} label="Attachment" close={close} />;
    return <FilePreviewDialog sessionId={preview.session || undefined} reopen={preview} label={preview.kind === 'layout' ? 'Layout' : preview.path} busy={false} downloadable={false} download={() => {}} close={close} notice="">
      {preview.kind === 'attachment' ? <label>Reopen the original attachment or choose a local file to preview here. <input type="file" onChange={event => setPicked(event.target.files?.[0])} /></label> : <p role="status">Waiting for the source session to share files.</p>}
    </FilePreviewDialog>;
  }
  if (preview.kind === 'folder') return <FolderBrowser context={context} root={preview.path} close={close} />;
  if (preview.kind === 'layout') return layout ? <CompositeWindow context={context} layout={layout} close={close} /> : <p role="status">This saved preview layout is unavailable.</p>;
  return <FileContext.Provider value={context}><FileLink key={context.session} path={preview.path} fragment={preview.fragment} detached={{ navigation: { index: 0, total: 1 }, close }}>{preview.path}</FileLink></FileContext.Provider>;
}
