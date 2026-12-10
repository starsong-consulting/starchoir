/** A local path (or file: URL) a markdown link points at, with its fragment; undefined for remote or unsafe targets. */
export function localFileReference(value: string) {
  let path: string; let fragment = '';
  try {
    if (/^file:/i.test(value)) {
      const url = new URL(value);
      if (url.hostname && url.hostname !== 'localhost') return undefined;
      value = url.pathname; fragment = url.hash.slice(1);
    } else {
      const index = value.indexOf('#');
      if (index >= 0) { fragment = value.slice(index + 1); value = value.slice(0, index); }
    }
    path = decodeURIComponent(value).replace(/^\/([A-Za-z]:[\\/])/, '$1');
  } catch { return undefined; }
  const drive = /^[A-Za-z]:[\\/]/.test(path);
  if (!path || path.length > 4096 || fragment.length > 4096 || /[\x00-\x1f\x7f]/.test(fragment) || (!drive && /^[A-Za-z][\w+.-]*:/.test(path)) || /^[\\/]{2}/.test(path) || /[\x00-\x1f\x7f]/.test(path)) return undefined;
  return { path: drive ? path.replace(/\\/g, '/') : path, fragment };
}

// Code is not a link, even when it looks like one. Archived text has its line breaks flattened, so fences are matched inline.
const CODE = /(`{3,}|~{3,})[\s\S]*?\1|`[^`\n]*`/g;
const LINK = /\[(?:[^\]\\\n]|\\.)*\]\(\s*(?:<([^>\n]+)>|([^\s)]+))/g;

/** Local files linked from markdown text, as absolute or drive paths. */
export function linkedFiles(text: string) {
  const paths = new Set<string>();
  for (const match of text.replace(CODE, '').matchAll(LINK)) {
    const path = localFileReference(match[1] ?? match[2])?.path;
    if (path && /^(?:[A-Za-z]:)?\//.test(path)) paths.add(path);
  }
  return [...paths];
}

/** The start of a message as one plain line: links reduced to their labels, markup and code blocks dropped. */
export function linkExcerpt(text: string, max = 96) {
  const plain = text.replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, ' ').replace(/!?\[((?:[^\]\\\n]|\\.)*)\]\(\s*(?:<[^>\n]*>|[^\s)]*)[^)\n]*\)/g, '$1').replace(/[*_`#>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}
