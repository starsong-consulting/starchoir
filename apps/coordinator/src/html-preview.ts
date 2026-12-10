import { randomUUID } from 'node:crypto';
import { parse, serialize, type DefaultTreeAdapterTypes as Tree } from 'parse5';
import { HTML_PREVIEW_BYTES } from '../../../packages/protocol/src/html-preview.ts';
export { HTML_PREVIEW_BYTES } from '../../../packages/protocol/src/html-preview.ts';
export const HTML_PREVIEW_CSP = "sandbox; default-src 'none'; script-src 'none'; connect-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
export const HTML_INTERACTIVE_CSP = "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads; default-src http: https: data: blob:; script-src http: https: data: blob: 'unsafe-inline' 'unsafe-eval'; style-src http: https: data: blob: 'unsafe-inline'; connect-src http: https: ws: wss:; base-uri http: https:; form-action http: https:; frame-ancestors 'none'";
export type HtmlPreviewMode = 'static' | 'interactive';
const tags = new Set('html head body title style div span p br hr h1 h2 h3 h4 h5 h6 header footer main nav section article aside address blockquote pre code samp kbd var strong b em i u s del ins mark small sub sup abbr dfn q cite time data ul ol li dl dt dd table caption colgroup col thead tbody tfoot tr th td figure figcaption img a form label input button select option optgroup details summary fieldset legend progress meter'.split(' '));
const attrs = new Set('id class title lang dir role style width height colspan rowspan scope alt type value checked selected open start reversed min max step for datetime'.split(' '));
const disabled = new Set(['input', 'button', 'select', 'option', 'optgroup', 'fieldset']);
const image = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]*={0,2}$/i;

export function sanitizeHtmlPreview(input: string): string {
  if (Buffer.byteLength(input, 'utf8') > HTML_PREVIEW_BYTES) throw new Error('HTML preview too large');
  let markup = 0; for (let i = 0; i < input.length; i++) if (input.charCodeAt(i) === 60 && ++markup > 20_000) throw new Error('HTML preview too complex');
  const document = parse(input); const stack: { node: Tree.ParentNode; depth: number }[] = [{ node: document, depth: 0 }]; let count = 0;
  while (stack.length) {
    const { node, depth } = stack.pop()!; if (depth > 100) throw new Error('HTML preview too deep');
    node.childNodes = node.childNodes.filter(child => {
      if (++count > 20_000) throw new Error('HTML preview too complex');
      if (child.nodeName === '#text') return true;
      if (!('tagName' in child) || child.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !tags.has(child.tagName)) return false;
      child.attrs = child.attrs.filter(attr => !attr.namespace && (attrs.has(attr.name) || attr.name.startsWith('aria-') || child.tagName === 'img' && attr.name === 'src' && image.test(attr.value)));
      if (disabled.has(child.tagName) && !child.attrs.some(attr => attr.name === 'disabled')) child.attrs.push({ name: 'disabled', value: '' });
      stack.push({ node: child, depth: depth + 1 }); return true;
    });
  }
  const output = '<!doctype html>' + serialize(document); if (Buffer.byteLength(output, 'utf8') > HTML_PREVIEW_BYTES) throw new Error('HTML preview too large'); return output;
}
interface DocumentEntry { owner: string; html: string; mode: HtmlPreviewMode; timer: ReturnType<typeof setTimeout>; }
export class HtmlPreviews {
  private docs = new Map<string, DocumentEntry>(); private stopped = false;
  create(owner: string, input: string, mode: HtmlPreviewMode = 'static') {
    if (this.stopped || this.docs.size >= 8) throw new Error('HTML preview unavailable');
    if (Buffer.byteLength(input, 'utf8') > HTML_PREVIEW_BYTES) throw new Error('HTML preview too large');
    const html = mode === 'interactive' ? input : sanitizeHtmlPreview(input); const id = randomUUID(); const timer = setTimeout(() => this.remove(id), 120_000); timer.unref(); this.docs.set(id, { owner, html, mode, timer }); return id;
  }
  get(owner: string, id: string) { return this.document(owner, id)?.html; }
  document(owner: string, id: string) { const entry = this.docs.get(id); return entry?.owner === owner ? { html: entry.html, mode: entry.mode } : undefined; }
  delete(owner: string, id: string) { if (this.docs.get(id)?.owner === owner) this.remove(id); }
  revoke(owner: string) { for (const [id, entry] of this.docs) if (entry.owner === owner) this.remove(id); }
  close() { this.stopped = true; for (const id of this.docs.keys()) this.remove(id); }
  private remove(id: string) { const entry = this.docs.get(id); if (entry) { clearTimeout(entry.timer); this.docs.delete(id); } }
}
