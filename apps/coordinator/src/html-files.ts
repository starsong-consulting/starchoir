import { randomUUID } from 'node:crypto';
import { posix, win32 } from 'node:path';
import { RewritingStream } from 'parse5-html-rewriting-stream';
import { tokenizer, TokenType } from '@csstools/css-tokenizer';
import type { FileResult } from '../../../packages/protocol/src/files.ts';

export const DOC = '/api/html-doc/';
export const ASSET = '/api/html-asset/';
export const MAX_STYLESHEET = 1024 * 1024;
const types = {
  css: ['style', 'text/css; charset=utf-8'],
  png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'],
  gif: ['image', 'image/gif'], webp: ['image', 'image/webp'],
  woff: ['font', 'font/woff'], woff2: ['font', 'font/woff2'], otf: ['font', 'font/otf'], ttf: ['font', 'font/ttf'],
} as const;
function assetType(path: string) {
  const ext = posix.extname(path).slice(1).toLowerCase();
  return Object.hasOwn(types, ext) ? types[ext as keyof typeof types] : undefined;
}

export function documentPath(session: string, cwd: string, path: string) {
  const windows = /^[A-Za-z]:[/\\]/;
  path = path.replace(/^\/([A-Za-z]:[/\\])/, '$1');
  if (!posix.isAbsolute(cwd) && !windows.test(cwd)) throw new Error('Invalid host directory');
  const absolute = windows.test(path) || windows.test(cwd) && !path.startsWith('/') ? '/' + win32.resolve(cwd, path).replaceAll('\\', '/') : posix.resolve(cwd, path);
  return DOC + encodeURIComponent(session) + absolute.split('/').map(encodeURIComponent).join('/');
}

export function splitFileUrl(path: string, prefix: string) {
  const routed = path.split('?', 1)[0].slice(prefix.length);
  const slash = routed.indexOf('/');
  if (slash < 1) throw new Error('Invalid file URL');
  return { key: decodeURIComponent(routed.slice(0, slash)), tail: routed.slice(slash + 1) };
}

// Split before decoding. Never let a decoded separator, alternate drive or URL
// authority change which path the owning host is asked to authorize.
export function resourcePath(tail: string) {
  const parts = tail.split('/').map(part => decodeURIComponent(part));
  if (!parts.length || parts.some((part, i) => !part || part === '.' || part === '..' || /[/\\\x00-\x1f\x7f]/.test(part) || part.includes(':') && !(i === 0 && /^[a-z]:$/i.test(part)))) throw new Error('Invalid file URL');
  return '/' + parts.join('/');
}

export class AssetScope {
  readonly id = randomUUID();
  readonly expires = Date.now() + 120_000;
  readonly prefix = ASSET + this.id + '/';
  private readonly paths = new Set<string>();
  constructor(readonly owner: string, readonly session: string, readonly runtime: string, readonly origin: string) {}
  type(path: string) { return this.paths.has(path) ? assetType(path) : undefined; }
  private reference(value: string, base: URL, destination?: string) {
    if (!value || value.length > 4096 || /^[\s/\\#?]|^[a-z][a-z\d+.-]*:/i.test(value) || value.includes('\\')) return;
    const url = URL.parse(value, base);
    if (!url || url.origin !== this.origin || !url.pathname.startsWith(this.prefix)) return;
    try {
      const path = resourcePath(url.pathname.slice(this.prefix.length)); const type = assetType(path);
      if (!type || destination && type[0] !== destination || this.paths.size >= 512 && !this.paths.has(path)) return;
      this.paths.add(path); return url.pathname + url.search + url.hash;
    } catch { return; }
  }
  document(tail: string) {
    const base = new URL(this.prefix + tail, this.origin);
    const stream = new class extends RewritingStream {
      override onEof() { super.onEof(); flush(); }
    }();
    let inline: string | undefined;
    const flush = () => {
      if (inline !== undefined) stream.emitRaw(this.css(inline, base, true));
      inline = undefined;
    };
    stream.on('text', (_, raw) => {
      if (inline === undefined) stream.emitRaw(raw);
      else if (inline.length + raw.length <= MAX_STYLESHEET) inline += raw;
      else { stream.emitRaw(inline); stream.emitRaw(raw); inline = undefined; }
    });
    stream.on('endTag', (_, raw) => { flush(); stream.emitRaw(raw); });
    stream.on('startTag', (tag, raw) => {
      const attr = (name: string) => tag.attrs.find(a => a.name === name);
      const style = tag.tagName === 'link' && attr('rel')?.value.toLowerCase().split(/\s+/).includes('stylesheet');
      const ref = style ? attr('href') : tag.tagName === 'img' ? attr('src') : undefined;
      const url = ref && this.reference(ref.value, base, style ? 'style' : 'image');
      if (ref && url) ref.value = url;
      const styleAttr = attr('style');
      const css = styleAttr && styleAttr.value.length <= MAX_STYLESHEET ? this.css(styleAttr.value, base, true) : undefined;
      if (url || css !== undefined && css !== styleAttr!.value) {
        if (styleAttr && css !== undefined) styleAttr.value = css;
        stream.emitStartTag(tag);
      } else stream.emitRaw(raw);
      if (tag.tagName === 'style') inline = '';
    });
    return stream;
  }
  stylesheet(tail: string, bytes: Buffer) {
    const base = new URL(this.prefix + tail, this.origin);
    this.css(bytes.toString('utf8'), base, false);
  }
  private css(text: string, base: URL, rewrite: boolean) {
    const tokens = tokenizer({ css: text }); let quoted = false; let output = ''; let start = 0;
    while (!tokens.endOfFile()) {
      const token = tokens.nextToken();
      if (token[0] === TokenType.Comment || token[0] === TokenType.Whitespace) continue;
      if (token[0] === TokenType.URL || quoted && token[0] === TokenType.String) {
        const url = this.reference(token[4].value, base);
        if (rewrite && url) {
          const value = JSON.stringify(url); output += text.slice(start, token[2]) + (token[0] === TokenType.URL ? `url(${value})` : value);
          start = token[3] + 1;
        }
      }
      quoted = token[0] === TokenType.Function && token[4].value.toLowerCase() === 'url' || token[0] === TokenType.AtKeyword && token[4].value.toLowerCase() === 'import';
    }
    return start ? output + text.slice(start) : text;
  }
  get csp() {
    const assets = this.origin + this.prefix;
    return `sandbox allow-scripts allow-modals allow-downloads; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline' ${assets}; img-src data: blob: ${assets}; font-src data: ${assets}; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  }
}

export function passiveMime(path: string, head: Buffer, file: FileResult) {
  const type = assetType(path);
  if (!type) return;
  const [dest, mime] = type;
  if (dest === 'style' && file.mime === 'text/plain' || dest === 'image' && file.mime === mime) return mime;
  const magic = head.subarray(0, 4).toString('latin1');
  if (mime === 'font/woff2' && magic === 'wOF2' || mime === 'font/woff' && magic === 'wOFF' || mime === 'font/ttf' && magic === '\x00\x01\x00\x00' || mime === 'font/otf' && magic === 'OTTO') return mime;
}
