import type { Store } from './store.ts';
import type { ContentRow } from '../../../packages/protocol/src/index.ts';
import { linkedFiles, linkExcerpt } from '../../../packages/protocol/src/file-links.ts';

type ToolRow = Extract<ContentRow, { kind: 'tool' }>;
// Write and edit tools across harnesses: Claude (Write, Edit, MultiEdit, NotebookEdit), Pi (write, edit), Codex file changes (edit).
const WRITERS = /^(?:write|edit|multiedit|notebookedit|create_file|edit_file|str_replace_based_edit_tool)$/i;
const PATH_KEY = /"(?:file_path|notebook_path|path)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;

/** File paths a finished write or edit tool call touched, absolute (relative ones resolved against the session directory). */
export function toolFiles(row: Pick<ToolRow, 'name' | 'input' | 'state'>, cwd?: string) {
  if (row.state !== 'success' || !WRITERS.test(row.name) || !row.input) return [];
  const paths = new Set<string>();
  for (const match of row.input.matchAll(PATH_KEY)) {
    let path: string; try { path = JSON.parse(`"${match[1]}"`) as string; } catch { continue; }
    path = path.trim().replace(/\\/g, '/');
    if (!path || /[\x00-\x1f]/.test(path) || path.length > 4096) continue;
    if (!/^(?:[A-Za-z]:)?\//.test(path)) {
      if (!cwd || !/^(?:[A-Za-z]:)?\//.test(cwd)) continue;
      path = `${cwd.replace(/\/+$/, '')}/${path.replace(/^\.\//, '')}`;
    }
    paths.add(path);
  }
  return [...paths];
}

/** One place a file turned up: a message that links it, or a tool call that wrote it. The same path can appear once per entry. */
export interface SessionFile { path: string; at: number; /** The message or tool row. */ entryId?: string; origin: 'assistant' | 'user' | 'message' | 'tool'; /** The start of the linking message. */ excerpt?: string }

/** Files each conversation's tools wrote, kept per machine and local ID so they outlive reloads and resumes. */
export class WrittenFiles {
  constructor(private store: Store) {
    store.db.exec('CREATE TABLE IF NOT EXISTS session_files(machine TEXT NOT NULL,localId TEXT NOT NULL,path TEXT NOT NULL,at INTEGER NOT NULL,entryId TEXT,PRIMARY KEY(machine,localId,path))');
    if (!(store.db.prepare('PRAGMA table_info(session_files)').all() as { name: string }[]).some(column => column.name === 'entryId')) store.db.exec('ALTER TABLE session_files ADD COLUMN entryId TEXT');
  }
  record(machine: string, localId: string, paths: string[], at: number, entryId?: string) {
    if (!paths.length) return;
    this.store.transaction(() => {
      for (const path of paths) this.store.db.prepare('INSERT INTO session_files(machine,localId,path,at,entryId) VALUES (?,?,?,?,?) ON CONFLICT(machine,localId,path) DO UPDATE SET entryId=CASE WHEN excluded.at>=at THEN excluded.entryId ELSE entryId END,at=max(at,excluded.at)').run(machine, localId, path, at, entryId ?? null);
    });
  }
  /** Recorded writes plus every file the transcript links or writes, as far as the search archive holds it: one entry per file and message or tool call, newest first. */
  list(machine: string, localId: string, cwd?: string): SessionFile[] {
    const files = new Map<string, SessionFile>(); const written = new Map<string, SessionFile>();
    // Archived tool bodies start with the tool name; only writers are read back.
    const archived = this.store.db.prepare(`SELECT entryId,source,role,at,body FROM archive_search_rows WHERE machine=? AND localId=? AND (source='message' AND body LIKE '%](%' OR source='tool' AND lower(substr(body,1,instr(body||' ',' ')-1)) IN ('write','edit','multiedit','notebookedit','create_file','edit_file','str_replace_based_edit_tool'))`);
    for (const row of archived.iterate(machine, localId) as Iterable<{ entryId: string; source: string; role: string | null; at: number; body: string }>) {
      if (row.source === 'message') {
        const paths = linkedFiles(row.body); if (!paths.length) continue;
        const origin = row.role === 'user' || row.role === 'assistant' ? row.role : 'message', excerpt = linkExcerpt(row.body);
        for (const path of paths) files.set(`${path}\0${row.entryId}`, { path, at: row.at, entryId: row.entryId, origin, ...(excerpt ? { excerpt } : {}) });
      } else for (const path of toolFiles({ name: row.body.slice(0, row.body.indexOf(' ')), input: row.body, state: 'success' }, cwd)) {
        const file: SessionFile = { path, at: row.at, entryId: row.entryId, origin: 'tool' }; files.set(`${path}\0${row.entryId}`, file);
        if ((written.get(path)?.at ?? -1) < row.at) written.set(path, file);
      }
    }
    for (const row of this.store.db.prepare('SELECT path,at,entryId FROM session_files WHERE machine=? AND localId=?').all(machine, localId) as { path: string; at: number; entryId: string | null }[]) {
      // A write recorded without its row stands for the newest archived write of that file.
      const known = row.entryId ? files.get(`${row.path}\0${row.entryId}`) : written.get(row.path);
      if (known?.origin === 'tool') known.at = Math.max(known.at, row.at);
      else files.set(`${row.path}\0${row.entryId ?? ''}`, { path: row.path, at: row.at, ...(row.entryId ? { entryId: row.entryId } : {}), origin: 'tool' });
    }
    return [...files.values()].sort((a, b) => b.at - a.at);
  }
  /** One page of list(), newest first; next is the offset of the following page. */
  page(machine: string, localId: string, cwd: string | undefined, offset: number, size = 200) {
    const files = this.list(machine, localId, cwd);
    return { files: files.slice(offset, offset + size), next: offset + size < files.length ? offset + size : null };
  }
}
