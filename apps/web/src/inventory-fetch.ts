import { fetchJsonResponse, requestFailure } from './network.ts';
import { applyInventoryDelta, type InventoryDelta, type InventoryDocument } from '../../../packages/protocol/src/inventory-delta.ts';

export function inventoryPollDelay(failures: number, hidden: boolean) {
  return Math.max(hidden ? 15_000 : 2_000, Math.min(30_000, 2_000 * 2 ** Math.min(failures, 4)));
}

function confirmFreshness<T>(inventory: T, serverTime: number | undefined): T {
  if (!Number.isFinite(serverTime)) return inventory;
  const data = inventory as InventoryDocument;
  // The browser derives its coordinator clock offset from serverTime; a reused document must carry the current time.
  let sessions = data.sessions;
  for (let i=0; i<data.sessions.length; i++) {
    const row = data.sessions[i], meta = row.subagents as { status?: string; confirmedAt?: number } | undefined;
    if (meta?.status !== 'live' || meta.confirmedAt === serverTime) continue;
    if (sessions === data.sessions) sessions = sessions.slice();
    sessions[i] = { ...row, subagents: { ...meta, confirmedAt: serverTime } };
  }
  return { ...data, serverTime, sessions } as T;
}

export async function fetchInventory<T>(cached: { etag: string; inventory: T } | undefined, signal: AbortSignal): Promise<{ inventory?: T; etag?: string; serverTime?: number; build?: string }> {
  const { response, value } = await fetchJsonResponse<(T & { status?: string }) | InventoryDelta>('/api/inventory', { credentials: 'same-origin', headers: { 'X-Pi-Inventory-Delta': '2', ...(cached ? { 'If-None-Match': cached.etag } : {}) } }, signal);
  const rawTime = response.headers.get('X-Server-Time'); const serverTime = rawTime === null ? undefined : Number(rawTime);
  const freshness = response.headers.get('X-Pi-Inventory-Freshness') === '1';
  const build = response.headers.get('X-Starchoir-Build') ?? undefined;
  if (response.status === 304 && cached) return { ...(freshness ? { inventory: confirmFreshness(cached.inventory, serverTime) } : {}), etag: response.headers.get('ETag') ?? cached.etag, ...(Number.isFinite(serverTime) ? { serverTime } : {}), ...(build ? { build } : {}) };
  if (!response.ok) throw Object.assign(new Error(requestFailure(response.status, value)), { status: response.status });
  let inventory: T;
  if (['1', '2'].includes(response.headers.get('X-Pi-Inventory-Delta') ?? '')) {
    try { if (!cached) throw new Error(); inventory = applyInventoryDelta(cached.inventory as InventoryDocument, value as InventoryDelta, cached.etag, serverTime) as T; }
    catch { throw Object.assign(new Error('Invalid inventory delta'), { resetInventory: true }); }
  } else inventory = value as T;
  return { inventory: freshness ? confirmFreshness(inventory, serverTime) : inventory, etag: response.headers.get('ETag') ?? undefined, ...(Number.isFinite(serverTime) ? { serverTime } : {}), ...(build ? { build } : {}) };
}
