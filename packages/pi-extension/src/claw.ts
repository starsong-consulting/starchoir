import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { clawTarget, clawMessage, type ClawTarget } from '../../protocol/src/claw.ts';
import { readPrivate } from '../../protocol/src/local.ts';
import type { PeerOperation, PeerResult } from '../../protocol/src/peers.ts';
export async function callClaw(target: ClawTarget, params: { action?: 'ask' | 'notify' | 'status'; text?: string; id?: string }, invoke: (operation: PeerOperation, signal?: AbortSignal) => Promise<PeerResult>, signal?: AbortSignal): Promise<PeerResult> {
  if (params.action === 'status') return params.id ? invoke({ method: 'status', id: params.id }, signal) : { kind: 'error', error: 'invalid' };
  let text: string; try { text = clawMessage(params.text ?? '', params.action !== 'notify'); } catch { return { kind: 'error', error: 'invalid' }; }
  const id = params.id ?? randomUUID(); let offset = 0;
  while (offset <= 1000 && !signal?.aborted) {
    const result = await invoke({ method: 'sessions', offset }, signal); if (result.kind !== 'sessions') return result;
    const entry = result.entries.find(entry => entry.machine === target.machine && entry.localId === target.localId);
    if (entry) return invoke({ method: 'send', id, session: entry.session, runtime: entry.runtime, localId: entry.localId, mode: 'follow_up', text, requestedAt: Date.now() }, signal);
    if (result.nextOffset === undefined || result.nextOffset <= offset) break; offset = result.nextOffset;
  }
  return { kind: 'error', id, error: 'unavailable' };
}
export function clawTool(pi: ExtensionAPI, stateDir: string, invoke: (operation: PeerOperation, signal?: AbortSignal) => Promise<PeerResult>) {
  if (typeof pi.registerTool !== 'function') return;
  pi.registerTool({ name: 'claw', label: 'Claw', description: 'Ask the configured OpenClaw assistant a bounded, explicitly authorized NONSECRET question, or notify it without requesting a reply. Replies arrive asynchronously as coordinator follow-ups; do not wait or poll in a loop. May start agent work. Uses the enrolled Claw identity, not a guessed name. After uncertainty use action=status with the returned id; do not resend automatically. Useful replies only, no acknowledgment loops.', parameters: Type.Object({ action: Type.Optional(Type.Union([Type.Literal('ask'), Type.Literal('notify'), Type.Literal('status')])), text: Type.Optional(Type.String({ minLength: 1, maxLength: 8100 })), id: Type.Optional(Type.String({ format: 'uuid' })) }), execute: async (_id, params, signal) => {
    let value: PeerResult;
    try { const target = clawTarget.parse(JSON.parse(readPrivate(join(stateDir, 'claw.json')))); value = await callClaw(target, params, invoke, signal); }
    catch { value = { kind: 'error', error: 'unavailable' }; }
    return { content: [{ type: 'text', text: JSON.stringify(value) }], details: value, isError: value.kind === 'error' };
  } });
}
