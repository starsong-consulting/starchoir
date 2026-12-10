import { createHash } from 'node:crypto';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { TreePage } from '../../protocol/src/tree.ts';
type TreeNode = ReturnType<ExtensionContext['sessionManager']['getTree']>[number];
type Entry = TreeNode['entry'];
function row(entry: Entry, node: TreeNode, depth: number): TreePage['nodes'][number] {
  const message = entry.type === 'message' ? entry.message : undefined;
  const text = message && (message.role === 'user' || message.role === 'assistant') ? typeof message.content === 'string' ? message.content : message.content.filter(part => part.type === 'text').map(part => part.text).join(' ') : '';
  return { id: entry.id, parent: entry.parentId, depth, type: message?.role ?? entry.type, ...(message && 'timestamp' in message && Number.isSafeInteger(message.timestamp) && message.timestamp >= 0 ? { messageAt: message.timestamp } : {}), at: entry.timestamp, label: (node.label ?? '').slice(0, 120), excerpt: text.replace(/\s+/g, ' ').slice(0, 200), forkable: message?.role === 'user' };
}
export function sessionTree(ctx: Pick<ExtensionContext, 'sessionManager'>, offset: number): TreePage {
  const roots = ctx.sessionManager.getTree(); const leaf = ctx.sessionManager.getLeafId();
  // Large branchy sessions exceed the node budget, so the current leaf path is walked first;
  // a snapshot without it cannot map any live message back to a node for rewind or branch.
  const byId = new Map<string, TreeNode>(); const pending = [...roots];
  while (pending.length) { const node = pending.pop()!; byId.set(node.entry.id, node); pending.push(...node.children); }
  const path: TreeNode[] = []; const seen = new Set<string>();
  for (let id: string | null = leaf; id && !seen.has(id); id = byId.get(id)?.entry.parentId ?? null) { const node = byId.get(id); if (!node) break; seen.add(id); path.push(node); }
  const pathTruncated = path.length > 2000;
  const nodes: TreePage['nodes'] = path.reverse().slice(-2000).map((node, depth) => row(node.entry, node, depth));
  const stack = roots.slice().reverse().map(node => ({ node, depth: 0 }));
  while (stack.length && nodes.length < 2000) {
    const { node, depth } = stack.pop()!;
    if (!seen.has(node.entry.id)) nodes.push(row(node.entry, node, depth));
    for (let i = node.children.length - 1; i >= 0 && stack.length < 2001; i--) stack.push({ node: node.children[i], depth: depth + 1 });
  }
  const revision = createHash('sha256').update(JSON.stringify({ leaf, nodes })).digest('hex');
  const page = { leaf, revision, offset, total: nodes.length, truncated: pathTruncated || stack.length > 0, nodes: nodes.slice(offset, offset + 40) };
  while (Buffer.byteLength(JSON.stringify(page)) > 24 * 1024 && page.nodes.length) page.nodes.pop();
  return page;
}
