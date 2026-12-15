import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { privateDir, privateFile, writePrivate, secret, hash } from '../../../packages/protocol/src/local.ts';

/** How many session conversation lineages keep their last entries on disk. */
export const PERSISTED_LINEAGES = 100;
export const COMMAND_LEDGER_LIMIT = 100_000;
export const DEFERRED_RELOAD_OWNER_PREFIX = 'reload-job/';
const RELOAD_REFUSAL_RETENTION_MS = 60 * 60_000;
export class Store {
  db: DatabaseSync;
  constructor(public dir: string) {
    privateDir(dir);
    const file = join(dir, 'coordinator.sqlite');
    if (!existsSync(file)) writePrivate(file, '', true);
    privateFile(file);
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS machines(id TEXT PRIMARY KEY,label TEXT NOT NULL,publicKey TEXT NOT NULL,revoked INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS enrollments(hash TEXT PRIMARY KEY,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS voice_machines(machine TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS profile_library(id INTEGER PRIMARY KEY,revision INTEGER NOT NULL,library TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS profile_assignments(scope TEXT PRIMARY KEY,profile TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS repo_profile_assignments(scope TEXT PRIMARY KEY,snapshot TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS peer_machines(machine TEXT PRIMARY KEY,enabled INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS peer_restrictions(machine TEXT PRIMARY KEY,followUpOnly INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS linked_bridges(machine TEXT PRIMARY KEY,enabled INTEGER NOT NULL DEFAULT 0,origin TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS service_conversations(machine TEXT NOT NULL,localId TEXT NOT NULL,PRIMARY KEY(machine,localId));
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,machine TEXT NOT NULL,runtime TEXT NOT NULL,localId TEXT NOT NULL,summary TEXT NOT NULL,lastSeen INTEGER NOT NULL,status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS commands(id TEXT PRIMARY KEY,session TEXT NOT NULL,runtime TEXT NOT NULL,seq INTEGER NOT NULL,kind TEXT NOT NULL,contentHash TEXT NOT NULL,length INTEGER NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,status TEXT NOT NULL,requestHash TEXT NOT NULL,owner TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS peer_routes(id TEXT PRIMARY KEY,sender TEXT NOT NULL,recipient TEXT NOT NULL,threadId TEXT NOT NULL,replyTo TEXT);
      CREATE TABLE IF NOT EXISTS dispatcher_requests(command TEXT PRIMARY KEY,session TEXT NOT NULL,at INTEGER NOT NULL,outcome TEXT,text TEXT,turn TEXT);
      CREATE INDEX IF NOT EXISTS dispatcher_session ON dispatcher_requests(session);
      CREATE TABLE IF NOT EXISTS operator_inputs(command TEXT PRIMARY KEY,session TEXT NOT NULL,user TEXT NOT NULL,at INTEGER NOT NULL,excerpt TEXT,active INTEGER NOT NULL DEFAULT 0,turn TEXT);
      CREATE TABLE IF NOT EXISTS agy_skip_approvals(machine TEXT NOT NULL,localId TEXT NOT NULL,PRIMARY KEY(machine,localId));
      CREATE TABLE IF NOT EXISTS peer_grants(machine TEXT NOT NULL,localId TEXT NOT NULL,target TEXT NOT NULL,kind TEXT NOT NULL,PRIMARY KEY(machine,localId,target,kind));
      CREATE TABLE IF NOT EXISTS thread_resume_offers(scoped TEXT PRIMARY KEY,offer TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS family_ends(id TEXT PRIMARY KEY,machine TEXT NOT NULL,localId TEXT NOT NULL,owner TEXT NOT NULL,created INTEGER NOT NULL,UNIQUE(machine,localId));
      CREATE TABLE IF NOT EXISTS native_approval_attempts(session TEXT PRIMARY KEY,id TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS launches(id TEXT PRIMARY KEY,requestHash TEXT NOT NULL,tmuxSession TEXT NOT NULL,created INTEGER NOT NULL,status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reload_batches(id TEXT PRIMARY KEY,owner TEXT NOT NULL,requestHash TEXT NOT NULL,jobs TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS reload_jobs(id TEXT PRIMARY KEY,session TEXT NOT NULL,machine TEXT NOT NULL,runtime TEXT NOT NULL,localId TEXT NOT NULL,owner TEXT NOT NULL,status TEXT NOT NULL,command TEXT,created INTEGER NOT NULL,updated INTEGER NOT NULL,lastSeen INTEGER NOT NULL,attempts INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS reload_jobs_session ON reload_jobs(session,status);
      CREATE TABLE IF NOT EXISTS wakeups(id TEXT PRIMARY KEY,machine TEXT NOT NULL,localId TEXT NOT NULL,runtime TEXT NOT NULL,session TEXT NOT NULL,owner TEXT NOT NULL,note TEXT NOT NULL,dueAt INTEGER NOT NULL,endSession INTEGER NOT NULL,status TEXT NOT NULL,command TEXT,reason TEXT,created INTEGER NOT NULL,updated INTEGER NOT NULL,attempts INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS wakeups_conversation ON wakeups(machine,localId,status);
      CREATE TABLE IF NOT EXISTS reload_kind_migration(id INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS migrations(id TEXT PRIMARY KEY,requestHash TEXT NOT NULL,request TEXT NOT NULL,sourceRuntime TEXT NOT NULL,targetSession TEXT NOT NULL,targetRuntime TEXT NOT NULL,status TEXT NOT NULL,preview TEXT,progress INTEGER NOT NULL,error TEXT,created INTEGER NOT NULL,updated INTEGER NOT NULL,owner TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS launch_paths(path TEXT PRIMARY KEY,updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS resume_tmux_names(machine TEXT NOT NULL,localId TEXT NOT NULL,name TEXT NOT NULL,PRIMARY KEY(machine,localId));
      CREATE TABLE IF NOT EXISTS harness_switches(id TEXT PRIMARY KEY,logical TEXT NOT NULL,source TEXT NOT NULL,destination TEXT,cwd TEXT NOT NULL,workspace TEXT NOT NULL,phase TEXT NOT NULL,reason TEXT NOT NULL,pointer TEXT NOT NULL,ending TEXT NOT NULL,switched INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS switch_source ON harness_switches(source);
      CREATE INDEX IF NOT EXISTS switch_destination ON harness_switches(destination);
      CREATE TABLE IF NOT EXISTS switch_inputs(id TEXT PRIMARY KEY,handoff TEXT NOT NULL,digest TEXT NOT NULL,text TEXT NOT NULL,command TEXT NOT NULL,status TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS switch_fifo ON switch_inputs(handoff);
      CREATE TABLE IF NOT EXISTS launch_handoffs(id TEXT PRIMARY KEY,machine TEXT NOT NULL,source TEXT NOT NULL,harness TEXT NOT NULL,destination TEXT,sourceSession TEXT,destinationSession TEXT,piSessionFile TEXT);
      CREATE TABLE IF NOT EXISTS conversation_tags(machine TEXT NOT NULL,localId TEXT NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,inherit INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(machine,localId,key));
      CREATE INDEX IF NOT EXISTS conversation_tags_by_value ON conversation_tags(machine,key,value);
      CREATE TABLE IF NOT EXISTS launch_labels(id TEXT PRIMARY KEY,machine TEXT NOT NULL,label TEXT NOT NULL,applied INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS pinned_sessions(machine TEXT NOT NULL,localId TEXT NOT NULL,position INTEGER NOT NULL,PRIMARY KEY(machine,localId));
      CREATE TABLE IF NOT EXISTS focus_dismissals(machine TEXT NOT NULL,localId TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(machine,localId));
      CREATE TABLE IF NOT EXISTS session_todos(machine TEXT NOT NULL,localId TEXT NOT NULL,tasks TEXT NOT NULL,updatedAt INTEGER NOT NULL,PRIMARY KEY(machine,localId));
      CREATE TABLE IF NOT EXISTS session_reviews(machine TEXT NOT NULL,localId TEXT NOT NULL,lastCompletedAt INTEGER NOT NULL DEFAULT 0,lastReviewedAt INTEGER NOT NULL DEFAULT 0,lastExcerpt TEXT NOT NULL DEFAULT '',writtenFiles INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(machine,localId));
      CREATE TABLE IF NOT EXISTS session_suggestions(id TEXT PRIMARY KEY,machine TEXT NOT NULL,localId TEXT NOT NULL,kind TEXT NOT NULL,text TEXT NOT NULL,at INTEGER NOT NULL,dismissed INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS session_suggestions_conv ON session_suggestions(machine,localId,dismissed);
      CREATE TABLE IF NOT EXISTS session_recency(machine TEXT NOT NULL,localId TEXT NOT NULL,entry TEXT NOT NULL,PRIMARY KEY(machine,localId));
      CREATE TABLE IF NOT EXISTS conversation_records(machine TEXT NOT NULL,localId TEXT NOT NULL,revision INTEGER NOT NULL,records TEXT NOT NULL,lastMutation TEXT NOT NULL,PRIMARY KEY(machine,localId));
      CREATE INDEX IF NOT EXISTS handoff_source ON launch_handoffs(machine,source);
      CREATE INDEX IF NOT EXISTS handoff_destination ON launch_handoffs(machine,destination);
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,parentId TEXT,name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,updated INTEGER NOT NULL,source TEXT NOT NULL,brettoCardId TEXT,brettoListId TEXT,syncState TEXT NOT NULL DEFAULT 'local');
      CREATE INDEX IF NOT EXISTS projects_parent ON projects(parentId);
      CREATE TABLE IF NOT EXISTS project_assignments(machine TEXT NOT NULL,localId TEXT NOT NULL,projectId TEXT NOT NULL,source TEXT NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(machine,localId));
      CREATE TABLE IF NOT EXISTS project_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS sessions_conversation ON sessions(machine,localId);
      CREATE TABLE IF NOT EXISTS counters(runtime TEXT PRIMARY KEY,seq INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS browser_sessions(hash TEXT PRIMARY KEY,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS content_lineage(lineage TEXT PRIMARY KEY,updated INTEGER NOT NULL,rows TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS content_tool_lineage(lineage TEXT PRIMARY KEY,updated INTEGER NOT NULL,rows TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS archive_search_rows(id INTEGER PRIMARY KEY,machine TEXT NOT NULL,localId TEXT NOT NULL,entryId TEXT NOT NULL,at INTEGER NOT NULL,source TEXT NOT NULL,body TEXT NOT NULL,UNIQUE(machine,localId,entryId));
      CREATE TABLE IF NOT EXISTS archive_search_state(machine TEXT NOT NULL,localId TEXT NOT NULL,complete INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL,PRIMARY KEY(machine,localId));
      CREATE VIRTUAL TABLE IF NOT EXISTS archive_search_fts USING fts5(machine UNINDEXED,localId UNINDEXED,entryId UNINDEXED,at UNINDEXED,source UNINDEXED,body,tokenize='trigram');
      CREATE TRIGGER IF NOT EXISTS archive_search_rows_insert AFTER INSERT ON archive_search_rows BEGIN
        INSERT INTO archive_search_fts(rowid,machine,localId,entryId,at,source,body) VALUES(new.id,new.machine,new.localId,new.entryId,new.at,new.source,new.body);
      END;
      CREATE TRIGGER IF NOT EXISTS archive_search_rows_delete AFTER DELETE ON archive_search_rows BEGIN
        DELETE FROM archive_search_fts WHERE rowid=old.id;
      END;
      CREATE TRIGGER IF NOT EXISTS archive_search_rows_update AFTER UPDATE ON archive_search_rows BEGIN
        DELETE FROM archive_search_fts WHERE rowid=old.id;
        INSERT INTO archive_search_fts(rowid,machine,localId,entryId,at,source,body) VALUES(new.id,new.machine,new.localId,new.entryId,new.at,new.source,new.body);
      END;
      CREATE INDEX IF NOT EXISTS commands_created ON commands(created);
      CREATE INDEX IF NOT EXISTS commands_session ON commands(session,created);
      CREATE INDEX IF NOT EXISTS unresolved_inputs ON commands(session) WHERE status IN ('uncertain','unconfirmed') AND kind IN ('steer','follow_up');
      PRAGMA user_version=1;`);
    const columns = this.db.prepare('PRAGMA table_info(launch_handoffs)').all();
    for (const name of ['sourceSession', 'destinationSession', 'piSessionFile']) {
      if (!columns.some(row => row.name === name)) this.db.exec(`ALTER TABLE launch_handoffs ADD COLUMN ${name} TEXT`);
    }
    const switchColumns = this.db.prepare('PRAGMA table_info(harness_switches)').all();
    for (const [name, type] of [['hold', 'INTEGER NOT NULL DEFAULT 0'], ['model', 'TEXT'], ['modelCommand', 'TEXT']]) {
      if (!switchColumns.some(row => row.name === name)) this.db.exec(`ALTER TABLE harness_switches ADD COLUMN ${name} ${type}`);
    }
    // Older switches kept the original hold flag even after the history was delivered.
    this.db.exec("UPDATE harness_switches SET hold=0 WHERE hold=1 AND switched=1 AND pointer IN (SELECT id FROM commands WHERE kind='source_archive' AND status='invoked')");
    try { this.db.exec("ALTER TABLE reload_jobs ADD COLUMN kind TEXT NOT NULL DEFAULT 'reload'"); } catch { /* Older databases already have the column. */ }
    if (!(this.db.prepare('PRAGMA table_info(archive_search_rows)').all() as { name: string }[]).some(row => row.name === 'role')) this.db.exec('ALTER TABLE archive_search_rows ADD COLUMN role TEXT');
    const wakeupColumns = this.db.prepare('PRAGMA table_info(wakeups)').all();
    for (const [name, type] of [['repeatMs', 'INTEGER'], ['repeatLeft', 'INTEGER'], ['repeatUntil', 'INTEGER'], ['runs', 'INTEGER NOT NULL DEFAULT 0'], ['missed', 'INTEGER NOT NULL DEFAULT 0']]) {
      if (!wakeupColumns.some(row => row.name === name)) this.db.exec(`ALTER TABLE wakeups ADD COLUMN ${name} ${type}`);
    }
    // Connection-local triggers count writes that touch offline session rows, so inventory can
    // reuse its parsed copy of the (large, rarely changing) offline set between polls.
    this.db.function('starchoir_offline_sessions_changed', () => { this.offlineSessionsRevision++; return null; });
    this.db.exec(`CREATE TEMP TRIGGER offline_sessions_insert AFTER INSERT ON main.sessions WHEN new.status<>'online' BEGIN SELECT starchoir_offline_sessions_changed(); END;
      CREATE TEMP TRIGGER offline_sessions_update AFTER UPDATE ON main.sessions WHEN old.status<>'online' OR new.status<>'online' BEGIN SELECT starchoir_offline_sessions_changed(); END;
      CREATE TEMP TRIGGER offline_sessions_delete AFTER DELETE ON main.sessions WHEN old.status<>'online' BEGIN SELECT starchoir_offline_sessions_changed(); END;`);
  }
  offlineSessionsRevision = 0;
  private savepoints = 0;
  /** Runs fn atomically. Inside another transaction it runs as a savepoint of that one. */
  transaction<T>(fn: () => T): T {
    if (this.db.isTransaction) {
      const name = `nested_${++this.savepoints}`;
      this.db.exec(`SAVEPOINT ${name}`);
      try { const value = fn(); this.db.exec(`RELEASE ${name}`); return value; }
      catch (error) { this.db.exec(`ROLLBACK TO ${name}`); this.db.exec(`RELEASE ${name}`); throw error; }
    }
    this.db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); this.db.exec('COMMIT'); return value; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  enrollmentToken(output: string) {
    const token = secret();
    this.db.prepare('DELETE FROM enrollments WHERE expires < ?').run(Date.now());
    if (this.count('enrollments') >= 100) throw new Error('Enrollment capacity reached');
    writePrivate(output, token + '\n', true);
    this.db.prepare('INSERT INTO enrollments VALUES (?,?)').run(hash(token), Date.now() + 600_000);
  }
  count(table: 'machines' | 'sessions' | 'commands' | 'enrollments') { return (this.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n; }
  enroll(token: string, label: string, publicKey: string) {
    return this.transaction(() => {
      if (this.count('machines') >= 100) throw new Error('Machine capacity reached');
      const result = this.db.prepare('DELETE FROM enrollments WHERE hash=? AND expires>?').run(hash(token), Date.now());
      if (result.changes !== 1) throw new Error('Invalid enrollment');
      const id = randomUUID();
      this.db.prepare('INSERT INTO machines(id,label,publicKey,created) VALUES (?,?,?,?)').run(id, label, publicKey, Date.now());
      return id;
    });
  }
  /** Cheap time-based expiry; the coordinator runs it every minute. */
  expire(now = Date.now()) {
    this.db.prepare("UPDATE migrations SET status='expired' WHERE status='ready' AND created<?").run(now - 10 * 60_000);
    this.db.prepare('DELETE FROM enrollments WHERE expires<?').run(now);
    this.db.prepare('DELETE FROM browser_sessions WHERE expires<?').run(now);
    // Receipts that stayed uncertain for an hour (no ledger, or an agent that never returned)
    // become terminal. 'unconfirmed' never triggers an automatic resend.
    this.db.prepare("UPDATE commands SET status='unconfirmed' WHERE status='uncertain' AND created<?").run(now - 3600_000);
  }
  /** Retention scans over large tables; the coordinator runs this hourly. */
  prune(now = Date.now()) {
    this.transaction(() => {
      this.expire(now);
      this.db.prepare("DELETE FROM sessions WHERE status='offline' AND lastSeen<? AND id NOT IN (SELECT source FROM harness_switches UNION SELECT destination FROM harness_switches WHERE destination IS NOT NULL)").run(now - 30 * 86400_000);
      this.db.exec('DELETE FROM agy_skip_approvals WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE sessions.machine=agy_skip_approvals.machine AND sessions.localId=agy_skip_approvals.localId)');
      this.db.exec('DELETE FROM session_recency WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE sessions.machine=session_recency.machine AND sessions.localId=session_recency.localId)');
      this.db.exec('DELETE FROM session_todos WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE sessions.machine=session_todos.machine AND sessions.localId=session_todos.localId)');
      this.db.exec('DELETE FROM session_reviews WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE sessions.machine=session_reviews.machine AND sessions.localId=session_reviews.localId)');
      this.db.exec('DELETE FROM session_suggestions WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE sessions.machine=session_suggestions.machine AND sessions.localId=session_suggestions.localId)');
      // ArchiveIndex writes one state row per conversation in the same transaction as its entries.
      // Find expired conversations there, then use the (machine,localId,entryId) index instead of scanning every message body.
      const expired = this.db.prepare(`DELETE FROM archive_search_state WHERE NOT EXISTS (
        SELECT 1 FROM sessions WHERE sessions.machine=archive_search_state.machine AND sessions.localId=archive_search_state.localId
      ) RETURNING machine,localId`).all() as { machine: string; localId: string }[];
      const removeEntries = this.db.prepare('DELETE FROM archive_search_rows WHERE machine=? AND localId=?');
      for (const { machine, localId } of expired) removeEntries.run(machine, localId);
      this.db.prepare('DELETE FROM commands WHERE created<? AND id NOT IN (SELECT pointer FROM harness_switches UNION SELECT ending FROM harness_switches UNION SELECT modelCommand FROM harness_switches WHERE modelCommand IS NOT NULL UNION SELECT command FROM switch_inputs)').run(now - 90 * 86400_000);
      // A refused background attempt cannot run again, but the queue may still need it to settle its job.
      const cutoff = now - RELOAD_REFUSAL_RETENTION_MS;
      this.db.prepare(`DELETE FROM commands WHERE created<? AND expires<? AND owner LIKE ? AND kind IN ('reload','restart')
        AND status IN ('rejected_busy','rejected_offline','rejected_expired')
        AND id NOT IN (SELECT command FROM reload_jobs WHERE command IS NOT NULL)`).run(cutoff, cutoff, `${DEFERRED_RELOAD_OWNER_PREFIX}%`);
      this.db.exec('DELETE FROM peer_routes WHERE id NOT IN (SELECT id FROM commands)');
      this.db.prepare('DELETE FROM dispatcher_requests WHERE at<?').run(now - 86400_000);
      this.db.exec('DELETE FROM operator_inputs WHERE command NOT IN (SELECT id FROM commands) OR session NOT IN (SELECT id FROM sessions)');
      this.db.prepare('DELETE FROM launches WHERE created<? AND id NOT IN (SELECT id FROM harness_switches)').run(now - 90 * 86400_000);
      this.db.exec('DELETE FROM launch_labels WHERE id NOT IN (SELECT id FROM launches)');
      this.db.exec(`DELETE FROM launch_handoffs WHERE (destination IS NULL AND id NOT IN (SELECT id FROM launches)) OR NOT EXISTS (SELECT 1 FROM sessions WHERE machine=launch_handoffs.machine AND localId=launch_handoffs.source) OR (destination IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sessions WHERE machine=launch_handoffs.machine AND localId=launch_handoffs.destination))`);
      this.db.prepare('DELETE FROM reload_batches WHERE created<?').run(now - 90 * 86400_000);
      this.db.prepare('DELETE FROM migrations WHERE created<?').run(now - 90 * 86400_000);
      this.db.exec('DELETE FROM counters WHERE runtime NOT IN (SELECT runtime FROM sessions) AND runtime NOT IN (SELECT runtime FROM commands)');
      for (const table of ['content_lineage', 'content_tool_lineage']) {
        if (this.db.prepare(`SELECT 1 FROM ${table} LIMIT 1 OFFSET ?`).get(PERSISTED_LINEAGES)) {
          this.db.prepare(`DELETE FROM ${table} WHERE lineage NOT IN (SELECT lineage FROM ${table} ORDER BY updated DESC LIMIT ?)`).run(PERSISTED_LINEAGES);
        }
      }
    });
  }
  /** Bounded display history: the last PERSISTED_ROWS entries of a session conversation. */
  loadLineage(lineage: string): string | undefined {
    return (this.db.prepare('SELECT rows FROM content_lineage WHERE lineage=?').get(lineage) as { rows: string } | undefined)?.rows;
  }
  lineageVersion(lineage: string): number | undefined {
    return (this.db.prepare('SELECT updated FROM content_lineage WHERE lineage=?').get(lineage) as { updated: number } | undefined)?.updated;
  }
  saveLineage(lineage: string, rows: string) {
    this.db.prepare('INSERT INTO content_lineage VALUES (?,?,?) ON CONFLICT(lineage) DO UPDATE SET updated=MAX(content_lineage.updated+1,excluded.updated),rows=excluded.rows').run(lineage, Date.now(), rows);
    // Lineage count is bounded by pruning here; row and byte bounds are enforced by the caller.
    const count = (this.db.prepare('SELECT count(*) AS n FROM content_lineage').get() as { n: number }).n;
    if (count > PERSISTED_LINEAGES) {
      this.db.prepare('DELETE FROM content_lineage WHERE lineage IN (SELECT lineage FROM content_lineage ORDER BY updated ASC LIMIT ?)').run(count - PERSISTED_LINEAGES);
      this.db.exec('DELETE FROM content_tool_lineage WHERE lineage NOT IN (SELECT lineage FROM content_lineage)');
    }
  }
  loadToolLineage(lineage: string): string | undefined {
    return (this.db.prepare('SELECT rows FROM content_tool_lineage WHERE lineage=?').get(lineage) as { rows: string } | undefined)?.rows;
  }
  saveToolLineage(lineage: string, rows: string) {
    this.db.prepare('INSERT INTO content_tool_lineage VALUES (?,?,?) ON CONFLICT(lineage) DO UPDATE SET updated=excluded.updated,rows=excluded.rows').run(lineage, Date.now(), rows);
    const count = (this.db.prepare('SELECT count(*) AS n FROM content_tool_lineage').get() as { n: number }).n;
    if (count > PERSISTED_LINEAGES) this.db.prepare('DELETE FROM content_tool_lineage WHERE lineage IN (SELECT lineage FROM content_tool_lineage ORDER BY updated ASC LIMIT ?)').run(count - PERSISTED_LINEAGES);
  }
  close() { this.db.close(); }
}
