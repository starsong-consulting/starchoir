import { fitsHumanBatch } from '../../../packages/protocol/src/human-input.ts';
import { MAX_FRAME } from '../../../packages/protocol/src/index.ts';
import { acpHarness, nativeIdentity, supportsNativeSteer } from '../../../packages/protocol/src/native-harness.ts';
import type { UploadAttachment } from './upload-draft.ts';
export interface SteeringTarget { id: string; machine: string; localId: string; controllable: boolean; summary?: { state: string; pending: boolean; activeTurnId?: string }; }
export interface QueuedSteering {
  id: string;
  session: string;
  machine: string;
  localId: string;
  text: string;
  mode?: 'prompt' | 'steer' | 'follow_up';
  state: 'queued' | 'sending' | 'uncertain';
  expectedTurnId?: string;
  batchBoundary?: string;
  afterInventory?: number;
  retryAt?: number;
  retryOf?: string;
  created?: number;
  uploads?: UploadAttachment[];
  uploadStatus?: 'uploading' | 'attention';
}
export function sameConversation(left: Pick<SteeringTarget, 'machine' | 'localId'>, right: Pick<SteeringTarget, 'machine' | 'localId'>) {
  return left.machine === right.machine && left.localId === right.localId;
}
export function steeringTarget<T extends SteeringTarget>(item: Pick<QueuedSteering, 'session' | 'machine' | 'localId'>, sessions: T[]) {
  const original = sessions.find(session => session.id === item.session && session.controllable && sameConversation(item, session));
  if (original) return original;
  if (acpHarness(nativeIdentity(item.localId)?.harness)) return undefined;
  const candidates = sessions.filter(session => session.controllable && sameConversation(item, session));
  return candidates.length === 1 ? candidates[0] : undefined;
}
export function nextSteering<T extends SteeringTarget>(queue: QueuedSteering[], sessions: T[], inventoryAt: number) {
  for (let index = 0; index < queue.length; index++) {
    const item = queue[index];
    if (item.state !== 'queued' || item.uploads?.length || !item.text.trim() || (item.afterInventory !== undefined && inventoryAt <= item.afterInventory) || (item.retryAt !== undefined && Date.now() < item.retryAt)) continue;
    // A redirect is a one-shot button action, never a replayable outbox command.
    if (queue.some(row => sameConversation(row, item) && row.mode === 'prompt' && row.expectedTurnId)) continue;
    const native = nativeIdentity(item.localId);
    const scopedSteer = supportsNativeSteer(native?.harness) && item.mode === 'steer' && !!item.expectedTurnId;
    // An explicit steer targets this turn, not the future turns still waiting locally.
    if (queue.slice(0, index).some(previous => sameConversation(previous, item) &&
        !(scopedSteer && previous.state === 'queued' && previous.mode !== 'steer'))) continue;
    const target = steeringTarget(item, sessions);
    if (!target || target.summary?.state === 'compacting') continue;
    // The turn this steer was aimed at is over: deliver it as the next prompt instead of holding it forever.
    if (scopedSteer && (target.id !== item.session || target.summary?.activeTurnId !== item.expectedTurnId)) {
      if (target.summary?.state === 'idle' && !target.summary.pending) return { item: { ...item, mode: 'prompt' as const, expectedTurnId: undefined }, target };
      continue;
    }
    const needsIdle = item.mode === 'prompt' || (native && item.mode === 'follow_up');
    if (!needsIdle || target.summary?.state === 'idle' && !target.summary.pending) return { item, target };
  }
  return undefined;
}

export function nextHumanBatch(queue: QueuedSteering[], first: QueuedSteering, inventoryAt: number, frame?: number) {
  const batch = [first];
  if (first.expectedTurnId || first.mode !== 'prompt' && first.mode !== 'follow_up') return batch;
  for (const row of queue.slice(queue.findIndex(row => row.id === first.id) + 1)) {
    if (row.session !== first.session || !sameConversation(row, first) || row.batchBoundary !== first.batchBoundary ||
        row.state !== 'queued' || row.uploads?.length || !row.text.trim() || row.expectedTurnId || row.mode !== 'prompt' && row.mode !== 'follow_up' ||
        row.afterInventory !== undefined && inventoryAt <= row.afterInventory || row.retryAt !== undefined && Date.now() < row.retryAt || !fitsHumanBatch([...batch, row].map(i => i.text), frame ?? MAX_FRAME)) break;
    batch.push(row);
  }
  return batch;
}

/** A definite refusal gets one delayed retry. Redirects belong to one turn and cannot be replayed. */
export function retryRefused(item: QueuedSteering, afterInventory: number): QueuedSteering {
  if (item.retryOf || item.mode === 'prompt' && item.expectedTurnId) return { ...item, state: 'uncertain' };
  // Racing tabs must present the same idempotency key even if both write localStorage at once.
  const id = item.id.slice(0, -1) + (parseInt(item.id.slice(-1), 16) ^ 1).toString(16);
  return { ...item, id, retryOf: item.id, state: 'queued', retryAt: Date.now() + 2000, afterInventory };
}
