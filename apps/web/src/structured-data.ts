import { printParseErrorCode, visit } from 'jsonc-parser';

import type { DataNode } from './config-tree.ts';

export const structuredFormat = (name: string) => /\.(csv|tsv|json|jsonl|ndjson|ya?ml|toml)$/i.exec(name)?.[1].toLowerCase();
export const RECORD_LIMIT = 500;
export function delimitedRows(text: string, separator: string, partial = false, limit = RECORD_LIMIT) {
  const rows: string[][] = []; let row: string[] = [], field = '', quoted = false, closed = false, pending = false;
  const finish = () => { row.push(field); rows.push(row); row = []; field = ''; pending = closed = false; };
  let quoteStart = 0;
  for (let i = text.startsWith('\uFEFF') ? 1 : 0; i < text.length; i++) {
    if (rows.length === limit) return { rows, truncated: true };
    const c = text[i]; pending = true;
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === separator) { row.push(field); field = ''; closed = false; }
    else if (c === '\r' || c === '\n') { if (c === '\r' && text[i + 1] === '\n') i++; finish(); }
    else if (c === '"' && !field && !closed) { quoted = true; quoteStart = i; }
    // TSV exports often include raw JSON, shell arguments or quoted labels as literal text.
    else if (separator === '\t') { field = closed ? text.slice(quoteStart, i + 1) : field + c; closed = false; }
    else if (closed || c === '"') return { rows, truncated: false, error: `Unexpected character in record ${rows.length + 1}.` };
    else field += c;
  }
  if (!partial && quoted) return { rows, truncated: false, error: `Unclosed quoted field in record ${rows.length + 1}.` };
  if (!partial && pending) finish();
  return { rows, truncated: partial };
}

export function looksLikeHeader(row: string[] = []) {
  const names = row.map(field => field.trim());
  return !!names.length && new Set(names).size === names.length && names.every(name => /^[\p{L}_]/u.test(name) && !/^(?:true|false|null)$/i.test(name));
}

export function prettyJson(source: string, lines = false, partial = false) {
  const nodes: DataNode[] = [];
  const records = lines ? source.split(/\r\n|\n|\r/) : [source];
  if (partial) records.pop(); // A byte-limited prefix need not end at a record boundary.
  for (const [index, raw] of records.entries()) {
    const text = index === 0 ? raw.replace(/^\uFEFF/, '') : raw;
    if (lines && !text.trim()) continue;
    try { JSON.parse(text); } catch (e) {
      const message = (e as Error).message;
      // Engine messages differ; the strict parser reports positions even without a native offset.
      let offset = Number(/\bposition (\d+)/i.exec(message)?.[1]);
      if (!Number.isFinite(offset)) {
        try { visit(text, { onError(code, at) { offset = at; throw Error(printParseErrorCode(code)); } }, { disallowComments: true, allowTrailingComma: false }); } catch { /* Stop at the first error. */ }
      }
      const before = text.slice(0, Number.isFinite(offset) ? offset : text.length).split(/\r\n|\r|\n/);
      return { nodes: [], error: `Invalid JSON at line ${index + before.length}, column ${before.at(-1)!.length + 1}: ${message}` };
    }
    // Format the source tokens rather than reserializing numbers, duplicate keys or escape sequences.
    const tokens = text.match(/"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:"]+/g) ?? [];
    const stack = [nodes]; let label = lines ? `Line ${index + 1}` : undefined;
    for (const [i, token] of tokens.entries()) {
      if (token === ']' || token === '}') { stack.pop(); continue; }
      if (token === ':' || token === ',') continue;
      if (tokens[i + 1] === ':') { label = token; continue; }
      const group = token === '[' || token === '{';
      const node: DataNode = group ? { text: token === '[' ? 'Array' : 'Object', children: [], label } : { text: token, tone: token.startsWith('"') ? 'string' : 'literal', label };
      stack.at(-1)!.push(node); label = undefined;
      if (node.children) stack.push(node.children);
    }
  }
  return { nodes, error: undefined };
}
