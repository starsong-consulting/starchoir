import type { ContentRow } from '../../../packages/protocol/src/index.ts';
import type { PeerResult } from '../../../packages/protocol/src/peers.ts';

type Entry = { at: number; row: ContentRow };
type SharedEntry = { at: number; row: Extract<ContentRow, { kind: 'message' }> & { role: 'user' | 'assistant' } };
export function sharedMessage(entry: Entry): entry is SharedEntry {
  const { row } = entry;
  return row.kind === 'message' && row.state === 'complete' && (row.role === 'user' || row.role === 'assistant');
}
export function transcript(rows: Entry[], before?: string): PeerResult {
  const messages: Extract<PeerResult, { kind: 'history' }>['messages'] = [];
  const shared = rows.filter(sharedMessage);
  const limit = Math.min(800, Math.floor(7000 / shared.length));
  for (const { row, at } of shared) {
    const text = row.text.slice(0, limit).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]/gu, '\uFFFD');
    messages.push({ id: row.id, at, role: row.role, text, truncated: row.truncated || text.length < row.text.length });
  }
  return { kind: 'history', messages, ...(before ? { before } : {}) };
}
export function hasSharedFile(rows: Entry[], path: string) {
  return rows.some(entry => {
    if (!sharedMessage(entry)) return false;
    const { text } = entry.row;
    for (const match of text.matchAll(/\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^\s)]+))\s*\)/g)) {
      try {
        let href = match[1] ?? match[2];
        if (/^file:/i.test(href)) { const url = new URL(href); if (url.hostname && url.hostname !== 'localhost') continue; href = url.pathname; }
        else if (/^(?:[a-z][a-z0-9+.-]*:(?![\\/])|[a-z][a-z0-9+.-]*:\/\/|\/\/|#)/i.test(href)) continue;
        else href = href.split('#', 1)[0];
        if (decodeURIComponent(href).replace(/^\/([A-Za-z]:[\\/])/, '$1') === path) return true;
      } catch { /* Invalid file links do not authorize reads. */ }
    }
    return false;
  });
}
