import React from 'react';
let thumbnailBytes = 0;
export function LocalFilePreview({ file }: { file?: File }) {
  const [preview, setPreview] = React.useState<{ url?: string; text?: string }>();
  React.useEffect(() => {
    setPreview(undefined); if (!file) return;
    let alive = true; let url: string | undefined;
    if (['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type) && file.size <= 4 * 1024 * 1024 && thumbnailBytes + file.size <= 16 * 1024 * 1024) {
      url = URL.createObjectURL(file); thumbnailBytes += file.size; setPreview({ url });
    } else if (file.type.startsWith('text/') || /\.(txt|md|json|csv|log|ts|js|py|yaml|yml)$/i.test(file.name)) {
      void file.slice(0, 2048).text().then(text => { if (alive) setPreview({ text }); }).catch(() => {});
    }
    return () => { alive = false; if (url) { URL.revokeObjectURL(url); thumbnailBytes -= file.size; } };
  }, [file]);
  return preview?.url ? <img className="attachment-thumbnail" src={preview.url} alt={file?.name ?? ''} /> : preview?.text !== undefined ? <pre className="attachment-text-preview">{preview.text}</pre> : <span className="attachment-file-icon" aria-hidden="true">▤</span>;
}
