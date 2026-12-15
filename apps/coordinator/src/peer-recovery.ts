import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Outcome } from '../../../packages/protocol/src/index.ts';

type Ref = { runtime: string; id: string; seq: number };
type Receipt = { id: string; seq: number; outcome: Outcome | null };

// A fresh runtime may finish only a previously routed peer input for this exact conversation.
// Ordinary command receipts remain scoped to the original runtime.
export class PeerRecovery {
  private cursor = 0;
  private pending = new Map<string, Ref>();
  private request?: string;
  constructor(private db: DatabaseSync, private machine: string, private localId: string, private send: (frame: string) => void) {}

  next() {
    const rows = this.db.prepare(`SELECT c.rowid AS cursor,c.runtime,c.id,c.seq FROM commands c JOIN peer_routes r ON r.id=c.id AND r.recipient=c.session
      WHERE c.rowid>? AND c.status IN ('uncertain','unconfirmed') AND c.kind IN ('steer','follow_up')
        AND c.session=? || '/' || c.runtime || '/' || ?
        AND NOT EXISTS (SELECT 1 FROM sessions WHERE id=c.session AND status='online')
      ORDER BY c.rowid LIMIT 20`).all(this.cursor, this.machine, this.localId) as (Ref & { cursor: number })[];
    if (!rows.length) return;
    this.cursor = rows.at(-1)!.cursor;
    const commands = rows.map(({ runtime, id, seq }) => ({ runtime, id, seq }));
    this.pending = new Map(commands.map(ref => [ref.id, ref]));
    this.request = randomUUID();
    this.send(JSON.stringify({ v: 1, type: 'resume_peers', id: this.request, commands }));
  }

  receive(id: string, receipts: Receipt[], settled: (id: string, outcome: Outcome) => void) {
    if (id !== this.request) return false;
    const finish = this.db.prepare(`UPDATE commands SET status=? WHERE id=? AND runtime=? AND seq=? AND status IN ('uncertain','unconfirmed')`);
    for (const receipt of receipts) {
      const ref = this.pending.get(receipt.id);
      if (!ref || ref.seq !== receipt.seq) throw new Error('Wrong peer recovery scope');
      this.pending.delete(receipt.id);
      if (receipt.outcome && receipt.outcome !== 'uncertain' && finish.run(receipt.outcome, ref.id, ref.runtime, ref.seq).changes) settled(ref.id, receipt.outcome);
    }
    this.pending.clear(); this.request = undefined;
    this.next();
    return true;
  }
}
