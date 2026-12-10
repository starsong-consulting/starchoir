import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { nativeIdentity } from '../protocol/src/native-harness.ts';
import { indexedArchive, installedCcrider } from '../pi-extension/src/source-archive.ts';
import { archivePageSize, ENTRY_PAGE, RECENT_SNIPPET, TRUNCATED_HINT } from '../protocol/src/tool-catalog.ts';
import { type ArchiveQuery, invalid } from './archive-tools.ts';

// ccrider stores provider timestamps as text, including Go's Time.String
// representation. Do not assume a host timezone for ambiguous timestamps.
function indexedTime(value: SQLInputValue) {
  if (typeof value !== 'string') return null;
  const iso = value.replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d(?:\.\d+)?) ([+-]\d\d)(\d\d) \S+$/, '$1T$2$3:$4');
  if (!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(iso)) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

// Resolve the provider key and read its normalized messages in one SQLite
// snapshot. A later sync (or a replacement database) cannot retarget a lookup.
export function openIndexedSnapshot(id: string) {
  if (!installedCcrider()) return { error: 'rejected_archive_reader' } as const;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(join(homedir(), '.config/ccrider/sessions.db'), { readOnly: true });
    db.function('starchoir_epoch_ms', { deterministic: true }, indexedTime);
    db.exec('BEGIN');
    const result = indexedArchive(id, db);
    if ('error' in result) return result;
    const { harness } = nativeIdentity(id)!;
    const sid = db.prepare('SELECT id FROM sessions WHERE provider=? AND session_id=?').get(harness === 'agy' ? 'antigravity' : harness, result.archive.key)?.id;
    if (typeof sid !== 'number') throw Error();
    const connection = db;
    // Fail at selection if this version of the index has no normalized messages.
    connection.prepare('SELECT uuid,type,sequence,timestamp,text_content FROM messages WHERE session_id=? LIMIT 0');
    db = undefined;
    return { archive: { ...result.archive, query: (query: ArchiveQuery) => indexedQuery(connection, sid, query), dispose: () => connection.close() } };
  } catch { return { error: 'rejected_archive_index' } as const; }
  finally { db?.close(); }
}

function indexedQuery(db: DatabaseSync, sid: number, q: ArchiveQuery) {
  // Only bounded columns cross into JS. All user values are bound parameters.
  const order = 'sequence, id';
  const fields = `substr(uuid,1,256) id, substr(type,1,64) type, CASE WHEN type IN ('user','assistant') THEN type END role, substr(timestamp,1,64) timestamp`;
  if (q.tool === 'read_source_archive') {
    // Legacy text/nextOffset protocol over normalized UTF-8 message text + LF.
    const offset = q.offset ?? 0, size = archivePageSize(q.size), pieces: Buffer[] = []; let skip = offset, remaining = size + 1;
    const part = db.prepare('SELECT substr(CAST(text_content AS BLOB),?,?) piece FROM messages WHERE session_id=? AND id=?');
    for (const row of db.prepare(`SELECT id,coalesce(octet_length(text_content),0) bytes FROM messages WHERE session_id=? ORDER BY ${order}`).iterate(sid)) {
      const bytes = Number(row.bytes);
      if (skip > bytes) { skip -= bytes + 1; continue; }
      const count = Math.min(bytes - skip, remaining);
      if (count) { pieces.push(Buffer.from(part.get(skip + 1, count, sid, row.id)!.piece as Uint8Array)); remaining -= count; }
      if (!remaining) break;
      pieces.push(Buffer.from('\n')); skip = 0; if (!--remaining) break;
    }
    const data = Buffer.concat(pieces); let end = Math.min(data.length, size);
    while (end && (data[end] & 0xc0) === 0x80) end--;
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, end));
    return data.length > end ? { text, nextOffset: offset + end } : { text };
  }
  if (q.tool === 'read_source_entry') {
    if (!q.id || q.offset !== undefined) return { kind: 'error', error: 'Use the indexed message ID; native entries have no Pi byte offset.' };
    const target = db.prepare('SELECT sequence,id FROM messages WHERE session_id=? AND uuid=?').get(sid, q.id);
    if (!target) return { kind: 'error', error: 'Entry not found.' };
    const select = `SELECT ${fields}, substr(text_content,1,2048) text, length(text_content)>2048 truncated FROM messages WHERE session_id=? AND `;
    const args = [sid, target.sequence, target.id, q.context ?? 0];
    const before = db.prepare(select + '(sequence,id)<(?,?) ORDER BY sequence DESC,id DESC LIMIT ?').all(...args).reverse();
    const after = db.prepare(select + `(sequence,id)>(?,?) ORDER BY ${order} LIMIT ?`).all(...args);
    // The target entry is paged in full; neighbors stay short previews.
    const start = q.start ?? 0;
    const row = db.prepare(`SELECT ${fields}, substr(text_content,?,?) text, length(text_content) total FROM messages WHERE session_id=? AND id=?`).get(start + 1, ENTRY_PAGE, sid, target.id) as Record<string, unknown>;
    const total = Number(row.total ?? 0), { total: _total, ...entry } = row;
    const page = { ...entry, start, length: total, ...(start + ENTRY_PAGE < total ? { nextStart: start + ENTRY_PAGE } : {}) };
    return { targetId: q.id, entries: [...before, page, ...after] };
  }
  const recent = q.tool === 'recent_source_messages';
  const args: SQLInputValue[] = [], filters = ['session_id=?'];
  let start = '1';
  if (!recent) { start = 'max(1,instr(text_content,?)-96)'; args.push(q.query); }
  args.push(sid);
  if (recent) filters.push("type IN ('user','assistant') AND text_content != ''");
  else {
    if (q.since && q.until && Date.parse(q.since) > Date.parse(q.until)) return invalid;
    if (q.since) { filters.push('starchoir_epoch_ms(substr(timestamp,1,64))>=?'); args.push(Date.parse(q.since)); }
    if (q.until) { filters.push('starchoir_epoch_ms(substr(timestamp,1,64))<=?'); args.push(Date.parse(q.until)); }
    filters.push('instr(text_content,?)>0'); args.push(q.query);
    if (q.role) { if (!['user','assistant'].includes(q.role)) return { entries: [] }; filters.push('type=?'); args.push(q.role); }
    if (q.type) { filters.push('type=?'); args.push(q.type); }
  }
  const width = recent ? RECENT_SNIPPET : 768;
  const entries = db.prepare(`SELECT ${fields}, substr(text_content,${start},${width}) text, length(text_content)>${width} truncated FROM messages WHERE ${filters.join(' AND ')} ORDER BY sequence DESC,id DESC LIMIT ?`).all(...args, q.limit ?? 6);
  return { entries, ...(entries.some(entry => entry.truncated) ? { hint: TRUNCATED_HINT } : {}) };
}
