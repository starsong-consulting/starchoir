import type { Store } from './store.ts';
import { labelMutation, type SessionLabel } from '../../../packages/protocol/src/labels.ts';
export class SessionLabelError extends Error { constructor(public status: number, message: string) { super(message); } }
export class SessionLabels {
  constructor(private store: Store) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS labels(id TEXT PRIMARY KEY,name TEXT NOT NULL,color TEXT NOT NULL,revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS conversation_labels(machine TEXT NOT NULL,localId TEXT NOT NULL,label TEXT NOT NULL,PRIMARY KEY(machine,localId));
      CREATE TABLE IF NOT EXISTS labels_clock(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL);
      INSERT OR IGNORE INTO labels_clock VALUES(1,0);`);
  }
  snapshot() {
    const labels = this.store.db.prepare('SELECT * FROM labels ORDER BY name COLLATE NOCASE,id').all() as unknown as SessionLabel[];
    const assignments = this.store.db.prepare('SELECT * FROM conversation_labels').all() as { machine: string; localId: string; label: string }[];
    return { labels, version: (this.store.db.prepare('SELECT version FROM labels_clock WHERE id=1').get() as { version: number }).version, assignments: new Map(assignments.map(row => [JSON.stringify([row.machine, row.localId]), row.label])) };
  }
  applyLaunch(id: string, machine: string, localId: string) {
    this.store.transaction(() => {
      const pending = this.store.db.prepare('SELECT label FROM launch_labels WHERE id=? AND machine=? AND applied=0').get(id, machine) as { label: string } | undefined;
      if (!pending) return;
      const exists = this.store.db.prepare('SELECT 1 FROM labels WHERE id=?').get(pending.label);
      const assigned = this.store.db.prepare('SELECT 1 FROM conversation_labels WHERE machine=? AND localId=?').get(machine, localId);
      const count = this.store.db.prepare('SELECT COUNT(*) n FROM conversation_labels').get() as { n: number };
      if (exists && !assigned && count.n >= 10000) return;
      if (exists && !assigned) { this.store.db.prepare('INSERT INTO conversation_labels VALUES(?,?,?)').run(machine, localId, pending.label); this.store.db.exec('UPDATE labels_clock SET version=version+1 WHERE id=1'); }
      this.store.db.prepare('UPDATE launch_labels SET applied=1 WHERE id=?').run(id);
    });
  }
  mutate(input: unknown) {
    const data = labelMutation.parse(input);
    this.store.transaction(() => {
      if (data.action === 'assign') this.assign(data.session, data.label);
      else {
        const existing = this.store.db.prepare('SELECT * FROM labels WHERE id=?').get(data.id) as SessionLabel | undefined;
        if ((existing?.revision ?? 0) !== data.revision) throw new SessionLabelError(409, 'Label changed elsewhere. Reopen it before saving.');
        if (data.action === 'delete') {
          this.store.db.prepare('DELETE FROM conversation_labels WHERE label=?').run(data.id); this.store.db.prepare('DELETE FROM labels WHERE id=?').run(data.id);
        } else {
          const labels = this.store.db.prepare('SELECT id,name FROM labels').all() as { id: string; name: string }[];
          if (labels.some(label => label.id !== data.id && label.name.toLowerCase() === data.name.toLowerCase())) throw new SessionLabelError(409, 'A label with that name already exists.');
          if (!existing && labels.length >= 100) throw new SessionLabelError(409, 'The limit is 100 labels. Remove an unused label first.');
          this.store.db.prepare('INSERT INTO labels VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,color=excluded.color,revision=excluded.revision').run(data.id, data.name, data.color, data.revision + 1);
          if (data.session) this.assign(data.session, data.id);
        }
      }
      this.store.db.exec('UPDATE labels_clock SET version=version+1 WHERE id=1');
    });
  }
  private assign(id: string, label: string | null) {
    const session = this.store.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(id) as { machine: string; localId: string } | undefined;
    if (!session) throw new SessionLabelError(404, 'Conversation no longer available.');
    if (label === null) { this.store.db.prepare('DELETE FROM conversation_labels WHERE machine=? AND localId=?').run(session.machine, session.localId); return; }
    if (!this.store.db.prepare('SELECT id FROM labels WHERE id=?').get(label)) throw new SessionLabelError(404, 'Label no longer available.');
    const assigned = this.store.db.prepare('SELECT label FROM conversation_labels WHERE machine=? AND localId=?').get(session.machine, session.localId);
    const count = this.store.db.prepare('SELECT COUNT(*) n FROM conversation_labels').get() as { n: number };
    if (!assigned && count.n >= 10000) throw new SessionLabelError(409, 'Conversation label capacity reached.');
    this.store.db.prepare('INSERT INTO conversation_labels VALUES(?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET label=excluded.label').run(session.machine, session.localId, label);
  }
}
