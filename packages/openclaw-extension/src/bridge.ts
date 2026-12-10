import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { join } from 'node:path';
import { AgentClient } from '../../pi-extension/src/client.ts';
import { Ledger } from '../../pi-extension/src/ledger.ts';
import { privateDir, readPrivate, writePrivate } from '../../protocol/src/local.ts';
import { boundedClawReply, readClawMessage } from '../../protocol/src/claw.ts';
import type { Command, ContentRow, MachineConfig, Summary, Outcome } from '../../protocol/src/index.ts';
import type { PeerOperation, PeerResult } from '../../protocol/src/peers.ts';
import type WebSocket from 'ws';
const identity = z.object({ localId: z.string().uuid(), createdAt: z.number().int().nonnegative() }).strict();
export interface ClawRequest { id: string; conversation: string; sender: string; source: string; text: string; expectReply: boolean; deliver: (text: string) => void; }
interface Options { intercept?: (command: Command) => Outcome | undefined; config: MachineConfig; stateDir: string; workspace: string; version: string; dispatch: (request: ClawRequest) => Promise<void>; status?: (value: string) => void; warn?: (value: string) => void; socket?: (url: URL) => WebSocket; }
export class ClawBridge {
  readonly runtime = randomUUID(); readonly localId: string; readonly createdAt: number; readonly client: AgentClient;
  private ledger: Ledger; private stopped = false; private active = new Set<string>(); private recent: { at: number; row: ContentRow }[] = [];
  constructor(private options: Options) {
    privateDir(options.stateDir);
    const path = join(options.stateDir, 'identity.json'); let saved: z.infer<typeof identity>;
    try { saved = identity.parse(JSON.parse(readPrivate(path))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; saved = { localId: randomUUID(), createdAt: Date.now() }; writePrivate(path, JSON.stringify(saved), true); }
    this.localId = saved.localId; this.createdAt = saved.createdAt; this.ledger = new Ledger(options.stateDir);
    this.client = new AgentClient({ config: options.config, runtime: this.runtime, version: `OpenClaw ${options.version}`, advancedControls: false, peers: true, messageChannels: true, content: true, socket: options.socket, summary: () => this.summary(), execute: command => this.execute(command), status: value => options.status?.(value), capture: connected => { if (connected) for (const entry of this.recent) this.client.content(entry.row, { at: entry.at }); } });
  }
  summary(): Summary { return { localId: this.localId, createdAt: this.createdAt, cwd: this.options.workspace, name: 'Claw', state: this.active.size ? 'working' : 'idle', pending: false }; }
  start() { this.client.start(); }
  stop() { if (this.stopped) return; this.stopped = true; this.client.stop(); this.ledger.close(); }
  peer(operation: PeerOperation, signal?: AbortSignal): Promise<PeerResult> { return this.client.peer(operation, signal); }
  private publish(row: ContentRow) { if (this.stopped) return; const entry = { row, at: Date.now() }; this.recent = [...this.recent.slice(-29), entry]; this.client.content(row, { at: entry.at }); }
  private execute(command: Command) {
    return this.ledger.execute(command, this.runtime, this.localId, () => {
      if (this.stopped) return 'rejected_scope';
      const intercepted = this.options.intercept?.(command); if (intercepted) return intercepted;
      if (!['prompt', 'follow_up', 'steer'].includes(command.control.kind)) return 'failed';
      if (this.active.size >= 20) return 'rejected_busy';
      this.active.add(command.id); void this.run(command).catch(() => { this.active.delete(command.id); this.client.refresh(); this.options.warn?.('Claw request failed.'); }); this.client.refresh(); return 'invoked';
    });
  }
  private async run(command: Command) {
    if (!('text' in command.control)) return;
    const peer = command.peer; const incoming = readClawMessage(command.control.text, !!peer?.replyTo);
    const sender = peer?.sender.name ?? 'Coordinator dashboard'; const conversation = peer ? `${peer.sender.machine}/${peer.sender.localId}` : 'dashboard';
    this.publish({ id: command.id, kind: 'message', role: peer ? 'custom' : 'user', text: incoming.text, state: 'complete', truncated: false, ...(peer ? { provenance: { source: 'coordinator', origin: 'agent', relationship: 'peer', trust: 'authenticated', id: peer.id, threadId: peer.threadId, ...(peer.replyTo ? { replyTo: peer.replyTo } : {}), ...(peer.thread ? { thread: peer.thread } : {}), sender: { id: peer.sender.session, name: sender }, expectsReply: incoming.expectReply } } : {}) });
    let text = '';
    try {
      await this.options.dispatch({ id: command.id, conversation, sender, source: peer?.sender.session ?? 'dashboard', text: incoming.text, expectReply: incoming.expectReply, deliver: value => { text = boundedClawReply(text ? `${text}\n\n${value}` : value); } });
    } catch { this.options.warn?.('Claw request dispatch failed.'); text = 'Claw could not complete this request. Check the OpenClaw gateway before sending another request.'; }
    try {
      if (text && !this.stopped) {
        this.publish({ id: randomUUID(), kind: 'message', role: 'assistant', text, state: 'complete', truncated: false });
        if (peer && incoming.expectReply) {
          // The command receipt must reach the coordinator before its reply route is used.
          await new Promise<void>(resolve => setImmediate(resolve));
          if (!this.stopped) {
            const result = await this.peer({ method: 'reply', id: randomUUID(), replyTo: peer.id, mode: 'follow_up', text, requestedAt: Date.now() });
            if (result.kind !== 'message' || !['accepted', 'invoked'].includes(result.status)) this.options.warn?.('Claw reply delivery was not confirmed; it will not be replayed.');
          }
        }
      }
    } finally { this.active.delete(command.id); this.client.refresh(); }
  }
}
