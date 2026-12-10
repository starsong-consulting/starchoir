import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isIP } from 'node:net';
import type { LookupFunction } from 'node:net';
import WebSocket from 'ws';
import { z } from 'zod';
import { AgentClient } from '../../pi-extension/src/client.ts';
import { Ledger } from '../../pi-extension/src/ledger.ts';
import { scopedPeerId, privateDir, privateFile, writePrivate } from '../../protocol/src/local.ts';
import { MAX_MEDIA_FRAME, type Command, type Outcome, type MachineConfig } from '../../protocol/src/index.ts';
import { type PeerOperation, type PeerResult } from '../../protocol/src/peers.ts';

const request = z.discriminatedUnion('op', [
  z.object({ op: z.literal('sessions'), offset: z.number().int().min(0).max(1000).default(0) }).strict(),
  z.object({ op: z.literal('send'), machine: z.string().uuid().optional(), session: z.string().min(1).max(400).optional(), runtime: z.string().uuid().optional(), localId: z.string().min(1).max(128), text: z.string().min(1).max(7000) }).strict(),
  z.object({ op: z.literal('status'), id: z.string().uuid() }).strict(),
]);
const LOCAL_ID = 'coordinator-link';
type Side = 0 | 1;
export function fixedLookup(address: string): LookupFunction {
  const family = isIP(address); if (!family) throw new Error('Link address must be an IP address');
  return ((_host, options, callback) => options.all ? callback(null, [{ address, family }]) : callback(null, address, family)) as LookupFunction;
}
interface Route { origin: number; ownerSession: string; ownerRuntime: string; replyTo: string; targetSession: string; targetRuntime: string; targetLocalId: string; foreignId: string; foreignDelivery: string; }
interface Peer { peer(operation: PeerOperation): Promise<PeerResult>; }
// Routes keep the address a sender used: a machine id or a session key (machine/runtime/localId) of any runtime.
const sameMachine = (address: string, machine: string) => address === machine || address.startsWith(`${machine}/`);
const sameConversation = (session: string, sender: { machine: string; localId: string }) => sameMachine(session, sender.machine) && session.endsWith(`/${sender.localId}`);

/** A link has two separately enrolled, explicitly peer-enabled machine identities. */
export class CoordinatorLink {
  private readonly db: DatabaseSync;
  private readonly ledgers: [Ledger, Ledger];
  private readonly runtimes: [string, string] = [randomUUID(), randomUUID()];
  private readonly clients: [AgentClient, AgentClient];
  private active = 0;
  constructor(private readonly configs: [MachineConfig, MachineConfig], names: [string, string], dir: string, factory?: (side: Side, execute: (frame: Command) => Promise<Outcome>, runtime: string) => AgentClient, addresses: [string | null, string | null] = [null, null], origins?: [string, string]) {
    privateDir(dir); const file = join(dir, 'routes.sqlite'); try { writePrivate(file, '', true); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; } privateFile(file);
    this.db = new DatabaseSync(file); this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS routes(origin INTEGER NOT NULL, ownerSession TEXT NOT NULL, ownerRuntime TEXT NOT NULL, replyTo TEXT NOT NULL, targetSession TEXT NOT NULL, targetRuntime TEXT NOT NULL, targetLocalId TEXT NOT NULL, foreignId TEXT NOT NULL, foreignDelivery TEXT PRIMARY KEY, created INTEGER NOT NULL)');
    this.ledgers = [new Ledger(join(dir, 'a')), new Ledger(join(dir, 'b'))];
    const make = (side: Side) => factory ? factory(side, frame => this.execute(side, frame), this.runtimes[side]) : new AgentClient({ config: configs[side], runtime: this.runtimes[side], peers: true, messageChannels: true, advancedControls: true, ...(origins ? { linkedSessions: async (offset: number) => { const result = await this.call(side === 0 ? 1 : 0, { method: 'sessions', offset }); return result.kind === 'sessions' ? { origin: origins[side === 0 ? 1 : 0], result } : null; } } : {}), ...(addresses[side] ? { socket: (url: URL) => new WebSocket(url, { lookup: fixedLookup(addresses[side]!), maxPayload: MAX_MEDIA_FRAME, perMessageDeflate: false, handshakeTimeout: 15_000 }) } : {}), summary: () => ({ localId: LOCAL_ID, cwd: '/', name: `Coordinator link to ${names[side === 0 ? 1 : 0]}`, state: 'idle', pending: false }), execute: frame => this.execute(side, frame), status: () => {} });
    this.clients = [make(0), make(1)];
  }
  start() { this.clients.forEach(client => client.start()); }
  stop() { this.clients.forEach(client => client.stop()); this.ledgers.forEach(ledger => ledger.close()); this.db.close(); }
  private call(side: Side, operation: PeerOperation) { return (this.clients[side] as Peer).peer(operation); }
  private async reply(side: Side, replyTo: string, text: string): Promise<boolean> {
    const result = await this.call(side, { method: 'reply', id: randomUUID(), replyTo, mode: 'follow_up', text, requestedAt: Date.now() });
    return result.kind === 'message' && ['accepted', 'invoked'].includes(result.status);
  }
  private async execute(side: Side, frame: Command): Promise<Outcome> {
    return this.ledgers[side].executeAsync(frame, this.runtimes[side], LOCAL_ID, async () => {
      if (!frame.peer || frame.control.kind !== 'follow_up') return 'rejected_scope';
      if (this.active >= 4) return 'rejected_busy';
      this.active++;
      try { return await this.dispatch(side, frame); } finally { this.active--; }
    });
  }
  private async dispatch(side: Side, frame: Command): Promise<Outcome> {
    const peer = frame.peer!; const control = frame.control; if (control.kind !== 'follow_up') return 'rejected_scope';
    const other: Side = side === 0 ? 1 : 0;
    if (peer.replyTo) {
      const route = this.db.prepare('SELECT * FROM routes WHERE foreignDelivery=? AND origin=?').get(peer.replyTo, other) as unknown as Route | undefined;
      // The target may have reloaded since: its reply counts when it comes from the same conversation.
      if (!route || route.targetSession && !sameMachine(route.targetSession, peer.sender.machine) || peer.sender.localId !== route.targetLocalId) return 'rejected_scope';
      return await this.reply(other, route.replyTo, control.text) ? 'invoked' : 'uncertain';
    }
    let value: z.infer<typeof request>; try { value = request.parse(JSON.parse(control.text)); } catch { return await this.reply(side, peer.id, JSON.stringify({ error: 'invalid_request', help: 'Send a new follow-up to this link containing JSON: {"op":"sessions","offset":0}, then {"op":"send","machine":"...","localId":"...","text":"..."} using a returned machine and localId. Use {"op":"status","id":"..."} to check a send. Nonsecret messages only.' })) ? 'invoked' : 'uncertain'; }
    if (value.op === 'sessions') {
      const result = await this.call(other, { method: 'sessions', offset: value.offset });
      if (result.kind === 'sessions') {
        const entries = [...result.entries]; while (entries.length && Buffer.byteLength(JSON.stringify({ kind: 'sessions', entries, nextOffset: value.offset + entries.length })) > 7500) entries.pop();
        const nextOffset = entries.length < result.entries.length ? value.offset + entries.length : result.nextOffset;
        return await this.reply(side, peer.id, JSON.stringify({ kind: 'sessions', entries, ...(nextOffset === undefined ? {} : { nextOffset }) })) ? 'invoked' : 'uncertain';
      }
      return await this.reply(side, peer.id, JSON.stringify(result)) ? 'invoked' : 'uncertain';
    }
    if (value.op === 'status') {
      const route = (this.db.prepare('SELECT * FROM routes WHERE origin=? AND foreignId=?').all(side, value.id) as unknown as Route[]).find(row => sameConversation(row.ownerSession, peer.sender));
      const result = route ? await this.call(other, { method: 'status', id: route.foreignId }) : { kind: 'error', error: 'not_found' };
      return await this.reply(side, peer.id, JSON.stringify(result)) ? 'invoked' : 'uncertain';
    }
    const prefix = `[Via coordinator link from ${peer.sender.name} (${peer.sender.session})]\n`;
    if (Buffer.byteLength(prefix + value.text) > 8192) return await this.reply(side, peer.id, JSON.stringify({ error: 'message_too_large' })) ? 'invoked' : 'uncertain';
    this.db.prepare('DELETE FROM routes WHERE created<?').run(Date.now() - 30 * 86400_000);
    const count = this.db.prepare('SELECT count(*) AS n FROM routes').get() as { n: number }; if (count.n >= 5000) return 'rejected_busy';
    const foreignId = scopedPeerId('coordinator-link', peer.id); const foreignDelivery = scopedPeerId(`peer/${this.configs[other].machine}/${LOCAL_ID}`, foreignId);
    const { op: _op, text, ...target } = value;
    this.db.prepare('INSERT INTO routes VALUES (?,?,?,?,?,?,?,?,?,?)').run(side, peer.sender.session, peer.sender.runtime, peer.id, target.machine ?? target.session ?? '', target.runtime ?? '', target.localId, foreignId, foreignDelivery, Date.now());
    const result = await this.call(other, { method: 'send', id: foreignId, ...target, mode: 'follow_up', text: prefix + text, requestedAt: Date.now() });
    return await this.reply(side, peer.id, JSON.stringify(result)) ? 'invoked' : 'uncertain';
  }
}
