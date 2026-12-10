import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { hash } from '../../../packages/protocol/src/local.ts';
import { MAX_MEDIA_FRAME } from '../../../packages/protocol/src/index.ts';
import { migrationPreviewRequest, type MigrationOperation, type MigrationResult } from '../../../packages/protocol/src/migration.ts';
import type { Store } from './store.ts';
import type { z } from 'zod';
export interface MigrationEndpoint { session: string; runtime: string; localId: string; machine: string; ws: WebSocket; }
interface Record { id: string; requestHash: string; request: string; sourceRuntime: string; targetSession: string; targetRuntime: string; status: string; preview: string | null; progress: number; error: string | null; created: number; updated: number; }
export class MigrationRelay {
  private stopped = false;
  private pending = new Map<string, { session: string; resolve: (result: MigrationResult) => void; timer: ReturnType<typeof setTimeout> }>();
  request(endpoint: MigrationEndpoint, operation: MigrationOperation): Promise<MigrationResult> {
    if (this.stopped || this.pending.size >= 4 || [...this.pending.values()].some(item => item.session === endpoint.session) || endpoint.ws.bufferedAmount > MAX_MEDIA_FRAME * 2) return Promise.resolve({ error: 'unavailable' });
    return new Promise(resolve => {
      const id = randomUUID(); const timer = setTimeout(() => this.finish(id, { error: 'uncertain' }), 60_000);
      this.pending.set(id, { session: endpoint.session, resolve, timer });
      endpoint.ws.send(JSON.stringify({ v: 1, type: 'migration_request', id, runtime: endpoint.runtime, localId: endpoint.localId, operation }), error => { if (error) this.finish(id, { error: 'uncertain' }); });
    });
  }
  response(session: string, id: string, result: MigrationResult) { const pending = this.pending.get(id); if (!pending) return; if (pending.session !== session) throw new Error('Wrong migration response scope'); this.finish(id, result); }
  disconnect(session: string) { for (const [id, pending] of this.pending) if (pending.session === session) this.finish(id, { error: 'uncertain' }); }
  close() { this.stopped = true; for (const id of this.pending.keys()) this.finish(id, { error: 'uncertain' }); }
  private finish(id: string, result: MigrationResult) { const pending = this.pending.get(id); if (!pending) return; clearTimeout(pending.timer); this.pending.delete(id); pending.resolve(result); }
}
export class MigrationTransfers {
  private jobs = new Set<Promise<void>>();
  constructor(private store: Store, private relay: MigrationRelay, private endpoint: (session: string) => MigrationEndpoint | undefined, private target: (machine: string) => MigrationEndpoint | undefined) {
    store.db.exec("UPDATE migrations SET status='uncertain',error='Coordinator restarted' WHERE status IN ('previewing','transferring')");
  }
  status(id: string) {
    const row = this.row(id); if (!row) return undefined;
    const request = JSON.parse(row.request) as z.infer<typeof migrationPreviewRequest>;
    return { id, status: row.status, progress: row.progress, preview: row.preview ? JSON.parse(row.preview) as MigrationResult : undefined, error: row.error ?? undefined, machine: request.machine, cwd: request.cwd };
  }
  private row(id: string) { return this.store.db.prepare('SELECT * FROM migrations WHERE id=?').get(id) as unknown as Record | undefined; }
  async preview(request: z.infer<typeof migrationPreviewRequest>) {
    const fingerprint = hash(JSON.stringify(request)); const previous = this.row(request.id);
    if (previous) { if (previous.requestHash !== fingerprint) throw new Error('Request ID belongs to another migration'); return this.status(request.id)!; }
    if (this.jobs.size >= 2) throw new Error('Migration capacity reached');
    const source = this.endpoint(request.session); const target = this.target(request.machine);
    if (!source || !target || source.machine === target.machine) throw new Error('Connect capable clients on two different machines');
    const now = Date.now();
    const recent = this.store.db.prepare('SELECT count(*) AS n FROM migrations WHERE created>?').get(now - 60_000) as { n: number };
    const previews = this.store.db.prepare("SELECT count(*) AS n FROM migrations WHERE status IN ('previewing','ready','transferring')").get() as { n: number };
    if (recent.n >= 5 || previews.n >= 4) throw new Error('Migration capacity reached');
    this.store.db.prepare('INSERT INTO migrations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(request.id, fingerprint, JSON.stringify(request), source.runtime, target.session, target.runtime, 'previewing', null, 0, null, now, now, 'administrator');
    const result = await this.relay.request(source, { kind: 'prepare', transfer: request.id, paths: request.paths });
    this.store.db.prepare('UPDATE migrations SET status=?,preview=?,error=?,updated=? WHERE id=?').run(result.error || !result.size ? 'failed' : 'ready', JSON.stringify(result), result.error ?? null, Date.now(), request.id);
    return this.status(request.id)!;
  }
  async cancel(id: string) {
    const row = this.row(id); if (!row || !['ready', 'expired', 'failed'].includes(row.status)) throw new Error('Migration cannot be cancelled');
    this.store.db.prepare("UPDATE migrations SET status='cancelled',updated=? WHERE id=?").run(Date.now(), id);
    const request = JSON.parse(row.request) as z.infer<typeof migrationPreviewRequest>;
    const source = this.endpoint(request.session);
    if (source?.runtime === row.sourceRuntime) await this.relay.request(source, { kind: 'release', transfer: id });
    return this.status(id)!;
  }
  start(id: string, bindWorkspace?: (source: MigrationEndpoint, target: MigrationEndpoint) => void) {
    const row = this.row(id); if (!row) throw new Error('Migration not found');
    if (row.status !== 'ready') return this.status(id)!;
    if (Date.now() - row.created > 10 * 60_000) throw new Error('Preview expired; create a new preview');
    const request = JSON.parse(row.request) as z.infer<typeof migrationPreviewRequest>;
    const source = this.endpoint(request.session); const target = this.endpoint(row.targetSession);
    if (!source || !target || source.runtime !== row.sourceRuntime || target.runtime !== row.targetRuntime) throw new Error('A client changed; create a new preview');
    const size = (JSON.parse(row.preview!) as MigrationResult).size!;
    this.store.transaction(() => {
      bindWorkspace?.(source, target);
      this.store.db.prepare("UPDATE migrations SET status='transferring',updated=? WHERE id=? AND status='ready'").run(Date.now(), id);
    });
    const job = this.copy(row, source, target, request.cwd, size).finally(() => this.jobs.delete(job));
    this.jobs.add(job);
    return this.status(id)!;
  }
  private async copy(row: Record, source: MigrationEndpoint, target: MigrationEndpoint, cwd: string, size: number) {
    const operation = async (endpoint: MigrationEndpoint, operation: MigrationOperation) => {
      const current = this.endpoint(endpoint.session);
      if (!current || current.runtime !== endpoint.runtime || current.ws !== endpoint.ws) throw new Error('Client disconnected');
      const result = await this.relay.request(current, operation);
      if (result.error) throw new Error(result.error); return result;
    };
    try {
      await operation(source, { kind: 'check', transfer: row.id });
      const beginning = await operation(target, { kind: 'begin', transfer: row.id, cwd, size });
      if (beginning.offset !== 0) throw new Error('Unexpected destination offset');
      let offset = 0;
      while (offset < size) {
        const chunk = await operation(source, { kind: 'read', transfer: row.id, offset });
        if (chunk.offset !== offset || !chunk.data) throw new Error('Incomplete snapshot');
        const length = Buffer.from(chunk.data, 'base64').length;
        if (!length || offset + length > size) throw new Error('Invalid snapshot chunk');
        const result = await operation(target, { kind: 'write', transfer: row.id, offset, data: chunk.data });
        if (result.offset !== offset + length) throw new Error('Unexpected destination offset');
        offset = result.offset;
        this.store.db.prepare('UPDATE migrations SET progress=?,updated=? WHERE id=?').run(offset, Date.now(), row.id);
      }
      await operation(source, { kind: 'check', transfer: row.id });
      const result = await operation(target, { kind: 'commit', transfer: row.id });
      this.store.db.prepare('UPDATE migrations SET status=?,updated=? WHERE id=?').run(result.status === 'launched' ? 'launched' : 'uncertain', Date.now(), row.id);
    } catch (error) {
      this.store.db.prepare("UPDATE migrations SET status='uncertain',error=?,updated=? WHERE id=?").run((error as Error).message.slice(0, 160), Date.now(), row.id);
    } finally {
      for (const endpoint of [source, target]) { const current = this.endpoint(endpoint.session); if (current?.ws === endpoint.ws) await this.relay.request(current, { kind: 'release', transfer: row.id }); }
    }
  }
  async close() { await Promise.all(this.jobs); }
}
