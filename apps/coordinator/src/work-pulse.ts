import { linkExcerpt } from '../../../packages/protocol/src/file-links.ts';
import type { SessionFocus } from '../../../packages/protocol/src/focus.ts';
import { todoSnapshot, type ContentRow, type Summary, type TodoTask } from '../../../packages/protocol/src/index.ts';
import { hash } from '../../../packages/protocol/src/local.ts';
import type { SessionReviewState, SessionSuggestion, SuggestionKind } from '../../../packages/protocol/src/work.ts';
import type { Store } from './store.ts';

interface TurnBuffer {
  running: boolean;
  hasOutput: boolean;
  excerpt: string;
  files: Set<string>;
}

const lineageKey = (machine: string, localId: string) => JSON.stringify([machine, localId]);
const isRunning = (state?: string) => state === 'working' || state === 'compacting';
const cleanLine = (value: string, max = 300) => value.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max);

function suggestionId(machine: string, localId: string, kind: SuggestionKind, text: string) {
  return `focus:${hash(JSON.stringify([machine, localId, kind, text])).slice(0, 24)}`;
}

/**
 * Persists cross-session ground-truth pulse signals per conversation lineage:
 * native checklists (todos), unread turn-completion review state, and individually
 * dismissible agent suggestions reconciled against real runtime state.
 */
export class WorkPulse {
  private turns = new Map<string, TurnBuffer>();
  private focusSeen = new Map<string, string>();

  constructor(private store: Store) {}

  private turn(machine: string, localId: string) {
    const key = lineageKey(machine, localId);
    let buffer = this.turns.get(key);
    if (!buffer) {
      buffer = { running: false, hasOutput: false, excerpt: '', files: new Set() };
      this.turns.set(key, buffer);
    }
    return buffer;
  }

  saveTodos(machine: string, localId: string, tasks: TodoTask[], now = Date.now()) {
    const parsed = todoSnapshot.safeParse(tasks);
    if (!parsed.success) return;
    this.store.db.prepare(
      'INSERT INTO session_todos(machine,localId,tasks,updatedAt) VALUES (?,?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET tasks=excluded.tasks,updatedAt=excluded.updatedAt',
    ).run(machine, localId, JSON.stringify(parsed.data), now);
  }

  todosSnapshot(): Map<string, TodoTask[]> {
    const rows = this.store.db.prepare('SELECT machine,localId,tasks FROM session_todos').all() as { machine: string; localId: string; tasks: string }[];
    const result = new Map<string, TodoTask[]>();
    for (const row of rows) {
      try {
        const parsed = todoSnapshot.safeParse(JSON.parse(row.tasks));
        if (parsed.success && parsed.data.length) result.set(lineageKey(row.machine, row.localId), parsed.data);
      } catch { /* Ignore malformed cached snapshots. */ }
    }
    return result;
  }

  noteRunStarted(machine: string, localId: string) {
    const buffer = this.turn(machine, localId);
    buffer.running = true;
    buffer.hasOutput = false;
    buffer.excerpt = '';
    buffer.files.clear();
  }

  noteAssistantMessage(machine: string, localId: string, row: ContentRow, history = false) {
    if (history || row.kind !== 'message' || row.role !== 'assistant' || row.state !== 'complete') return;
    const excerpt = linkExcerpt(row.text, 200);
    if (!excerpt) return;
    const buffer = this.turn(machine, localId);
    buffer.hasOutput = true;
    buffer.excerpt = excerpt;
  }

  noteWrittenFiles(machine: string, localId: string, paths: string[]) {
    if (!paths.length) return;
    const buffer = this.turn(machine, localId);
    for (const path of paths) buffer.files.add(path);
  }

  observeSummary(machine: string, localId: string, summary: Summary, settled = false, now = Date.now()) {
    this.reconcileFocus(machine, localId, summary.focus, summary.state);
    const buffer = this.turn(machine, localId);
    const running = isRunning(summary.state);
    const quiet = summary.state === 'idle' && !summary.pending;
    if (running) buffer.running = true;
    if (settled || (quiet && buffer.running)) {
      if (buffer.hasOutput || buffer.files.size > 0) {
        const fallbackExcerpt = !buffer.excerpt ? this.lastCompletedTodoSubject(machine, localId) : '';
        const excerpt = cleanLine(buffer.excerpt || fallbackExcerpt, 240);
        this.recordCompletion(machine, localId, now, excerpt, buffer.files.size);
      }
      buffer.running = false;
      buffer.hasOutput = false;
      buffer.excerpt = '';
      buffer.files.clear();
    }
  }

  private lastCompletedTodoSubject(machine: string, localId: string): string {
    const row = this.store.db.prepare('SELECT tasks FROM session_todos WHERE machine=? AND localId=?').get(machine, localId) as { tasks: string } | undefined;
    if (!row) return '';
    try {
      const parsed = todoSnapshot.safeParse(JSON.parse(row.tasks));
      if (!parsed.success) return '';
      const completed = [...parsed.data].reverse().find(task => task.status === 'completed');
      return completed?.subject ?? '';
    } catch {
      return '';
    }
  }

  private recordCompletion(machine: string, localId: string, at: number, excerpt: string, writtenFiles: number) {
    const existing = this.store.db.prepare('SELECT lastCompletedAt,lastReviewedAt,lastExcerpt,writtenFiles FROM session_reviews WHERE machine=? AND localId=?')
      .get(machine, localId) as { lastCompletedAt: number; lastReviewedAt: number; lastExcerpt: string; writtenFiles: number } | undefined;
    const nextCompleted = Math.max(existing?.lastCompletedAt ?? 0, at);
    const nextExcerpt = excerpt || existing?.lastExcerpt || '';
    this.store.db.prepare(
      'INSERT INTO session_reviews(machine,localId,lastCompletedAt,lastReviewedAt,lastExcerpt,writtenFiles) VALUES (?,?,?,?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET lastCompletedAt=excluded.lastCompletedAt,lastExcerpt=excluded.lastExcerpt,writtenFiles=excluded.writtenFiles',
    ).run(machine, localId, nextCompleted, existing?.lastReviewedAt ?? 0, nextExcerpt, writtenFiles);
  }

  markReviewed(machine: string, localId: string, reviewedAt = Date.now()): SessionReviewState {
    const existing = this.store.db.prepare('SELECT lastCompletedAt,lastReviewedAt,lastExcerpt,writtenFiles FROM session_reviews WHERE machine=? AND localId=?')
      .get(machine, localId) as { lastCompletedAt: number; lastReviewedAt: number; lastExcerpt: string; writtenFiles: number } | undefined;
    const nextReviewed = Math.max(existing?.lastReviewedAt ?? 0, reviewedAt);
    const lastCompletedAt = existing?.lastCompletedAt ?? 0;
    const lastExcerpt = existing?.lastExcerpt ?? '';
    const writtenFiles = existing?.writtenFiles ?? 0;
    this.store.db.prepare(
      'INSERT INTO session_reviews(machine,localId,lastCompletedAt,lastReviewedAt,lastExcerpt,writtenFiles) VALUES (?,?,?,?,?,?) ON CONFLICT(machine,localId) DO UPDATE SET lastReviewedAt=excluded.lastReviewedAt',
    ).run(machine, localId, lastCompletedAt, nextReviewed, lastExcerpt, writtenFiles);
    return { lastCompletedAt, lastReviewedAt: nextReviewed, lastExcerpt, ...(writtenFiles > 0 ? { writtenFiles } : {}) };
  }

  reviewsSnapshot(): Map<string, SessionReviewState> {
    const rows = this.store.db.prepare('SELECT machine,localId,lastCompletedAt,lastReviewedAt,lastExcerpt,writtenFiles FROM session_reviews').all() as {
      machine: string; localId: string; lastCompletedAt: number; lastReviewedAt: number; lastExcerpt: string; writtenFiles: number;
    }[];
    const result = new Map<string, SessionReviewState>();
    for (const row of rows) {
      result.set(lineageKey(row.machine, row.localId), {
        lastCompletedAt: row.lastCompletedAt,
        lastReviewedAt: row.lastReviewedAt,
        lastExcerpt: row.lastExcerpt,
        ...(row.writtenFiles > 0 ? { writtenFiles: row.writtenFiles } : {}),
      });
    }
    return result;
  }

  /**
   * Reconciles legacy `set_focus` entries against live runtime state:
   * - `working` on an idle/offline session downgrades to a `headline` suggestion (never an eternal active item).
   * - `waiting_user` / `waiting_external` become `blocker` suggestions.
   * - `next` + `later[]` become individually dismissible `followup` suggestions.
   * - `idle` clears un-dismissed `headline` and `blocker` suggestions from `set_focus`.
   */
  reconcileFocus(machine: string, localId: string, focus: SessionFocus | undefined, runtimeState: Summary['state']) {
    const key = lineageKey(machine, localId);
    const fingerprint = JSON.stringify([focus ?? null, runtimeState]);
    if (this.focusSeen.get(key) === fingerprint) return;
    this.focusSeen.set(key, fingerprint);

    const dismissedRow = this.store.db.prepare('SELECT at FROM focus_dismissals WHERE machine=? AND localId=?').get(machine, localId) as { at: number } | undefined;
    const dismissedAt = dismissedRow?.at ?? -1;

    if (!focus || focus.state === 'idle' || focus.at <= dismissedAt) {
      this.store.db.prepare("DELETE FROM session_suggestions WHERE machine=? AND localId=? AND id LIKE 'focus:%' AND kind IN ('headline','blocker') AND dismissed=0").run(machine, localId);
      if (focus && focus.at <= dismissedAt) {
        this.store.db.prepare("UPDATE session_suggestions SET dismissed=1 WHERE machine=? AND localId=? AND id LIKE 'focus:%' AND at<=?").run(machine, localId, dismissedAt);
      }
      return;
    }

    const desired: { id: string; kind: SuggestionKind; text: string; at: number }[] = [];
    const add = (kind: SuggestionKind, raw?: string) => {
      const text = raw ? cleanLine(raw, 300) : '';
      if (!text) return;
      const id = suggestionId(machine, localId, kind, text);
      if (!desired.some(entry => entry.id === id)) desired.push({ id, kind, text, at: focus.at });
    };

    if (focus.state === 'working') {
      if (runtimeState !== 'working' && runtimeState !== 'compacting') add('headline', focus.item);
    } else if (focus.state === 'waiting_user' || focus.state === 'waiting_external') {
      add('blocker', focus.item);
    } else if (focus.state === 'next') {
      add('followup', focus.item);
    }
    for (const later of focus.later ?? []) add('followup', later);

    const desiredIds = new Set(desired.map(entry => entry.id));
    this.store.transaction(() => {
      const existing = this.store.db.prepare("SELECT id,dismissed FROM session_suggestions WHERE machine=? AND localId=? AND id LIKE 'focus:%'").all(machine, localId) as { id: string; dismissed: number }[];
      for (const row of existing) {
        if (!desiredIds.has(row.id) && row.dismissed === 0) {
          this.store.db.prepare('DELETE FROM session_suggestions WHERE id=?').run(row.id);
        }
      }
      for (const entry of desired) {
        this.store.db.prepare(
          'INSERT INTO session_suggestions(id,machine,localId,kind,text,at,dismissed) VALUES (?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET at=excluded.at WHERE dismissed=0',
        ).run(entry.id, machine, localId, entry.kind, entry.text, entry.at);
      }
    });
  }

  dismissSuggestion(id: string): boolean {
    const result = this.store.db.prepare('UPDATE session_suggestions SET dismissed=1 WHERE id=? AND dismissed=0').run(id);
    return Number(result.changes) > 0;
  }

  suggestionsSnapshot(): SessionSuggestion[] {
    return this.store.db.prepare(
      'SELECT id,machine,localId,kind,text,at FROM session_suggestions WHERE dismissed=0 ORDER BY at ASC, id ASC',
    ).all() as unknown as SessionSuggestion[];
  }
}
