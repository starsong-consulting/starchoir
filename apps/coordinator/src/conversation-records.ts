import { MAX_CONVERSATION_RECORDS, type ConversationRecord, type RecordOperation, type RecordResult } from '../../../packages/protocol/src/conversation-records.ts';
import { hash } from '../../../packages/protocol/src/local.ts';
import type { Store } from './store.ts';

export class ConversationRecords {
  constructor(private store: Store) {}

  // Resolve only coordinator-confirmed seamless switches. Ordinary archive links
  // are independent conversations. The switch's persisted cutover bit is the
  // authority fence, including while the old runtime is still connected.
  private owner(session: string) {
    const db = this.store.db;
    const address = db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(session) as { machine: string; localId: string } | undefined;
    if (!address) return;
    const { machine, localId } = address;
    const retired = db.prepare('SELECT 1 FROM launch_handoffs h JOIN harness_switches s USING(id) WHERE h.machine=? AND h.source=? AND s.switched=1').get(machine, localId);
    if (retired) return;
    const incoming = db.prepare(`SELECT s.destination,s.phase,s.switched,root.localId FROM launch_handoffs h JOIN harness_switches s USING(id)
      LEFT JOIN sessions root ON root.id=s.logical AND root.machine=h.machine WHERE h.machine=? AND h.destination=? AND (s.switched=1 OR s.phase<>'stopped')`).get(machine, localId);
    if (!incoming) return address;
    if (typeof incoming.localId !== 'string' || !incoming.switched || (incoming.phase !== 'complete' && incoming.phase !== 'stopped' && session !== incoming.destination)) return;
    return { machine, localId: incoming.localId };
  }

  apply(session: string, op: RecordOperation): RecordResult {
    return this.store.transaction(() => {
      const owner = this.owner(session);
      if (!owner) return { kind: 'error', error: 'denied' };
      const { machine, localId } = owner;
      const db = this.store.db;
      const row = db.prepare('SELECT revision,records,lastMutation FROM conversation_records WHERE machine=? AND localId=?').get(machine, localId);
      const records: ConversationRecord[] = row ? JSON.parse(String(row.records)) : [];
      const revision = Number(row?.revision ?? 0);
      if (op.action === 'list') return { kind: 'records', revision, records };
      const index = records.findIndex(r => r.key === op.key);
      if (op.action === 'read') return index < 0 ? { kind: 'error', error: 'not_found' } : { kind: 'records', revision, records: [records[index]] };
      // The validated schema gives a canonical field order. Include the CAS
      // revision so a delayed retry after removal/recreation cannot apply again.
      const digest = hash(JSON.stringify(op));
      if (row?.lastMutation === digest) return { kind: 'records', revision, records };
      if (revision !== op.expectedRevision) return { kind: 'error', error: 'conflict' };
      if (op.action === 'create') {
        if (index >= 0) return { kind: 'error', error: 'conflict' };
        if (records.length >= MAX_CONVERSATION_RECORDS) return { kind: 'error', error: 'limited' };
        records.push({ key: op.key, kind: op.kind, value: op.value });
      } else {
        if (index < 0) return { kind: 'error', error: 'not_found' };
        if (op.action === 'remove') records.splice(index, 1);
        else records[index] = { key: op.key, kind: op.kind, value: op.value };
      }
      if (!row && Number(db.prepare('SELECT count(*) n FROM conversation_records').get()!.n) >= 10000) return { kind: 'error', error: 'limited' };
      db.prepare(`INSERT INTO conversation_records VALUES (?,?,?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET
        revision=excluded.revision, records=excluded.records, lastMutation=excluded.lastMutation`).run(machine, localId, revision + 1, JSON.stringify(records), digest);
      return { kind: 'records', revision: revision + 1, records };
    });
  }
}
