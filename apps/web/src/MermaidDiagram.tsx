import React from 'react';

export function MermaidDiagram({ source, fallback }: { source: string; fallback: React.ReactNode }) {
  const [rendered, setRendered] = React.useState<{ source: string; svg: string } | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    void import('pele/lazy').then(({ renderAsync }) => renderAsync(source, {
      links: false, images: false, limit: 8192, outputLimit: 262144, maxEdges: 100,
    })).then(({ svg }) => { if (!cancelled) setRendered({ source, svg }); }, () => {});
    return () => { cancelled = true; };
  }, [source]);
  return rendered?.source === source
    ? <img className="mermaid-diagram" alt="Mermaid diagram" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(rendered.svg)}`} />
    : <>{fallback}</>;
}
