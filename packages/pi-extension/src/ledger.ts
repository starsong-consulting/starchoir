import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { privateDir, privateFile, writePrivate, hash } from '../../protocol/src/local.ts';
import { command, COMMAND_TTL, type Command, type Outcome } from '../../protocol/src/index.ts';

/** Durable intent before invocation. High-water marks outlive evicted individual results. */
export class Ledger {
  db: DatabaseSync;
  constructor(dir: string, private capacity = 1000) {
    privateDir(dir);
    const file = join(dir, 'ledger.sqlite');
    try { writePrivate(file, '', true); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    privateFile(file);
    this.db = new DatabaseSync(file);
    try {
      // WAL transitions can report BUSY immediately even with busy_timeout set. Retry only
      // idempotent initialization, with one bounded deadline shared across all statements.
      const deadline = performance.now() + 5000;
      const wait = new Int32Array(new SharedArrayBuffer(4));
      for (const sql of [
        'PRAGMA journal_mode=WAL',
        'PRAGMA synchronous=FULL',
        'CREATE TABLE IF NOT EXISTS pi_context(session TEXT NOT NULL,model TEXT NOT NULL,tokens INTEGER NOT NULL,PRIMARY KEY(session,model))',
        'CREATE TABLE IF NOT EXISTS runtimes(id TEXT PRIMARY KEY,high INTEGER NOT NULL,seen INTEGER NOT NULL)',
        'CREATE TABLE IF NOT EXISTS ledger(runtime TEXT NOT NULL,id TEXT NOT NULL,seq INTEGER NOT NULL,hash TEXT NOT NULL,outcome TEXT,PRIMARY KEY(runtime,id))',
        'CREATE TABLE IF NOT EXISTS held_peers(runtime TEXT NOT NULL,id TEXT NOT NULL,frame TEXT NOT NULL,started INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(runtime,id))',
        `CREATE TRIGGER IF NOT EXISTS release_peer AFTER UPDATE OF outcome ON ledger WHEN NEW.outcome IS NOT NULL AND NEW.outcome <> 'uncertain'
          BEGIN DELETE FROM held_peers WHERE runtime=NEW.runtime AND id=NEW.id; END`,
      ]) {
        for (;;) {
          const remaining = Math.max(0, Math.ceil(deadline - performance.now()));
          this.db.exec(`PRAGMA busy_timeout=${remaining}`);
          try { this.db.exec(sql); break; }
          catch (error) {
            const code = (error as { errcode?: number }).errcode;
            if (code === undefined || ![5, 6].includes(code & 0xff) || performance.now() >= deadline) throw error;
            Atomics.wait(wait, 0, 0, Math.min(25, deadline - performance.now()));
          }
        }
      }
      this.db.exec('PRAGMA busy_timeout=5000');
    } catch (error) { this.db.close(); throw error; }
  }
  receipts(runtime: string, commands: { id: string; seq: number }[]) {
    const lookup = this.db.prepare('SELECT outcome FROM ledger WHERE runtime=? AND id=? AND seq=?');
    return commands.flatMap(command => { const row = lookup.get(runtime, command.id, command.seq) as { outcome: Outcome | null } | undefined; return row ? [{ ...command, outcome: row.outcome }] : []; });
  }
  private reserve(frame: Command, runtime: string, localId: string, now: number, holdPeer = false): Outcome | undefined {
    if (frame.runtime !== runtime || frame.localId !== localId) return 'rejected_scope';
    const fingerprint = hash(JSON.stringify(frame));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db.prepare('SELECT hash,outcome FROM ledger WHERE runtime=? AND id=?').get(runtime, frame.id) as { hash: string; outcome: Outcome | null } | undefined;
      if (existing) {
        this.db.exec('COMMIT');
        return existing.hash === fingerprint ? existing.outcome ?? 'uncertain' : 'rejected_replay';
      }
      if (frame.expiresAt < now || frame.issuedAt > now + 5000 || frame.expiresAt - frame.issuedAt > COMMAND_TTL || frame.expiresAt < frame.issuedAt) { this.db.exec('COMMIT'); return 'rejected_expired'; }
      const row = this.db.prepare('SELECT high FROM runtimes WHERE id=?').get(runtime) as { high: number } | undefined;
      if (row && frame.seq <= row.high) { this.db.exec('COMMIT'); return 'rejected_replay'; }
      // Retired runtime data may expire; live runtime UUIDs are never reused after shutdown.
      this.db.prepare('DELETE FROM runtimes WHERE seen<? AND id<>? AND id NOT IN (SELECT runtime FROM held_peers)').run(now - 30 * 86400_000, runtime);
      this.db.exec('DELETE FROM ledger WHERE runtime NOT IN (SELECT id FROM runtimes)');
      this.db.prepare('INSERT INTO runtimes VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET high=excluded.high,seen=excluded.seen').run(runtime, frame.seq, now);
      this.db.prepare('INSERT INTO ledger VALUES (?,?,?,?,NULL)').run(runtime, frame.id, frame.seq, fingerprint);
      if (holdPeer) this.db.prepare('INSERT INTO held_peers(runtime,id,frame) VALUES (?,?,?)').run(runtime, frame.id, JSON.stringify(frame));
      this.db.prepare('DELETE FROM ledger WHERE runtime=? AND id NOT IN (SELECT id FROM ledger WHERE runtime=? ORDER BY seq DESC LIMIT ?) AND id NOT IN (SELECT id FROM held_peers WHERE runtime=?)').run(runtime, runtime, this.capacity, runtime);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  holdPeer(frame: Command, runtime: string, localId: string) {
    if (!frame.peer || frame.peer.id !== frame.id || (frame.control.kind !== 'steer' && frame.control.kind !== 'follow_up')) return 'rejected_scope';
    return this.reserve(frame, runtime, localId, Date.now(), true);
  }
  deliverHeldPeer(ref: Pick<Command, 'runtime' | 'id' | 'seq'>, machine: string, localId: string, invoke: (frame: Command) => Outcome): Outcome | null {
    const { runtime, id, seq } = ref;
    const row = this.db.prepare(`SELECT l.hash,l.outcome,h.frame,h.started FROM ledger l LEFT JOIN held_peers h USING(runtime,id)
      WHERE l.runtime=? AND l.id=? AND l.seq=?`).get(runtime, id, seq) as { hash: string; outcome: Outcome | null; frame: string | null; started: number | null } | undefined;
    if (!row?.frame || row.started || row.outcome) return row?.outcome ?? null;
    if (hash(row.frame) !== row.hash) return null;
    const frame = command.parse(JSON.parse(row.frame));
    if (frame.runtime !== runtime || frame.id !== id || frame.seq !== seq || frame.localId !== localId || frame.peer?.id !== id ||
        frame.peer.recipient.machine !== machine || frame.peer.recipient.localId !== localId || frame.peer.recipient.runtime !== runtime ||
        (frame.control.kind !== 'steer' && frame.control.kind !== 'follow_up')) return null;
    // Commit the handoff boundary before calling Pi. A crash from here on must never trigger a second invocation.
    if (!this.db.prepare('UPDATE held_peers SET started=1 WHERE runtime=? AND id=? AND started=0').run(runtime, id).changes) return null;
    let outcome: Outcome;
    try { outcome = invoke(frame); } catch { outcome = 'uncertain'; }
    return this.finish(frame, runtime, outcome);
  }
  private finish(frame: Command, runtime: string, result: Outcome): Outcome {
    this.db.prepare('UPDATE ledger SET outcome=? WHERE runtime=? AND id=?').run(result, runtime, frame.id);
    return result;
  }
  execute(frame: Command, runtime: string, localId: string, invoke: () => Outcome, now = Date.now()): Outcome {
    const previous = this.reserve(frame, runtime, localId, now);
    if (previous !== undefined) return previous;
    let result: Outcome;
    try { result = invoke(); } catch { result = 'uncertain'; }
    return this.finish(frame, runtime, result);
  }
  async executeAsync(frame: Command, runtime: string, localId: string, invoke: () => Promise<Outcome>, now = Date.now()): Promise<Outcome> {
    const previous = this.reserve(frame, runtime, localId, now);
    if (previous !== undefined) return previous;
    let result: Outcome;
    try { result = await invoke(); } catch { result = 'uncertain'; }
    return this.finish(frame, runtime, result);
  }
  async executeHumanBatch(frames: Command[], runtime: string, localId: string, invoke: () => Promise<Outcome>): Promise<Outcome[]> {
    // Reserve every original ID before touching the harness. A previous or uncertain
    // member is a barrier, never an invitation to replay the other members.
    const now = Date.now();
    const prior = frames.map(frame => this.reserve(frame, runtime, localId, now));
    let outcome: Outcome = 'rejected_scope';
    if (prior.every(value => value === undefined)) {
      try { outcome = await invoke(); } catch { outcome = 'uncertain'; }
    }
    return frames.map((frame, i) => prior[i] ?? this.finish(frame, runtime, outcome));
  }
  close() { this.db.close(); }
}
