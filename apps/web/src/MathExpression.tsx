import React from 'react';

let katex: typeof import('katex').default | undefined;
let loading: Promise<void> | undefined;
function loadRenderer() {
  return loading ??= import('katex').then(module => { katex = module.default; }).catch(error => { loading = undefined; throw error; });
}

export const MAX_MATH_SOURCE = 8192;
const MATHML = 'http://www.w3.org/1998/Math/MathML';
const elements = new Set('math semantics annotation mrow mi mn mo mtext mspace ms mfrac msqrt mroot msub msup msubsup munder mover munderover mtable mtr mtd mstyle mpadded mphantom menclose mfenced mmultiscripts mprescripts none maligngroup malignmark'.split(' '));
const attributes = new Set('accent accentunder align bevelled columnalign columnlines columnspacing columnspan depth display displaystyle encoding fence form frame framespacing height largeop linethickness lspace mathbackground mathcolor mathsize mathvariant maxsize minsize movablelimits notation open close rowalign rowlines rowspacing rowspan rspace scriptlevel separator separators stretchy subscriptshift superscriptshift symmetric voffset width'.split(' '));
const dimensions = new Set('columnspacing depth framespacing height linethickness lspace mathsize maxsize minsize rowspacing rspace subscriptshift superscriptshift voffset width'.split(' '));

function safeAttribute(name: string, value: string) {
  if (!attributes.has(name) || value.length > 128) return false;
  if (name === 'mathcolor' || name === 'mathbackground') return /^(#[\da-f]{3,8}|[a-z]{1,24})$/i.test(value);
  if (name === 'encoding') return value === 'application/x-tex' || value === 'text/plain';
  if (name === 'columnspan' || name === 'rowspan' || name === 'scriptlevel') return /^[+-]?\d{1,2}$/.test(value);
  if (dimensions.has(name)) return value.split(/\s+/).every(part => {
    const size = part.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(em|ex|px|pt|pc|in|cm|mm|%)?$/);
    return !!size && Math.abs(Number(size[1])) <= 100;
  });
  return true;
}
function mathTree(source: string, format: 'latex' | 'mathml', display: boolean): React.ReactNode | undefined {
  if (source.length > MAX_MATH_SOURCE || /<\?|<!DOCTYPE|<!ENTITY/i.test(source) || format === 'latex' && !katex) return;
  try {
    let markup = format === 'latex' ? katex!.renderToString(source, { output: 'mathml', displayMode: display, trust: false, throwOnError: true, strict: 'ignore', maxExpand: 256, maxSize: 10, macros: {} }) : source;
    if (format === 'mathml') {
      const decoder = window.document.createElement('textarea');
      markup = markup.replace(/&[a-z][a-z0-9]+;/gi, entity => {
        // Only an entity token reaches the HTML decoder; numeric XML references cannot introduce markup.
        decoder.innerHTML = entity;
        return decoder.value === entity ? entity : Array.from(decoder.value).map(char => `&#x${char.codePointAt(0)!.toString(16)};`).join('');
      });
    }
    if (markup.length > 65_536) return;
    const document = new window.DOMParser().parseFromString(markup, 'application/xml');
    if (document.getElementsByTagName('parsererror').length) return;
    const root = format === 'latex' ? document.getElementsByTagNameNS(MATHML, 'math')[0] : document.documentElement;
    if (!root || root.localName !== 'math') return;
    let count = 0;
    const convert = (node: Node, depth: number): React.ReactNode => {
      if (++count > 512 || depth > 32) throw new Error('Math tree exceeds bounds');
      if (node.nodeType === 3 || node.nodeType === 4) return node.textContent;
      if (node.nodeType !== 1) return null;
      const element = node as Element;
      if (!elements.has(element.localName) || element.namespaceURI !== MATHML && element.namespaceURI !== null) throw new Error('Unsupported MathML element');
      const props: Record<string, string | number> = { key: count };
      for (const attribute of Array.from(element.attributes)) {
        if (!attribute.namespaceURI && safeAttribute(attribute.name, attribute.value)) props[attribute.name] = attribute.value;
      }
      if (element === root) { props.xmlns = MATHML; props.display = display || element.getAttribute('display') === 'block' ? 'block' : 'inline'; }
      // Annotation is inert text; HTML integration points, links and resource elements are not admitted.
      const children = element.localName === 'annotation' ? [element.textContent] : Array.from(element.childNodes).map(child => convert(child, depth + 1));
      return React.createElement(element.localName, props, ...children);
    };
    return convert(root, 0);
  } catch { return; }
}
export const MathExpression = React.memo(function MathExpression({ source, format = 'latex', display = false, fallback = source }: { source: string; format?: 'latex' | 'mathml'; display?: boolean; fallback?: string }) {
  const [status, setStatus] = React.useState<'loading' | 'ready' | 'failed'>(() => katex ? 'ready' : 'loading');
  React.useEffect(() => {
    if (format !== 'latex' || source.length > MAX_MATH_SOURCE) return;
    if (katex) { setStatus('ready'); return; }
    let alive = true;
    void loadRenderer().then(() => { if (alive) setStatus('ready'); }, () => { if (alive) setStatus('failed'); });
    return () => { alive = false; };
  }, [format, source]);
  const math = React.useMemo(() => mathTree(source, format, display), [source, format, display, status]);
  const waiting = format === 'latex' && !katex && status !== 'failed' && source.length <= MAX_MATH_SOURCE;
  return <span className={display ? 'math-display' : 'math-inline'}>{math ?? <span className={waiting ? 'math-loading' : 'math-fallback'} title={waiting ? 'Loading math renderer' : status === 'failed' ? 'Math renderer unavailable' : 'Unsupported, incomplete or oversized math'}>{fallback}</span>}</span>;
});
