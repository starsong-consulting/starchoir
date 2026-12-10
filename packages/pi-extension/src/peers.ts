import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { starchoirCapabilities } from '../../protocol/src/tool-catalog.ts';
import { starchoirToolkit, registerPiTools } from '../../protocol/src/tool-runtime.ts';
import { peerOperation, peerResult, type PeerOperation, type PeerResult } from '../../protocol/src/peers.ts';
const REQUEST = 'starchoir:peers:v1:request';
const reply = (id: string) => `starchoir:peers:v1:reply:${id}`;
const envelope = z.object({ version: z.literal(1), requestId: z.string().uuid(), operation: peerOperation }).strict();
export function requestPeer(events: ExtensionAPI['events'], operation: PeerOperation, signal?: AbortSignal): Promise<PeerResult> {
  if (signal?.aborted) return Promise.resolve({ kind: 'error', error: 'unavailable' });
  return new Promise(resolve => {
    const requestId = randomUUID();
    const finish = (result: PeerResult) => { clearTimeout(timer); unsubscribe(); signal?.removeEventListener('abort', abort); resolve(result.kind === 'error' && (operation.method === 'send' || operation.method === 'reply') ? { ...result, id: operation.id } : result); };
    const unsubscribe = events.on(reply(requestId), value => { const parsed = peerResult.safeParse(value); if (parsed.success) finish(parsed.data); });
    const abort = () => finish({ kind: 'error', error: 'uncertain' });
    const timer = setTimeout(abort, 11_000); signal?.addEventListener('abort', abort, { once: true });
    events.emit(REQUEST, { version: 1, requestId, operation });
  });
}
export function coordinatorPeers(pi: Pick<ExtensionAPI, 'events'>) {
  return {
    sessions: (offset = 0, signal?: AbortSignal) => requestPeer(pi.events, { method: 'sessions', offset }, signal),
    send: (input: Omit<Extract<PeerOperation, { method: 'send' }>, 'method' | 'id' | 'requestedAt' | 'mode'> & { id?: string; mode?: 'follow_up' | 'steer' }, signal?: AbortSignal) => requestPeer(pi.events, { ...input, method: 'send', id: input.id ?? randomUUID(), mode: input.mode ?? 'follow_up', requestedAt: Date.now() }, signal),
    reply: (input: { replyTo: string; text: string; id?: string; mode?: 'follow_up' | 'steer' }, signal?: AbortSignal) => requestPeer(pi.events, { ...input, method: 'reply', id: input.id ?? randomUUID(), mode: input.mode ?? 'follow_up', requestedAt: Date.now() }, signal),
    status: (id: string, signal?: AbortSignal) => requestPeer(pi.events, { method: 'status', id }, signal),
  };
}
export function peerListener(pi: ExtensionAPI, invoke: (operation: PeerOperation) => Promise<PeerResult>) {
  return pi.events.on(REQUEST, value => {
    const request = envelope.safeParse(value); if (!request.success) return;
    void Promise.resolve().then(() => invoke(request.data.operation)).then(result => pi.events.emit(reply(request.data.requestId), result), () => pi.events.emit(reply(request.data.requestId), { kind: 'error', error: 'uncertain' }));
  });
}
export function peerTools(pi: Pick<ExtensionAPI, 'registerTool'>, invoke: (operation: PeerOperation, signal?: AbortSignal) => Promise<PeerResult>) {
  registerPiTools(pi, starchoirToolkit(starchoirCapabilities({ peer: invoke, peerReads: true }), { harness: 'pi' }));
}
