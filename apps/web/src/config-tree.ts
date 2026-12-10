import { parseAllDocuments, isMap, isSeq, isScalar, type Node } from 'yaml';
import { parse as parseToml } from 'smol-toml';

export interface DataNode { label?: string; text: string; tone?: 'string' | 'literal'; children?: DataNode[] }
export function configTree(format: string, text: string, partial: boolean): { nodes: DataNode[]; error?: string } {
  if (partial) return { nodes: [] };
  try {
    if (format === 'toml') {
      function node(value: unknown): DataNode {
        if (value instanceof Date) return { text: value.toISOString(), tone: 'literal' };
        if (!value || typeof value !== 'object') return { text: typeof value === 'string' ? JSON.stringify(value) : String(value), tone: typeof value === 'string' ? 'string' : 'literal' };
        return { text: Array.isArray(value) ? 'Array' : 'Table', children: Object.entries(value).map(([label, item]) => ({ ...node(item), label })) };
      }
      return { nodes: [node(parseToml(text, { integersAsBigInt: true }))] };
    }
    const docs = parseAllDocuments(text);
    function token(item: Node | null) { return item?.range ? text.slice(item.range[0], item.range[1]) : 'null'; }
    function node(item: Node | null): DataNode {
      if (isMap<Node | null, Node | null>(item)) return { text: 'Mapping', children: item.items.map(pair => ({ ...node(pair.value), label: token(pair.key) })) };
      if (isSeq<Node | null>(item)) return { text: 'Sequence', children: item.items.map(node) };
      // Read the syntax tree directly. Aliases stay references rather than expanding into cycles or large copies.
      return { text: token(item), tone: isScalar(item) && typeof item.value === 'string' ? 'string' : 'literal' };
    }
    return { nodes: docs.map((doc, i) => { if (doc.errors.length) throw doc.errors[0]; return { ...node(doc.contents), label: docs.length > 1 ? `Document ${i + 1}` : undefined }; }) };
  } catch (e) { return { nodes: [], error: `Invalid ${format === 'toml' ? 'TOML' : 'YAML'}: ${(e as Error).message}` }; }
}
