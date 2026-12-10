import type { ContentRow, SessionSearchMatch, Summary } from '../../../packages/protocol/src/index.ts';
import { createHash } from 'node:crypto';
import type { Store } from './store.ts';

interface SearchSession { id: string; machine: string; localId: string; summary: Summary }
interface SearchEntry { at: number; row: ContentRow; /** Replayed transcript history rather than a live row. */ history?: boolean }
export class ArchiveIndex {
  // Live rows of some harnesses (Antigravity) get random IDs; the same rows replayed as history on a reload get stable
  // ones. Per conversation, the rows each body appears in, so a replay re-keys the live row instead of adding a copy.
  private bodies = new Map<string, Map<string, number[]>>();
  constructor(private store: Store) {
    store.db.exec('CREATE TABLE IF NOT EXISTS archive_search_migrations(name TEXT PRIMARY KEY)');
    if (!store.db.prepare("SELECT 1 FROM archive_search_migrations WHERE name='replay-copies'").get()) this.dropReplayCopies();
  }
  private hash(source: string, body: string) { return createHash('sha1').update(source).update('\0').update(body).digest('base64'); }
  private lineage(machine: string, localId: string) {
    const key = JSON.stringify([machine, localId]); let map = this.bodies.get(key);
    if (map) { this.bodies.delete(key); this.bodies.set(key, map); return map; }
    map = new Map();
    for (const row of this.store.db.prepare('SELECT id,source,body FROM archive_search_rows WHERE machine=? AND localId=? ORDER BY id').iterate(machine, localId) as Iterable<{ id: number; source: string; body: string }>) {
      const hash = this.hash(row.source, row.body); map.set(hash, [...map.get(hash) ?? [], row.id]);
    }
    this.bodies.set(key, map);
    if (this.bodies.size > 32) this.bodies.delete(this.bodies.keys().next().value!);
    return map;
  }
  /** Copies earlier reloads left behind: same conversation, source and text. The newest row keeps the earliest time. */
  private dropReplayCopies() {
    const groups = new Map<string, { id: number; at: number }[]>();
    for (const row of this.store.db.prepare('SELECT id,machine,localId,source,at,body FROM archive_search_rows').iterate() as Iterable<{ id: number; machine: string; localId: string; source: string; at: number; body: string }>) {
      const key = `${row.machine}\0${row.localId}\0${this.hash(row.source, row.body)}`;
      const group = groups.get(key); if (group) group.push({ id: row.id, at: row.at }); else groups.set(key, [{ id: row.id, at: row.at }]);
    }
    const remove = this.store.db.prepare('DELETE FROM archive_search_rows WHERE id=?'), date = this.store.db.prepare('UPDATE archive_search_rows SET at=? WHERE id=? AND at<>?');
    this.store.transaction(() => {
      for (const group of groups.values()) {
        if (group.length < 2) continue;
        const keep = group.reduce((a, b) => b.id > a.id ? b : a), at = Math.min(...group.map(row => row.at));
        for (const row of group) if (row !== keep) remove.run(row.id);
        date.run(at, keep.id, at);
      }
      this.store.db.prepare("INSERT INTO archive_search_migrations VALUES('replay-copies')").run();
    });
  }
  private body(row: ContentRow) { return (row.kind === 'message' ? row.text : [row.name, row.input, row.output, row.details].join('\n')).replace(/[\x00-\x1f\x7f]/g, ' '); }
  private pending = new Map<string, { machine: string; localId: string; entries: Map<string, SearchEntry> }>();
  private timer?: ReturnType<typeof setTimeout>;
  index(machine: string, localId: string, entries: SearchEntry[]) { this.write([{ machine, localId, entries }]); }
  /** Live content arrives frame by frame; its index rows are written together once per tick. */
  queue(machine: string, localId: string, entries: SearchEntry[], delayMs = 1000) {
    const key = JSON.stringify([machine, localId]);
    const batch = this.pending.get(key) ?? { machine, localId, entries: new Map<string, SearchEntry>() };
    for (const entry of entries) batch.entries.set(entry.row.id, entry);
    this.pending.set(key, batch);
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; this.flush(); }, delayMs);
    this.timer.unref?.();
  }
  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    const batches = [...this.pending.values()].map(batch => ({ ...batch, entries: [...batch.entries.values()] })); this.pending.clear();
    if (batches.length) try { this.write(batches); } catch { /* Search indexing is best effort. */ }
  }
  private write(batches: { machine: string; localId: string; entries: SearchEntry[] }[]) {
    const insert = this.store.db.prepare(`INSERT INTO archive_search_rows(machine,localId,entryId,at,source,body,role) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(machine,localId,entryId) DO UPDATE SET at=min(at,excluded.at),source=excluded.source,body=excluded.body,role=excluded.role
      WHERE excluded.at < at OR source IS NOT excluded.source OR body IS NOT excluded.body OR role IS NOT excluded.role`);
    const state = this.store.db.prepare('INSERT INTO archive_search_state VALUES(?,?,0,?) ON CONFLICT(machine,localId) DO UPDATE SET updated=excluded.updated');
    const known = this.store.db.prepare('SELECT 1 FROM archive_search_rows WHERE machine=? AND localId=? AND entryId=?');
    const rekey = this.store.db.prepare('UPDATE archive_search_rows SET entryId=?,role=? WHERE id=? AND body=?');
    this.store.transaction(() => {
      for (const { machine, localId, entries } of batches) {
        for (const entry of entries) {
          const body = this.body(entry.row); if (!body.trim()) continue;
          const source = entry.row.kind === 'message' ? 'message' : 'tool';
          const role = entry.row.kind === 'message' ? entry.row.role : null;
          if (entry.history && !known.get(machine, localId, entry.row.id)) {
            const rows = this.lineage(machine, localId).get(this.hash(source, body));
            const match = rows?.shift();
            if (match !== undefined && rekey.run(entry.row.id, role, match, body).changes) continue;
          }
          const result = insert.run(machine, localId, entry.row.id, Math.min(entry.at, Date.now()), source, body, role);
          if (result.changes && !entry.history) { const map = this.bodies.get(JSON.stringify([machine, localId])); const hash = this.hash(source, body); map?.set(hash, [...map.get(hash) ?? [], Number(result.lastInsertRowid)]); }
        }
        state.run(machine, localId, Date.now());
      }
    });
  }
  complete(machine: string, localId: string) {
    this.store.db.prepare('INSERT INTO archive_search_state VALUES(?,?,1,?) ON CONFLICT(machine,localId) DO UPDATE SET complete=1,updated=excluded.updated').run(machine, localId, Date.now());
  }
  isComplete(machine: string, localId: string) {
    return !!this.store.db.prepare('SELECT 1 FROM archive_search_state WHERE machine=? AND localId=? AND complete=1').get(machine, localId);
  }
  search(query: string, sessions: SearchSession[], labels: Map<string, string>): SessionSearchMatch[] {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean); if (!terms.length) return [];
    const longTerms = terms.filter(term => term.length >= 3);
    const rows = longTerms.length
      ? this.store.db.prepare(`SELECT f.machine,f.localId,r.at,r.source,r.body FROM archive_search_fts f JOIN archive_search_rows r ON r.id=f.rowid WHERE archive_search_fts MATCH ?`).all(longTerms.map(term => `"${term.replaceAll('"', '""')}"`).join(' OR ')) as { machine: string; localId: string; at: string; source: string; body: string }[]
      : this.store.db.prepare('SELECT machine,localId,at,source,body FROM archive_search_rows').all() as { machine: string; localId: string; at: number; source: string; body: string }[];
    const byLineage = new Map(sessions.map(session => [`${session.machine}/${session.localId}`, session])); const matches = new Map<string, SessionSearchMatch>();
    for (const row of rows) {
      const session = byLineage.get(`${row.machine}/${row.localId}`); if (!session) continue;
      const metadata = [session.summary.name, session.summary.cwd, session.summary.branch, session.summary.model, labels.get(session.machine)].filter(Boolean).join(' · ').toLowerCase();
      const lower = row.body.toLowerCase();
      if (!terms.some(term => lower.includes(term)) || !terms.every(term => lower.includes(term) || metadata.includes(term))) continue;
      const at = Math.min(Number(row.at), Date.now()); const old = matches.get(session.id);
      if (!old || at > old.at) {
        const position = Math.min(...terms.map(term => lower.indexOf(term)).filter(index => index >= 0)); const start = Number.isFinite(position) ? Math.max(0, position - 60) : 0;
        const excerpt = `${start ? '…' : ''}${row.body.slice(start, start + 240)}${row.body.length > start + 240 ? '…' : ''}`;
        matches.set(session.id, { session: session.id, at, source: row.source as 'message' | 'tool', excerpt });
      }
    }
    return [...matches.values()];
  }
}
