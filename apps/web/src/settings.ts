import { sameConversation, steeringTarget, type SteeringTarget } from './steering.ts';
import type { Control, Summary } from '../../../packages/protocol/src/index.ts';

export const SETTING_COALESCE_MS = 2000;
/** Choosing a model or thinking level again is harmless, so an unclear outcome is retried until confirmed, backing off up to a minute. */
export const settingRetryDelay = (attempts: number) => Math.min(60_000, 2000 * 2 ** attempts);
export const SETTINGS_KEY = 'starchoir.pending-settings.v1';
/** Pending choices survive a reload as recovery state until the session reports them; an in-flight send is resent. */
export function loadSettings(storage: Pick<Storage, 'getItem'>): PendingSettings[] {
  try {
    const rows = JSON.parse(storage.getItem(SETTINGS_KEY) ?? '[]');
    if (!Array.isArray(rows)) return [];
    return rows.filter(row => row && typeof row.session === 'string' && typeof row.machine === 'string' && typeof row.localId === 'string' && (row.model || row.thinking))
      .map(({ flight: _flight, coalesceUntil: _coalesce, afterInventory: _after, retryAt: _retry, ...row }) => row as PendingSettings);
  } catch { return []; }
}
export function saveSettings(storage: Pick<Storage, 'setItem' | 'removeItem'>, queue: PendingSettings[]) {
  if (queue.length) storage.setItem(SETTINGS_KEY, JSON.stringify(queue)); else storage.removeItem(SETTINGS_KEY);
}
export interface SettingsTarget extends SteeringTarget { advancedControls?: boolean; modelWhileBusy?: boolean; thinkingControls?: boolean; thinkingWhileBusy?: boolean; summary: Pick<Summary, 'state' | 'pending' | 'model' | 'thinking'>; }
interface Choice { value: string; version: string; }
export interface PendingSettings { session: string; machine: string; localId: string; model?: Choice; thinking?: Choice; coalesceUntil?: number; afterInventory?: number; retryAt?: number; attempts?: number; flight?: { id: string; kind: 'model' | 'thinking'; choice: Choice; afterInventory: number; started: number; outcome?: string }; }
export function chooseSetting(queue: PendingSettings[], target: SettingsTarget, kind: 'model' | 'thinking', value: string, version: string, coalesceUntil?: number) {
  const old = queue.find(row => sameConversation(row, target));
  const next: PendingSettings = { ...old, session: old?.session ?? target.id, machine: target.machine, localId: target.localId, [kind]: { value, version }, attempts: undefined, retryAt: undefined };
  next.coalesceUntil = next.model && next.thinking ? undefined : coalesceUntil;
  return old ? queue.map(row => row === old ? next : row) : [...queue, next];
}
export function reconcileSettings(queue: PendingSettings[], sessions: SettingsTarget[], commands: { id: string; status: string }[], inventoryAt: number, now: number) {
  return queue.flatMap(row => {
    let next = { ...row }; const target = steeringTarget(row, sessions); const flight = row.flight;
    if (flight) {
      // Model selection is async: invocation acknowledgement alone cannot release thinking.
      const status = commands.find(command => command.id === flight.id)?.status ?? flight.outcome;
      if (status === 'invoked' && inventoryAt > flight.afterInventory && (flight.kind !== 'model' || target?.summary.model === flight.choice.value)) {
        if (next[flight.kind]?.version === flight.choice.version && !(flight.kind === 'thinking' && next.model)) delete next[flight.kind];
        delete next.flight; delete next.attempts; delete next.retryAt; next.afterInventory = inventoryAt;
      } else if (['rejected_busy', 'rejected_offline', 'rejected_scope', 'rejected_expired'].includes(status ?? '')) {
        delete next.flight; next.afterInventory = inventoryAt;
      } else if ((status && !['accepted', 'invoked'].includes(status)) || now - flight.started > 45_000) {
        const attempts = row.attempts ?? 0;
        delete next.flight; next.attempts = attempts + 1; next.retryAt = now + settingRetryDelay(attempts); next.afterInventory = inventoryAt; return [next];
      }
    }
    if (!next.flight && target) {
      if (next.model?.value === target.summary.model) delete next.model;
      if (!next.model && next.thinking?.value === target.summary.thinking) delete next.thinking;
    }
    return next.model || next.thinking || next.flight ? [next] : [];
  });
}
export function nextSetting(queue: PendingSettings[], sessions: SettingsTarget[], inventoryAt: number, now = Infinity, flush?: (row: PendingSettings) => boolean) {
  for (const row of queue) {
    if (row.flight || row.retryAt !== undefined && now < row.retryAt || row.afterInventory !== undefined && inventoryAt <= row.afterInventory) continue;
    if (row.coalesceUntil !== undefined && now < row.coalesceUntil && !flush?.(row)) continue;
    const target = steeringTarget(row, sessions);
    if (!target || !target.advancedControls) continue;
    const kind = row.model ? 'model' : 'thinking'; const choice = row[kind];
    if (!choice || kind === 'thinking' && !target.thinkingControls) continue;
    const whileBusy = kind === 'model' ? target.modelWhileBusy : target.thinkingWhileBusy;
    if (!whileBusy && (target.summary.state !== 'idle' || target.summary.pending)) continue;
    const slash = choice.value.indexOf('/');
    const control: Control = kind === 'thinking' ? { kind, level: choice.value as NonNullable<Summary['thinking']> } : { kind, provider: choice.value.slice(0, slash), modelId: choice.value.slice(slash + 1) };
    return { row, target, kind, choice, control } as const;
  }
}
