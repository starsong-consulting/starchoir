import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

test('Mermaid diagrams render lazily as inert images and incomplete or invalid blocks remain code', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const saved = { window: globalThis.window, document: globalThis.document, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
  const React = await import('react');
  const { render, waitFor, cleanup } = await import('@testing-library/react');
  const { SafeMarkdown } = await import('../apps/web/src/SafeMarkdown.tsx');
  try {
    const ui = render(React.createElement(SafeMarkdown, { text: '```mermaid\nflowchart LR\nA --> B\n```' }));
    const image = await waitFor(() => ui.getByRole('img', { name: 'Mermaid diagram' }));
    assert.match(image.getAttribute('src')!, /^data:image\/svg\+xml/);
    assert.equal(ui.container.querySelector('svg'), null);
    ui.rerender(React.createElement(SafeMarkdown, { text: '```mermaid\nflowchart LR\nA --> B\nclick A "https://example.invalid/track"\n```' }));
    const safeImage = await waitFor(() => ui.getByRole('img', { name: 'Mermaid diagram' }));
    const svg = decodeURIComponent(safeImage.getAttribute('src')!.split(',')[1]);
    assert.doesNotMatch(svg, /example\.invalid|<a\b|<image\b/i);
    ui.rerender(React.createElement(SafeMarkdown, { text: '```mermaid\nflowchart LR\nA -->' }));
    assert.equal(ui.queryByRole('img'), null);
    assert.match(ui.container.textContent!, /A -->/);
    ui.rerender(React.createElement(SafeMarkdown, { text: '```mermaid\nnot a diagram\n```' }));
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(ui.queryByRole('img'), null);
    assert.match(ui.container.textContent!, /not a diagram/);
    ui.rerender(React.createElement(SafeMarkdown, { text: `\`\`\`mermaid\nflowchart LR\n${'A'.repeat(8193)}\n\`\`\`` }));
    assert.equal(ui.queryByRole('img'), null);
    assert.ok(ui.container.querySelector('pre'));
  } finally {
    cleanup(); Object.assign(globalThis, { window: saved.window, document: saved.document });
    if (saved.navigator) Object.defineProperty(globalThis, 'navigator', saved.navigator); else Reflect.deleteProperty(globalThis, 'navigator');
    dom.window.close();
  }
});
