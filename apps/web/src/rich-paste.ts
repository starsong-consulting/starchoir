// Template contents stay inert: no scripts, image loads, or live document insertion.
export function quotePaste(draft:string, caret:number, pasted:string):string|undefined {
  const line=draft.slice(0,caret).split('\n').pop() ?? '';
  const prefix=line.match(/^ {0,3}(?:>[ \t]?)+/)?.[0];
  if(!prefix || !/[\r\n]/.test(pasted))return undefined;
  return pasted.replace(/\r\n?|\n/g, '\n'+(prefix.endsWith('>') ? prefix+' ' : prefix));
}

export function clipboardMarkdown(html: string, doc: Document): string | undefined {
  if (!html || html.length > 512_000) return;
  const template = doc.createElement('template');
  template.innerHTML = html;
  return markdownFromNodes(template.content);
}

export function markdownFromNodes(root: ParentNode, selection = false): string | undefined {
  const render = (node: Node, depth = 0): string => {
    if (depth > 80) return '';
    if (node.nodeType === 3) {
      const text = node.textContent ?? '';
      return selection ? text.replace(/[\\`*_~[\]<>|]/g, '\\$&') : text.replace(/\s+/g, ' ');
    }
    if (node.nodeType !== 1) return '';
    const el = node as HTMLElement, tag = el.localName;
    if (el.hidden || /^(script|style|svg|iframe|object|template|head|noscript)$/.test(tag)) return '';
    const raw = el.textContent ?? '';
    if (tag === 'pre' || tag === 'code') {
      const fence = '`'.repeat(Math.max(tag === 'pre' ? 3 : 1, ...Array.from(raw.matchAll(/`+/g), m => m[0].length + 1).slice(0, 1000)));
      return tag === 'pre' ? `\n\n${fence}\n${raw.replace(/\n$/, '')}\n${fence}\n\n` : `${fence}${raw}${fence}`;
    }
    if (tag === 'br') return selection ? '  \n' : '\n';
    if (tag === 'img') return el.getAttribute('alt') ?? '';
    if (tag === 'ul' || tag === 'ol') {
      const start = Number(el.getAttribute('start') ?? 1);
      return '\n\n' + Array.from(el.children).filter(li => li.localName === 'li').map((li, i) => {
        const marker = tag === 'ol' ? `${start + i}. ` : '- ';
        return marker + render(li, depth + 1).trim().replace(/\n+/g, '\n' + ' '.repeat(marker.length));
      }).join('\n') + '\n\n';
    }
    const text = Array.from(el.childNodes, n => render(n, depth + 1)).join('');
    if (/^h[1-6]$/.test(tag)) return `\n\n${'#'.repeat(Number(tag[1]))} ${text.trim()}\n\n`;
    if (tag === 'blockquote') return '\n\n' + text.trim().replace(/\n{3,}/g, '\n\n').replace(/^(.*)$/gm, (_, line: string) => line ? `> ${line}` : '>') + '\n\n';
    if (tag === 'p' || tag === 'div' || tag === 'tr') return `\n\n${text.trim()}\n\n`;
    if (tag === 'td' || tag === 'th') return text + '\t';
    const href = el.getAttribute('href');
    if (tag === 'a' && href && /^(https?:\/\/|mailto:)/i.test(href) && !/[<>\s]/.test(href)) return `[${selection ? text : text.replace(/[[\]]/g, '\\$&')}](<${href}>)`;
    const bold = /^(b|strong)$/.test(tag) || /^(bold|[6-9]00)$/.test(el.style?.fontWeight ?? '');
    const italic = /^(i|em)$/.test(tag) || el.style?.fontStyle === 'italic';
    const mark = (bold ? '**' : '') + (italic ? '*' : '') || (/^(s|del|strike)$/.test(tag) ? '~~' : '');
    return mark && text.trim() ? text.replace(/^(\s*)([\s\S]*?)(\s*)$/, `$1${mark}$2${mark}$3`) : text;
  };
  return Array.from(root.childNodes, n => render(n)).join('').trim().replace(/\n{3,}/g, '\n\n') || undefined;
}
