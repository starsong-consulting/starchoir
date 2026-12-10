import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import type { MessageProvenance } from '../protocol/src/messages.ts';

const clean = (max: number) => z.string().min(1).max(max).regex(/^[^\x00-\x1f\x7f]+$/);
const endpoint = z.object({ id: clean(128), endpointEpoch: z.string().uuid(), name: clean(120).optional(), status: clean(80).optional() });
const inbound = z.object({ id: z.string().uuid(), content: z.object({ text: z.string().min(1), attachments: z.array(z.never()).max(0).optional() }), replyTo: z.string().uuid().optional(), expectsReply: z.boolean().optional(), noWake: z.boolean().optional(), crossMachine: z.never().optional() });
const configSchema = z.object({ enabled: z.boolean().default(true), confirmSend: z.boolean().default(false), defaultNoWake: z.boolean().default(false), inboundTrigger: z.enum(['always','requests','replies','never']).default('always') });
type Delivery = { id: string; delivery: string; receipt?: string; reason?: string; to: string; epoch: string };
type Intent = { intent?: 'task' | 'fyi'; noWake?: boolean };
type Address = { to: string; epoch: string };
export type LocalIntercom = ReturnType<typeof connectIntercom>;

/** One connection and host-bound identity per native runtime. Never reclaim an
 * old name/ID, queue for a disconnected endpoint, or retry on epoch mismatch. */
export function connectIntercom(path: string, cwd: string, model: string, runtime: string, localId: string, receive: (text: string, provenance: MessageProvenance) => Promise<string>) {
  if (!isAbsolute(path)) throw Error('Expected absolute Intercom socket');
  const parent = lstatSync(dirname(path)), stat = lstatSync(path);
  if (!parent.isDirectory() || !stat.isSocket() || [parent, stat].some(s => s.uid !== process.getuid?.() || (s.mode & 0o077))) throw Error('Expected private local broker');
  let raw = '{}';
  try { raw = readFileSync(join(dirname(path), 'config.json'), 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const config = configSchema.parse(JSON.parse(raw));
  if (!config.enabled) throw Error('Intercom disabled');
  const socket = createConnection(path);
  let self: string | undefined;
  const receipts = new Map<string, Delivery>(), routes = new Map<string, Address & { ask: boolean }>();
  const lists = new Map<string, (data: unknown) => void>();
  const unavailable = { kind: 'error', error: 'unavailable' };
  // Keep the most recent IDs for status and replies; the oldest are evicted, never refused.
  const forget = (map: Map<string, unknown>) => { if (map.size >= 4096) map.delete(map.keys().next().value!); };
  function write(value: unknown) {
    if (socket.destroyed) return false;
    const data = Buffer.from(JSON.stringify(value)), size = Buffer.alloc(4); size.writeUInt32BE(data.length);
    socket.write(Buffer.concat([size, data])); return true;
  }
  function receipt(messageId: string, status: string, detail?: string) { write({ type: 'message_receipt', receipt: { messageId, status, detail, timestamp: Date.now() } }); }
  function send(args: Address & { text: string } & Intent, id: string, replyTo?: string) {
    if (!self || args.to === self || config.confirmSend) return unavailable;
    const noWake = args.intent === undefined ? args.noWake : args.intent === 'fyi';
    if (replyTo && noWake !== undefined) return { kind: 'error', error: 'Omit wake intent when answering a pending ask; nothing sent.' };
    if ((!replyTo && noWake === undefined) || (args.noWake !== undefined && args.noWake !== noWake)) return { kind: 'error', error: 'Choose task or fyi intent; nothing sent.' };
    const prior = receipts.get(id); if (prior) return prior;
    forget(receipts);
    const result = { id, delivery: 'uncertain', to: args.to, epoch: args.epoch };
    receipts.set(id, result);
    write({ type: 'send', to: args.to, targetId: args.to, targetEpoch: args.epoch, message: { id, timestamp: Date.now(), replyTo, noWake: noWake ?? (config.defaultNoWake || undefined), content: { text: args.text } } });
    return result;
  }
  async function message(from: unknown, value: unknown) {
    const sender = endpoint.safeParse(from), parsed = inbound.safeParse(value);
    const id = z.string().uuid().safeParse((value as {id?: string})?.id);
    if (!id.success) return;
    if (!sender.success || !parsed.success) return receipt(id.data, 'expired', 'Unsupported message');
    const m = parsed.data, f = sender.data;
    if (routes.has(m.id)) return;
    if (m.noWake || config.inboundTrigger === 'never' || (config.inboundTrigger === 'requests' && !m.expectsReply && m.noWake !== false) || (config.inboundTrigger === 'replies' && !m.replyTo)) return receipt(m.id, 'expired', 'Native turn not requested or unavailable');
    forget(routes); routes.set(m.id, { to: f.id, epoch: f.endpointEpoch, ask: !!m.expectsReply });
    receipt(m.id, 'receiver_received');
    const outcome = await receive(m.content.text, { source: 'intercom', origin: 'agent', relationship: 'peer', trust: 'local-extension', id: m.id, sender: { id: f.id, name: f.name ?? f.id.slice(0,120) }, replyTo: m.replyTo, expectsReply: m.expectsReply });
    if (outcome === 'invoked') receipt(m.id, 'injected');
    else if (outcome !== 'uncertain') receipt(m.id, 'expired', outcome);
  }
  function frame(m: Record<string, any>) {
    if (!self) {
      if (m.type !== 'registered' || !Array.isArray(m.features) || !m.features.includes('exact-send-v1')) return socket.destroy();
      if (m.sessionId !== runtime) return socket.destroy();
      self = runtime; return;
    }
    if (m.type === 'message') void message(m.from, m.message).catch(() => socket.destroy());
    if (m.type === 'sessions' && lists.has(m.requestId)) {
      const entries = z.array(z.unknown()).parse(m.sessions).flatMap(v => { const s = endpoint.safeParse(v); return s.success && s.data.id !== self ? [s.data] : []; });
      lists.get(m.requestId)!({ entries: entries.slice(0, 80), omitted: Math.max(0, entries.length - 80) });
    }
    const record = receipts.get(m.messageId ?? m.receipt?.messageId);
    if (!record) return;
    if (m.type === 'delivered' && m.delivery === 'socket_delivered') record.delivery = 'socket_delivered';
    if (m.type === 'delivery_failed') record.delivery = m.outcomeKnown === false ? 'uncertain' : 'failed';
    if (m.type === 'message_receipt' && m.from?.id === record.to && m.from?.endpointEpoch === record.epoch && clean(32).safeParse(m.receipt.status).success) {
      record.receipt = m.receipt.status;
      if (m.receipt.detail === 'rejected_busy') record.reason = 'rejected_busy';
    }
  }
  // Intercom v1 uses 4-byte big-endian lengths followed by UTF-8 JSON.
  let buffer: Buffer = Buffer.alloc(0);
  socket.on('connect', () => write({ type: 'register', sessionId: runtime, scopeId: process.env.PI_INTERCOM_SCOPE_ID?.trim() || undefined, session: { cwd, model, status: 'idle', name: `${localId.slice(0,78)} / ${runtime}`, runtimeFallbackAlias: true, pid: process.pid, startedAt: Date.now(), lastActivity: Date.now(), acknowledgesReceipts: true } }));
  socket.on('data', data => {
    buffer = Buffer.concat([buffer, data]);
    try {
      while (buffer.length >= 4) {
        const length = buffer.readUInt32BE();
        if (buffer.length < 4 + length) return;
        frame(JSON.parse(buffer.toString('utf8', 4, 4 + length))); buffer = buffer.subarray(4 + length);
      }
    } catch { socket.destroy(); }
  }).on('error', () => socket.destroy()).on('close', () => { self = undefined; for (const finish of lists.values()) finish(unavailable); });
  return {
    close: () => socket.destroy(),
    presence(busy: boolean) { if (self) write({ type: 'presence', status: busy ? 'thinking' : 'idle' }); },
    list() {
      if (!self || lists.size >= 4) return unavailable;
      return new Promise(resolve => {
        const requestId = randomUUID();
        const finish = (data: unknown) => { clearTimeout(timer); lists.delete(requestId); resolve(data); };
        const timer = setTimeout(() => finish(unavailable), 5000); lists.set(requestId, finish);
        if (!write({ type: 'list', requestId })) finish(unavailable);
      });
    }, send,
    reply(args: { replyTo: string; text: string } & Intent, id: string) {
      const target = routes.get(args.replyTo); return target ? send({ ...target, text: args.text, intent: args.intent, noWake: args.noWake }, id, target.ask ? args.replyTo : undefined) : { kind: 'error', error: 'not_found' };
    },
    status(id: string) { return receipts.get(id) ?? { kind: 'error', error: 'not_found' }; },
  };
}
