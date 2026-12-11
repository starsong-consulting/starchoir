import { spawn, type ChildProcess } from 'node:child_process';
import { setPriority } from 'node:os';
import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';

/** A session in ccrider's index (https://github.com/neilberkman/ccrider) that matched a query. */
export interface CcriderHit { provider: string; sessionId: string; cwd: string; title: string; at: number; source: 'title' | 'message'; excerpt: string; relevance?: number }

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// ccrider names sessions after their log files: Claude Code and Antigravity use the bare session UUID,
// Codex `rollout-<time>-<uuid>`, Pi `<time>_<uuid>`. Starchoir conversation IDs use the harness's own session ID.
const SESSION_FILES: Record<string, { pattern: RegExp; prefix: string }> = {
  claude: { pattern: new RegExp(`^(${UUID})$`, 'i'), prefix: 'claude:' },
  antigravity: { pattern: new RegExp(`^(${UUID})$`, 'i'), prefix: 'agy:' },
  codex: { pattern: new RegExp(`^rollout-[0-9T:-]+-(${UUID})$`, 'i'), prefix: 'codex:' },
  pi: { pattern: new RegExp(`^[0-9T:.-]+Z_(${UUID})$`, 'i'), prefix: '' },
};
/** ccrider provider and session-id match for a Starchoir conversation on this host; Gemini CLI isn't indexed. */
export function ccriderSession(localId: string): { provider: string; exact?: string; suffix?: string } | undefined {
  const [, prefix = '', id] = new RegExp(`^(?:(claude|agy|codex|gemini):)?(${UUID})$`, 'i').exec(localId) ?? [];
  if (!id) return undefined;
  if (prefix === 'claude') return { provider: 'claude', exact: id };
  if (prefix === 'agy') return { provider: 'antigravity', exact: id };
  if (prefix === 'codex') return { provider: 'codex', suffix: `-${id}` };
  return prefix ? undefined : { provider: 'pi', suffix: `Z_${id}` };
}
export interface TranscriptPage { rows: { id: number; role: 'user' | 'assistant'; text: string; at: number }[]; cursor?: number; hasMore: boolean }
const TRANSCRIPT_PAGE = 200;
export function ccriderLocalId(provider: string, sessionId: string) {
  const format = SESSION_FILES[provider]; const id = format?.pattern.exec(sessionId)?.[1];
  return id && format.prefix + id;
}

/** ccrider stores Go time strings such as `2026-11-27 16:21:10.840539246 +0100 CET`. */
export function parseCcriderTime(value: string | null | undefined) {
  const parts = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)(\.\d+)? ([+-]\d\d)(\d\d)/.exec(value ?? '');
  if (!parts) return undefined;
  const at = Date.parse(`${parts[1]}T${parts[2]}${(parts[3] ?? '').slice(0, 4)}${parts[4]}:${parts[5]}`);
  return Number.isFinite(at) ? at : undefined;
}

/**
 * FTS5 query requiring every term. Porter stemming already matches inflections, so only the last term, the one
 * still being typed, also matches as a prefix, and only from three characters; prefixes on every term multiply
 * the work of ranking a broad query, and shorter prefixes expand to too much of the index.
 */
export function ftsQuery(terms: string[]) {
  return terms.map((term, i) => { const phrase = `"${term.replaceAll('"', '""')}"`; return i === terms.length - 1 && term.length >= 3 ? `(${phrase} OR ${phrase}*)` : phrase; }).join(' AND ');
}
const likePattern = (term: string) => `%${term.replace(/[\\%_]/g, '\\$&')}%`;

// bm25 is unbounded and negative (more negative is better); map it onto 0..1.
const relevance = (bm25: number) => { const score = Math.max(0, -bm25); return score / (score + 5); };
const clean = (text: string) => text.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
const clip = (text: string) => text.length > 240 ? `${text.slice(0, 240)}…` : text;

// Query result pages: the best-scoring and the most recently imported message matches, plus title matches.
const PAGE = 300;
const SESSION_COLUMNS = 's.session_id AS sid, s.provider, COALESCE(s.cwd, s.project_path) AS cwd, s.summary, s.llm_summary, s.updated_at';
// Each page keeps one message per session, and its excerpt is cut around the first term: FTS5's snippet()
// re-tokenizes every candidate, which dominated the cost of a search over long transcripts.
const bodySql = (order: string, perSession: string) => `WITH hits AS (SELECT rowid, bm25(messages_fts) AS score FROM messages_fts WHERE messages_fts MATCH ? ORDER BY ${order} LIMIT ${PAGE}),
  best AS (SELECT h.rowid, h.score, m.session_id, ROW_NUMBER() OVER (PARTITION BY m.session_id ORDER BY ${perSession}) AS n FROM hits h JOIN messages m ON m.id = h.rowid)
  SELECT ${SESSION_COLUMNS}, m.timestamp, b.score, substr(m.text_content, MAX(1, instr(lower(m.text_content), ?) - 80), 400) AS excerpt
  FROM best b JOIN messages m ON m.id = b.rowid JOIN sessions s ON s.id = b.session_id WHERE b.n = 1`;
interface Row { sid: string; provider: string | null; cwd: string | null; summary: string | null; llm_summary: string | null; updated_at: string | null; timestamp?: string | null; score?: number; excerpt?: string }

export function ccriderHits(terms: string[], [titles, best, recent]: Row[][]): CcriderHit[] {
  const base = (row: Row) => ({ provider: row.provider ?? 'claude', sessionId: row.sid, cwd: row.cwd ?? '', title: clip(clean(row.llm_summary || row.summary || '')) });
  // Without an LLM summary, ccrider's summary is the session's first prompt: a strong body match, not a title.
  const hits: CcriderHit[] = titles.map(row => { const session = base(row), named = !!row.llm_summary; return { ...session, at: parseCcriderTime(row.updated_at) ?? 0, source: named ? 'title' as const : 'message' as const, excerpt: clip(session.title), relevance: named ? undefined : 0.75 }; })
    .filter(hit => terms.every(term => hit.title.toLowerCase().includes(term)));
  for (const row of [...best, ...recent]) hits.push({ ...base(row), at: parseCcriderTime(row.timestamp) ?? parseCcriderTime(row.updated_at) ?? 0, source: 'message', excerpt: clip(clean(row.excerpt ?? '')), relevance: relevance(row.score ?? 0) });
  return hits.map(hit => ({ ...hit, at: Math.min(hit.at, Date.now()) }));
}

// node:sqlite is synchronous and a broad FTS ranking over a large index takes seconds, so queries run
// on a worker thread. The worker is evaluated from source so the bundled coordinator needs no extra file.
const WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
let db;
parentPort.on('message', ({ id, queries }) => {
  try {
    db ??= new DatabaseSync(workerData, { readOnly: true, timeout: 5000 });
    parentPort.postMessage({ id, results: queries.map(query => db.prepare(query.sql).all(...query.params)) });
  } catch (error) {
    try { db?.close(); } catch {}
    db = undefined;
    parentPort.postMessage({ id, error: String(error && error.message || error) });
  }
});`;
interface Job { id: number; queries: { sql: string; params: (string | number)[] }[]; signal?: AbortSignal; resolve: (rows: Row[][]) => void; reject: (error: Error) => void }

/** One worker thread running queries in order. */
class QueryLane {
  private worker?: Worker; private queue: Job[] = []; private running?: Job; private sequence = 0;
  constructor(private db: string) {}
  close() {
    void this.worker?.terminate(); this.worker = undefined;
    for (const job of this.queue.splice(0)) job.reject(new Error('closed'));
  }
  run(queries: Job['queries'], signal?: AbortSignal) {
    return new Promise<Row[][]>((resolve, reject) => { this.queue.push({ id: ++this.sequence, queries, signal, resolve, reject }); this.next(); });
  }
  private next() {
    if (this.running) return;
    let job: Job | undefined;
    while ((job = this.queue.shift()) && job.signal?.aborted) job.reject(new Error('aborted'));
    if (!job) return;
    this.running = job;
    if (!this.worker) {
      const worker = new Worker(WORKER, { eval: true, workerData: this.db });
      worker.unref();
      worker.on('message', (message: { id: number; results?: Row[][]; error?: string }) => {
        const current = this.running; if (!current || current.id !== message.id) return;
        this.running = undefined;
        if (message.results) current.resolve(message.results); else current.reject(new Error(message.error));
        this.next();
      });
      const fail = (error: Error) => {
        if (this.worker !== worker) return;
        this.worker = undefined; const current = this.running; this.running = undefined;
        current?.reject(error); this.next();
      };
      worker.on('error', fail); worker.on('exit', code => fail(new Error(`ccrider worker exited (${code})`)));
      this.worker = worker;
    }
    this.worker.postMessage({ id: job.id, queries: job.queries });
  }
}

export interface CcriderOptions { db: string; bin?: string; lock?: string; staleMs?: number; cacheMs?: number }
export class CcriderIndex {
  // A broad search ranks for seconds; transcript pages and directory lookups get their own worker so they never wait behind one.
  private searches: QueryLane; private reads: QueryLane;
  private cache = new Map<string, { at: number; hits: Promise<CcriderHit[]> }>();
  private syncProcess?: ChildProcess; private syncAttempt = 0;
  constructor(private options: CcriderOptions) { this.searches = new QueryLane(options.db); this.reads = new QueryLane(options.db); }
  close() { this.searches.close(); this.reads.close(); }
  /**
   * Runs `ccrider sync` in the background under ccrider's own lock; a sync already running elsewhere wins.
   * Incremental syncs re-import every changed log and take many minutes on a large Pi history, so they run
   * at idle CPU and IO priority. An in-flight sync outlives coordinator shutdown only as long as the service
   * manager allows; SQLite keeps an interrupted import consistent.
   */
  sync() {
    if (!this.options.bin || this.syncProcess) return;
    this.syncAttempt = Date.now();
    const child = spawn('ionice', ['-c', '3', 'flock', '-n', this.options.lock ?? join(dirname(this.options.db), 'sync.lock'), this.options.bin, 'sync'], { stdio: 'ignore' });
    this.syncProcess = child;
    try { if (child.pid) setPriority(child.pid, 19); } catch { /* Priority is advisory. */ }
    const done = () => { if (this.syncProcess === child) { this.syncProcess = undefined; this.cache.clear(); } };
    child.once('exit', done); child.once('error', done);
  }
  search(query: string, signal?: AbortSignal): Promise<CcriderHit[]> {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return Promise.resolve([]);
    // Pi already syncs at startup and exit; a search only refreshes an archive this process hasn't synced for 30 minutes.
    if (Date.now() - this.syncAttempt > (this.options.staleMs ?? 30 * 60_000)) this.sync();
    const key = JSON.stringify(terms); const now = Date.now(); const cacheMs = this.options.cacheMs ?? 60_000;
    for (const [entry, value] of this.cache) if (now - value.at > cacheMs) this.cache.delete(entry);
    const cached = this.cache.get(key); if (cached) return cached.hits;
    const match = ftsQuery(terms);
    const titleWhere = terms.map(() => `(COALESCE(s.summary, '') || ' ' || COALESCE(s.llm_summary, '')) LIKE ? ESCAPE '\\'`).join(' AND ');
    const hits = this.searches.run([
      { sql: `SELECT ${SESSION_COLUMNS} FROM sessions s WHERE ${titleWhere} ORDER BY s.updated_at DESC LIMIT ${PAGE}`, params: terms.map(likePattern) },
      { sql: bodySql('rank', 'h.score'), params: [match, terms[0]] },
      { sql: bodySql('rowid DESC', 'h.rowid DESC'), params: [match, terms[0]] },
    ], signal).then(rows => ccriderHits(terms, rows));
    this.cache.set(key, { at: now, hits }); hits.catch(() => { if (this.cache.get(key)?.hits === hits) this.cache.delete(key); });
    return hits;
  }
  /** The working directory ccrider recorded for a conversation on this host. */
  async directory(localId: string, signal?: AbortSignal): Promise<string | undefined> {
    const session = ccriderSession(localId); if (!session) return undefined;
    const [rows] = await this.reads.run([{ sql: `SELECT COALESCE(cwd, project_path) AS cwd FROM sessions WHERE provider = ? AND ${session.exact ? 'session_id = ?' : "session_id LIKE ? ESCAPE '\\'"} LIMIT 1`,
      params: [session.provider, session.exact ?? `%${session.suffix!.replace(/[\\%_]/g, '\\$&')}`] }], signal) as unknown as { cwd: string | null }[][];
    return rows[0]?.cwd || undefined;
  }
  /** One page of a conversation's user and assistant messages, newest first by import order, returned oldest first. */
  async transcript(localId: string, before?: number, signal?: AbortSignal): Promise<TranscriptPage | undefined> {
    const session = ccriderSession(localId); if (!session) return undefined;
    // Resolving the session first keeps SQLite on the per-session index instead of walking every message by id.
    const [rows] = await this.reads.run([{ sql: `SELECT m.id, m.type, m.text_content AS text, m.timestamp FROM messages m
      WHERE m.session_id = (SELECT s.id FROM sessions s WHERE s.provider = ? AND ${session.exact ? 's.session_id = ?' : "s.session_id LIKE ? ESCAPE '\\'"} LIMIT 1)
        AND m.type IN ('user','assistant') AND NOT COALESCE(m.is_sidechain, 0)
        AND COALESCE(m.text_content, '') <> '' AND m.id < ? ORDER BY m.id DESC LIMIT ${TRANSCRIPT_PAGE + 1}`,
      params: [session.provider, session.exact ?? `%${session.suffix!.replace(/[\\%_]/g, '\\$&')}`, before ?? Number.MAX_SAFE_INTEGER] }], signal) as unknown as { id: number; type: string; text: string; timestamp: string | null }[][];
    const page = rows.slice(0, TRANSCRIPT_PAGE).reverse();
    return { rows: page.map(row => ({ id: row.id, role: row.type === 'user' ? 'user' as const : 'assistant' as const, text: row.text, at: parseCcriderTime(row.timestamp) ?? 0 })), cursor: page[0]?.id, hasMore: rows.length > TRANSCRIPT_PAGE };
  }
}
