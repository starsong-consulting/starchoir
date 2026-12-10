import { randomUUID, createHash } from 'node:crypto';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type WebSocket from 'ws';
import { AgentClient } from '../../pi-extension/src/client.ts';
import { Ledger } from '../../pi-extension/src/ledger.ts';
import { privateDir, readPrivate, writePrivate, privateFile } from '../../protocol/src/local.ts';
import type { Command, MachineConfig } from '../../protocol/src/index.ts';
import { MAIL_REQUEST, MAIL_RESPONSE, MAIL_LIMIT, mailPacket, mailRequest, type MailOperation, type MailResponse } from '../../protocol/src/mail-rpc.ts';
interface Grant { accounts: string[]; drafts: boolean; }
interface RecordRow { owner: string; id: string; hash: string; created: number; status: string; result: string | null; }
interface Options { config: MachineConfig; stateDir: string; grants: Record<string, Grant>; accounts: Record<string, { email: string; backend: string; fromAliases?: string[] }>; execute: (operation: MailOperation) => Promise<unknown>; socket?: (url: URL) => WebSocket; status?: (value: string) => void; }
const write = (operation: MailOperation) => operation.action === 'draft_create' || operation.action === 'draft_edit';
export class MailBroker {
  readonly runtime = randomUUID(); readonly localId: string; readonly client: AgentClient;
  private db: DatabaseSync; private ledger: Ledger; private active = 0; private stopped = false;
  private results = new Map<string, { owner: string; query: string; text: string; at: number }>();
  private cache(owner: string, query: string, text: string) {
    const hash = createHash('sha256').update(text).digest('hex'); this.results.set(hash, { owner, query, text, at: Date.now() });
    let bytes = 0; for (const [key, result] of [...this.results].reverse()) { bytes += Buffer.byteLength(result.text); if (bytes > 8 * 1024 * 1024 || Date.now() - result.at > 300000) this.results.delete(key); }
  }
  constructor(private options: Options) {
    privateDir(options.stateDir); const identity = join(options.stateDir, 'identity.json');
    if (!existsSync(identity)) writePrivate(identity, JSON.stringify({ localId: randomUUID() }), true);
    const saved = JSON.parse(readPrivate(identity)); if (!/^[a-f0-9-]{36}$/.test(saved.localId)) throw new Error('Invalid broker identity'); this.localId = saved.localId;
    const path = join(options.stateDir, 'operations.sqlite'); if (!existsSync(path)) writePrivate(path, '', true); privateFile(path); this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS operations(owner TEXT NOT NULL,id TEXT NOT NULL,hash TEXT NOT NULL,created INTEGER NOT NULL,status TEXT NOT NULL,result TEXT,PRIMARY KEY(owner,id)); CREATE INDEX IF NOT EXISTS operation_hash ON operations(owner,hash,created); UPDATE operations SET status='uncertain' WHERE status='running';`);
    this.ledger = new Ledger(options.stateDir);
    this.client = new AgentClient({ config: options.config, runtime: this.runtime, version: 'Agent Mail broker 0.1.0', advancedControls: false, peers: true, messageChannels: true, socket: options.socket, status: value => options.status?.(value), summary: () => ({ localId: this.localId, cwd: options.stateDir, name: 'Agent Mail broker', state: this.active ? 'working' : 'idle', pending: false }), execute: command => this.ledger.execute(command, this.runtime, this.localId, () => {
      if (!command.peer || command.control.kind !== 'follow_up' || !command.control.text.startsWith(MAIL_REQUEST)) return 'rejected_scope';
      void this.handle(command).catch(() => options.status?.('Mail operation failed; private diagnostics suppressed.')); return 'invoked';
    }) });
  }
  start() { this.client.start(); }
  stop() { if (this.stopped) return; this.stopped = true; this.client.stop(); this.ledger.close(); if (!this.active) this.db.close(); }
  private page(id: string, operationId: string, text: string, operation: MailOperation): MailResponse {
    const hash = createHash('sha256').update(text).digest('hex'); const offset = operation.offset ?? 0; const characters = Array.from(text);
    if (offset > characters.length || offset && operation.resultHash !== hash) return { id, operationId, status: 'failed' };
    let end = Math.min(characters.length, offset + 4000); let result: MailResponse;
    do { result = { id, operationId, status: 'ok', data: characters.slice(offset, end).join(''), offset, total: characters.length, hash, ...(end < characters.length ? { nextOffset: end } : {}), contentTrust: 'untrusted_email' }; if (Buffer.byteLength(MAIL_RESPONSE + JSON.stringify(result)) <= MAIL_LIMIT) return result; end--; } while (end >= offset);
    return { id, operationId, status: 'failed' };
  }
  private async reply(command: Command, response: MailResponse) {
    await new Promise<void>(resolve => setImmediate(resolve)); if (this.stopped) return;
    await this.client.peer({ method: 'reply', id: randomUUID(), replyTo: command.peer!.id, mode: 'follow_up', text: mailPacket(MAIL_RESPONSE, response), requestedAt: Date.now() });
  }
  private async handle(command: Command) {
    if (!('text' in command.control)) return; let request: ReturnType<typeof mailRequest.parse>;
    try { request = mailRequest.parse(JSON.parse(command.control.text.slice(MAIL_REQUEST.length))); } catch { return; }
    const { id, operation } = request; const sender = command.peer!.sender; const owner = JSON.stringify([sender.machine, sender.localId]); const grant = this.options.grants[sender.machine];
    if (!grant || operation.account && !grant.accounts.includes(operation.account) || write(operation) && !grant.drafts) return this.reply(command, { id, status: 'denied' });
    if (operation.action === 'accounts') return this.reply(command, this.page(id, id, JSON.stringify({ accounts: grant.accounts.flatMap(alias => this.options.accounts[alias] ? [{ alias, email: this.options.accounts[alias].email, backend: this.options.accounts[alias].backend, fromAliases: this.options.accounts[alias].fromAliases ?? [] }] : []) }), operation));
    if (operation.action === 'status') {
      const row = this.db.prepare('SELECT * FROM operations WHERE owner=? AND id=?').get(owner, operation.operationId!) as RecordRow | undefined;
      return this.reply(command, row?.result ? this.page(id, row.id, row.result, operation) : { id, operationId: operation.operationId, status: !row ? 'unavailable' : row.status === 'failed' ? 'failed' : 'uncertain' });
    }
    const { offset: _offset, resultHash: _resultHash, ...query } = operation;
    const hash = createHash('sha256').update(JSON.stringify(query)).digest('hex');
    if (operation.offset) { const cached = this.results.get(operation.resultHash!); return this.reply(command, cached && cached.owner === owner && cached.query === hash && Date.now() - cached.at <= 300000 ? this.page(id, id, cached.text, operation) : { id, status: 'failed' }); }
    const previous = this.db.prepare('SELECT * FROM operations WHERE owner=? AND id=?').get(owner, id) as RecordRow | undefined;
    const duplicate = previous ?? (write(operation) ? this.db.prepare('SELECT * FROM operations WHERE owner=? AND hash=? AND created>? ORDER BY created DESC LIMIT 1').get(owner, hash, Date.now() - 600000) as RecordRow | undefined : undefined);
    if (duplicate) return this.reply(command, duplicate.hash !== hash ? { id, status: 'invalid' } : duplicate.result ? this.page(id, duplicate.id, duplicate.result, operation) : { id, operationId: duplicate.id, status: duplicate.status === 'failed' ? 'failed' : 'uncertain' });
    if (this.active >= 2) return this.reply(command, { id, status: 'busy' });
    this.db.prepare('DELETE FROM operations WHERE created<?').run(Date.now() - 30 * 86400_000);
    if ((this.db.prepare('SELECT COUNT(*) n FROM operations').get() as { n: number }).n >= 10000) return this.reply(command, { id, status: 'busy' });
    this.db.prepare('INSERT INTO operations VALUES(?,?,?,?,?,NULL)').run(owner, id, hash, Date.now(), 'running'); this.active++; this.client.refresh();
    try {
      const data = JSON.stringify(await this.options.execute(operation)); if (Buffer.byteLength(data) > (write(operation) ? 65536 : 4 * 1024 * 1024)) throw new Error('Mail result exceeds bounds'); if (!write(operation)) this.cache(owner, hash, data); const response = this.page(id, id, data, operation);
      this.db.prepare('UPDATE operations SET status=?,result=? WHERE owner=? AND id=?').run('done', write(operation) ? data : null, owner, id); await this.reply(command, response);
    } catch {
      const status = write(operation) ? 'uncertain' : 'failed'; this.db.prepare('UPDATE operations SET status=? WHERE owner=? AND id=?').run(status, owner, id); await this.reply(command, { id, operationId: id, status });
    } finally { this.active--; this.client.refresh(); if (this.stopped && !this.active) this.db.close(); }
  }
}
