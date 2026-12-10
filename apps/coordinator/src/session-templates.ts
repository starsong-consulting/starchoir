import type { Store } from './store.ts';
import { sessionTemplateMutation, type SessionTemplate } from '../../../packages/protocol/src/session-templates.ts';
export class SessionTemplateError extends Error { constructor(public status: number, message: string) { super(message); } }
export class SessionTemplates {
  constructor(private store: Store) { store.db.exec('CREATE TABLE IF NOT EXISTS session_templates(id TEXT PRIMARY KEY,machine TEXT NOT NULL,cwd TEXT NOT NULL,name TEXT NOT NULL,labelId TEXT,revision INTEGER NOT NULL)'); }
  list() { return this.store.db.prepare('SELECT * FROM session_templates ORDER BY name COLLATE NOCASE,id').all() as unknown as SessionTemplate[]; }
  mutate(input: unknown) {
    const data = sessionTemplateMutation.parse(input);
    this.store.transaction(() => {
      const existing = this.store.db.prepare('SELECT * FROM session_templates WHERE id=?').get(data.id) as SessionTemplate | undefined;
      if ((existing?.revision ?? 0) !== data.revision) throw new SessionTemplateError(409, 'Template changed elsewhere. Reload templates before saving.');
      if (data.action === 'delete') { this.store.db.prepare('DELETE FROM session_templates WHERE id=?').run(data.id); return; }
      if (!this.store.db.prepare('SELECT 1 FROM machines WHERE id=? AND revoked=0').get(data.machine)) throw new SessionTemplateError(409, 'Template machine is unavailable. Choose an enrolled machine.');
      if (data.labelId && !this.store.db.prepare('SELECT 1 FROM labels WHERE id=?').get(data.labelId)) throw new SessionTemplateError(409, 'Template label is no longer available. Choose another label.');
      if (!existing && (this.store.db.prepare('SELECT count(*) AS n FROM session_templates').get() as { n: number }).n >= 100) throw new SessionTemplateError(409, 'Remove an unused template before saving more than 100.');
      this.store.db.prepare('INSERT INTO session_templates VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET machine=excluded.machine,cwd=excluded.cwd,name=excluded.name,labelId=excluded.labelId,revision=excluded.revision').run(data.id, data.machine, data.cwd, data.name, data.labelId, data.revision + 1);
    });
    return this.list();
  }
}
