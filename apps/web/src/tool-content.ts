import { contentRow, type ContentEntry, type ContentRow } from '../../../packages/protocol/src/index.ts';
import { withContentSlot } from './content-slot.ts';
async function request(path: string, signal: AbortSignal) {
  return withContentSlot(signal, async () => {
    const response = await fetch(path, { credentials: 'same-origin', signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
    if (!response.ok) throw new Error(response.status === 404 ? 'Tool details are no longer available.' : 'Could not load tool details. Try again.');
    return await response.json();
  });
}
export async function loadToolGroup(session: string, group: string, signal: AbortSignal): Promise<ContentEntry[]> {
  const result = await request(`/api/tool-group?session=${encodeURIComponent(session)}&group=${encodeURIComponent(group)}`, signal);
  if (!Array.isArray(result.rows) || result.rows.length > 500) throw new Error('Invalid tool group.');
  return result.rows.map((entry: ContentEntry) => {
    const row = contentRow.parse(entry.row);
    if (row.kind !== 'tool' || row.groupId || typeof entry.at !== 'number' || !Number.isFinite(entry.at)) throw new Error('Invalid tool group.');
    return { at: entry.at, row, ...(entry.history ? { history: true } : {}) };
  });
}
export async function loadToolDetail(session: string, id: string, signal: AbortSignal): Promise<Extract<ContentRow, { kind: 'tool' }>> {
  const result = await request(`/api/tool-detail?session=${encodeURIComponent(session)}&row=${encodeURIComponent(id)}`, signal);
  const row = contentRow.parse(result.row); if (row.kind !== 'tool' || row.id !== id || row.groupId) throw new Error('Invalid tool detail.');
  return row;
}
