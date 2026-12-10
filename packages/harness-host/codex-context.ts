import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';

export interface CodexBudget { model: string; tokens: number; }
export function codexBudgetStore(db: DatabaseSync) {
  db.exec('CREATE TABLE IF NOT EXISTS codex_context(thread TEXT PRIMARY KEY, model TEXT NOT NULL, tokens INTEGER NOT NULL)');
  return {
    read(thread: string) { return db.prepare('SELECT model,tokens FROM codex_context WHERE thread=?').get(thread) as unknown as CodexBudget | undefined; },
    write(thread: string, value?: CodexBudget) {
      if (value) db.prepare('INSERT OR REPLACE INTO codex_context VALUES (?,?,?)').run(thread, value.model, value.tokens);
      else db.prepare('DELETE FROM codex_context WHERE thread=?').run(thread);
    },
  };
}

// model/list contains selectable IDs but no capacities. Read the matching CLI's
// resolved catalog, not a table inferred from names or a different provider.
export async function codexWindows(executable: string, cwd: string) {
  const windows = new Map<string, { standard: number; maximum: number }>();
  try {
    const { stdout } = await promisify(execFile)(executable, ['debug', 'models'], { cwd, timeout: 4000, maxBuffer: 8 * 1024 * 1024 });
    for (const row of JSON.parse(stdout).models) {
      const { slug, context_window: standard, max_context_window: maximum } = row;
      if (typeof slug === 'string' && Number.isSafeInteger(standard) && Number.isSafeInteger(maximum) && maximum > standard && standard > 0) windows.set(slug, { standard, maximum });
    }
  } catch { /* Older CLIs do not expose the raw catalog. */ }
  return windows;
}
