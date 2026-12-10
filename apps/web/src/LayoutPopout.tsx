import React from 'react';
import { PreviewToolbarContext } from './FilePreviewDialog.tsx';
import { CompositePreview } from './PreviewFrames.tsx';
import { loadPopout } from './preview-store.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { PaneHeading } from './PaneHeading.tsx';

/** A preview layout in a browser window of its own, opened from "Open in a browser window". It shares the session cookie and the stored arrangement. */
export function LayoutPopout({ id }: { id: string }) {
  const [popout] = React.useState(() => loadPopout(id));
  const [toolbar, setToolbar] = React.useState<HTMLElement | null>(null);
  const context = React.useMemo(() => popout && { session: popout.session, available: true, ...popout.flags }, [popout]);
  const layout = React.useMemo(() => popout && { title: popout.title, root: popout.root, maximized: popout.maximized }, [popout]);
  const title = popout?.title ?? 'Preview layout';
  React.useEffect(() => { document.title = title; }, [title]);
  return <main className="file-preview layout-popout">
    <PaneHeading name={title} icon={<ActionIcon name="grid" />} />
    {popout && context && layout ? <>
      <div className="file-preview-body"><PreviewToolbarContext.Provider value={toolbar}><CompositePreview popout context={context} layout={layout} base={popout.base} file={popout.file} identity={popout.identity} source={popout.source} /></PreviewToolbarContext.Provider></div>
      <footer className="file-preview-footer" aria-label="Layout controls"><div className="preview-format-commands" ref={setToolbar} /></footer>
    </> : <p className="layout-popout-missing">This layout is no longer stored in this browser. Open it again from the conversation.</p>}
  </main>;
}
