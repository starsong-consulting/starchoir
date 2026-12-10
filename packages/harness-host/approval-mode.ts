import type { DatabaseSync } from 'node:sqlite';
import { approvalMode, type ApprovalMode } from '../protocol/src/approval-mode.ts';
import type { NativeHarness } from '../protocol/src/native-harness.ts';

export function approvalModeStore(db: DatabaseSync, machine: string, kind: NativeHarness) {
  db.exec('CREATE TABLE IF NOT EXISTS native_approval_mode(machine TEXT,kind TEXT,id TEXT,mode TEXT NOT NULL,PRIMARY KEY(machine,kind,id))');
  return {
    read(id: string) {
      const row = db.prepare('SELECT mode FROM native_approval_mode WHERE machine=? AND kind=? AND id=?').get(machine, kind, id);
      return row && approvalMode.parse(row.mode);
    },
    write(id: string, mode: ApprovalMode) {
      db.prepare('INSERT OR REPLACE INTO native_approval_mode VALUES (?,?,?,?)').run(machine, kind, id, mode);
    },
  };
}
