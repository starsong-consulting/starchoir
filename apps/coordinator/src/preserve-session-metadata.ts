import type { Store } from './store.ts';
import { carryTags } from './tags.ts';

// A forced reload of a never-saved native conversation restarts it fresh, like a new session.
export function isNewSessionReplacement(store: Store, machine: string, source: string, command: string, kind: 'new_session' | 'fork' = 'new_session') {
  return !!store.db.prepare(`SELECT 1 FROM commands c JOIN sessions s ON s.id=c.session
    WHERE c.id=? AND c.kind IN (?,?) AND s.machine=? AND s.localId=?`).get(command, kind, kind === 'new_session' ? 'reload' : kind, machine, source);
}

export function preserveSessionMetadata(store: Store, machine: string, source: string, target: string) {
  carryTags(store, machine, source, target);
  store.db.prepare('INSERT OR IGNORE INTO profile_assignments(scope,profile) SELECT ?,profile FROM profile_assignments WHERE scope=?')
    .run(`session:${JSON.stringify([machine, target])}`, `session:${JSON.stringify([machine, source])}`);
  store.db.prepare('INSERT OR IGNORE INTO repo_profile_assignments(scope,snapshot) SELECT ?,snapshot FROM repo_profile_assignments WHERE scope=?')
    .run(`session:${JSON.stringify([machine, target])}`, `session:${JSON.stringify([machine, source])}`);
  const labels = store.db.prepare(`INSERT OR IGNORE INTO conversation_labels(machine,localId,label)
    SELECT machine,?,label FROM conversation_labels WHERE machine=? AND localId=? AND EXISTS (SELECT 1 FROM labels WHERE id=conversation_labels.label)`).run(target, machine, source);
  if (labels.changes) store.db.exec('UPDATE labels_clock SET version=version+1 WHERE id=1');

  const projects = store.db.prepare(`INSERT OR IGNORE INTO project_assignments(machine,localId,projectId,source,updated)
    SELECT machine,?,projectId,source,updated FROM project_assignments WHERE machine=? AND localId=? AND EXISTS (SELECT 1 FROM projects WHERE id=project_assignments.projectId)`).run(target, machine, source);
  if (projects.changes) store.db.prepare(`INSERT INTO project_meta(key,value) VALUES('revision','1')
    ON CONFLICT(key) DO UPDATE SET value=CAST(value AS INTEGER)+1`).run();

  for (const table of ['session_recency', 'resume_tmux_names', 'service_conversations'] as const) {
    const columns = table === 'session_recency' ? 'entry' : table === 'resume_tmux_names' ? 'name' : undefined;
    if (columns) store.db.prepare(`INSERT OR IGNORE INTO ${table}(machine,localId,${columns}) SELECT machine,?,${columns} FROM ${table} WHERE machine=? AND localId=?`).run(target, machine, source);
    else store.db.prepare(`INSERT OR IGNORE INTO ${table}(machine,localId) SELECT machine,? FROM ${table} WHERE machine=? AND localId=?`).run(target, machine, source);
  }
}
