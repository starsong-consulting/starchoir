export const scopePdfStyles = {
  postcssPlugin: 'scope-pdf-viewer',
  Once(root) {
    if (!root.source?.input.file?.replaceAll('\\', '/').endsWith('/pdfjs-dist/web/pdf_viewer.css')) return;
    root.walkRules(rule => {
      for (let parent = rule.parent; parent; parent = parent.parent) if (parent.type === 'atrule' && /keyframes$/i.test(parent.name)) return;
      rule.selectors = rule.selectors.map(selector => selector.includes(':root') ? selector.replaceAll(':root', '.pdf-viewer-wrap') : `:where(.pdf-viewer-wrap) ${selector}`);
    });
  },
};

export default { plugins: [scopePdfStyles] };
