import { acpHarness, nativeIdentity, supportsNativeSteer } from '../../../packages/protocol/src/native-harness.ts';
export const DELIVERY_MODE_KEY = 'starchoir-delivery-mode-v2';
export const MAX_DELIVERY_MODES = 500;
export type DeliveryModeValue = 'prompt' | 'steer' | 'follow_up';
export interface DeliveryModeScope { machine: string; localId: string; }
const modes: readonly DeliveryModeValue[] = ['prompt', 'steer', 'follow_up'];
const keyOf = (scope: DeliveryModeScope) => JSON.stringify([scope.machine, scope.localId]);
export function decodeDeliveryMode(raw: unknown): DeliveryModeValue {
  return typeof raw === 'string' && (modes as readonly string[]).includes(raw) ? raw as DeliveryModeValue : 'steer';
}
export class DeliveryModes {
  private entries = new Map<string, DeliveryModeValue>();
  private saved = '';
  constructor(private storage?: Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>) {
    try { storage?.removeItem?.('starchoir-delivery-mode-v1'); } catch { /* The old sticky preference is only discarded when storage is available. */ }
    try {
      const raw = storage?.getItem(DELIVERY_MODE_KEY);
      if (!raw || raw.length > 262_144) return;
      const rows: unknown = JSON.parse(raw);
      if (!Array.isArray(rows) || rows.length > MAX_DELIVERY_MODES) return;
      for (const row of rows) if (Array.isArray(row) && row.length === 3 && typeof row[0] === 'string' && row[0].length <= 128 && typeof row[1] === 'string' && row[1].length <= 128) this.entries.set(keyOf({ machine: row[0], localId: row[1] }), decodeDeliveryMode(row[2]));
    } catch { /* The default steer mode still applies. */ }
  }
  read(scope: DeliveryModeScope, fallback: DeliveryModeValue = 'steer'): DeliveryModeValue { return this.entries.get(keyOf(scope)) ?? fallback; }
  write(scope: DeliveryModeScope, mode: DeliveryModeValue) {
    const key = keyOf(scope); this.entries.delete(key); this.entries.set(key, mode);
    if (this.entries.size > MAX_DELIVERY_MODES) this.entries.delete(this.entries.keys().next().value!);
    this.persist();
  }
  forget(scope: DeliveryModeScope) { if (this.entries.delete(keyOf(scope))) this.persist(); }
  clear() { this.entries.clear(); this.saved = ''; try { this.storage?.removeItem?.(DELIVERY_MODE_KEY); } catch { /* In-memory entries are already cleared. */ } }
  private persist() {
    const value = JSON.stringify([...this.entries].map(([key, mode]) => [...JSON.parse(key) as [string, string], mode]));
    if (value === this.saved) return;
    try { this.storage?.setItem(DELIVERY_MODE_KEY, value); this.saved = value; } catch { /* The choice still applies in this tab. */ }
  }
}

/**
 * How a message in `mode` goes to a session: the mode it is sent with, whether a busy native harness takes it as its next turn,
 * and whether it can go now or wait in this tab.
 */
export function delivery(session: { localId: string; summary: { state: string; activeTurnId?: string; nativeQueue?: boolean } }, mode: DeliveryModeValue, sending: boolean, available: boolean) {
  const native = nativeIdentity(session.localId);
  // Even a legacy ACP bridge can receive a queued prompt later; keep it local until idle.
  const localNextTurn = !!native && session.summary.nativeQueue === true || acpHarness(native?.harness);
  // A steer with no running turn to steer goes out as a prompt instead of blocking the send.
  const sendMode: DeliveryModeValue = native && mode === 'steer' && !(supportsNativeSteer(native.harness) && session.summary.activeTurnId) ? 'prompt' : mode;
  const nativeReady = localNextTurn ? true : mode === 'prompt' && !sending && session.summary.state === 'idle';
  const ready = native ? available && nativeReady : !available || mode === 'steer' || !sending && !(mode === 'prompt' && session.summary.state !== 'idle');
  return { localNextTurn, sendMode, nativeReady, ready };
}
