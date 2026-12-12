import type { Store } from './store.ts';

export class DeleteConversationError extends Error {
  constructor(readonly status: number) { super('Conversation cannot be deleted'); }
}

/** Remove coordinator records for one machine/conversation, never the Pi host's session files. */
export function deleteConversation(store: Store, id: string, isLive: (id: string) => boolean) {
  return store.transaction(() => {
    const selected = store.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(id) as { machine: string; localId: string } | undefined;
    if (!selected) throw new DeleteConversationError(404);
    const { machine, localId } = selected;
    const sessions = store.db.prepare('SELECT id,runtime,summary FROM sessions WHERE machine=? AND localId=?').all(machine, localId) as { id: string; runtime: string; summary: string }[];
    if (sessions.some(s => store.db.prepare('SELECT 1 FROM harness_switches WHERE source=? OR destination=?').get(s.id,s.id))) throw new DeleteConversationError(409);
    if (sessions.some(session => isLive(session.id))) throw new DeleteConversationError(409);
    const migrationQuery = `SELECT id,status FROM migrations WHERE targetSession IN (SELECT id FROM sessions WHERE machine=? AND localId=?) OR json_extract(request,'$.session') IN (SELECT id FROM sessions WHERE machine=? AND localId=?)`;
    const migrations = store.db.prepare(migrationQuery).all(machine, localId, machine, localId) as { id: string; status: string }[];
    if (migrations.some(row => row.status === 'previewing' || row.status === 'transferring')) throw new DeleteConversationError(409);
    const jobIds = new Set((store.db.prepare('SELECT id FROM reload_jobs WHERE machine=? AND localId=?').all(machine, localId) as { id: string }[]).map(row => row.id));
    for (const batch of store.db.prepare('SELECT id,jobs FROM reload_batches').all() as { id: string; jobs: string }[]) {
      const jobs = JSON.parse(batch.jobs) as string[];
      const remaining = jobs.filter(job => !jobIds.has(job));
      if (remaining.length !== jobs.length) {
        if (remaining.length) store.db.prepare('UPDATE reload_batches SET jobs=? WHERE id=?').run(JSON.stringify(remaining), batch.id);
        else store.db.prepare('DELETE FROM reload_batches WHERE id=?').run(batch.id);
      }
    }
    const bySession = 'SELECT id FROM sessions WHERE machine=? AND localId=?';
    const parameters = [machine, localId] as const;
    store.db.prepare('DELETE FROM launch_handoffs WHERE machine=? AND (source=? OR destination=?)').run(machine, localId, localId);
    for (const session of sessions) {
      const launchId = (JSON.parse(session.summary) as { launchId?: unknown }).launchId;
      if (typeof launchId === 'string') {
        store.db.prepare('DELETE FROM launch_labels WHERE id=?').run(launchId);
        store.db.prepare('DELETE FROM launches WHERE id=?').run(launchId);
      }
    }
    store.db.prepare(`DELETE FROM launch_labels WHERE id IN (SELECT id FROM commands WHERE session IN (${bySession}))`).run(...parameters);
    store.db.prepare(`DELETE FROM launches WHERE id IN (SELECT id FROM commands WHERE session IN (${bySession}))`).run(...parameters);
    // Route keys retain the conversation identity even after their session rows expire.
    const routeConversation = (column: string) => `(${column} IN (${bySession}) OR (substr(${column}, 1, length(?) + 1)=? || '/' AND substr(${column}, length(?) + 39)=?))`;
    store.db.prepare(`DELETE FROM peer_routes WHERE ${routeConversation('sender')} OR ${routeConversation('recipient')}`).run(...parameters, machine, machine, machine, localId, ...parameters, machine, machine, machine, localId);
    store.db.prepare(`DELETE FROM native_approval_attempts WHERE session IN (${bySession})`).run(...parameters);
    store.db.prepare(`DELETE FROM commands WHERE ${routeConversation('session')}`).run(...parameters, machine, machine, machine, localId);
    store.db.prepare('DELETE FROM reload_jobs WHERE machine=? AND localId=?').run(...parameters);
    for (const migration of migrations) store.db.prepare('DELETE FROM migrations WHERE id=?').run(migration.id);
    const projectAssignment = store.db.prepare('DELETE FROM project_assignments WHERE machine=? AND localId=?').run(machine, localId);
    if (projectAssignment.changes) store.db.prepare("UPDATE project_meta SET value=CAST(value AS INTEGER)+1 WHERE key='revision'").run();
    store.db.prepare('DELETE FROM content_lineage WHERE lineage=?').run(`${machine}/${localId}`);
    store.db.prepare('DELETE FROM content_tool_lineage WHERE lineage=?').run(`${machine}/${localId}`);
    store.db.prepare('DELETE FROM archive_search_rows WHERE machine=? AND localId=?').run(machine, localId);
    store.db.prepare('DELETE FROM archive_search_state WHERE machine=? AND localId=?').run(machine, localId);
    store.db.prepare('DELETE FROM agy_skip_approvals WHERE machine=? AND localId=?').run(...parameters);
    store.db.prepare('DELETE FROM conversation_records WHERE machine=? AND localId=?').run(...parameters);
    store.db.prepare('DELETE FROM session_recency WHERE machine=? AND localId=?').run(...parameters);
    store.db.prepare('DELETE FROM session_todos WHERE machine=? AND localId=?').run(...parameters);
    store.db.prepare('DELETE FROM session_reviews WHERE machine=? AND localId=?').run(...parameters);
    store.db.prepare('DELETE FROM session_suggestions WHERE machine=? AND localId=?').run(...parameters);
    store.db.prepare('DELETE FROM focus_dismissals WHERE machine=? AND localId=?').run(...parameters);
    store.db.prepare('DELETE FROM resume_tmux_names WHERE machine=? AND localId=?').run(...parameters);
    store.db.prepare('DELETE FROM conversation_tags WHERE machine=? AND localId=?').run(...parameters);
    const labels = store.db.prepare('DELETE FROM conversation_labels WHERE machine=? AND localId=?').run(...parameters);
    if (labels.changes) store.db.exec('UPDATE labels_clock SET version=version+1 WHERE id=1');
    store.db.prepare('DELETE FROM sessions WHERE machine=? AND localId=?').run(...parameters);
    for (const session of sessions) store.db.prepare('DELETE FROM counters WHERE runtime=? AND NOT EXISTS (SELECT 1 FROM sessions WHERE runtime=?) AND NOT EXISTS (SELECT 1 FROM commands WHERE runtime=?)').run(session.runtime, session.runtime, session.runtime);
    return sessions.map(session => session.id);
  });
}
