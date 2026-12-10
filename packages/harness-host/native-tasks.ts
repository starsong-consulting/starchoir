import { todoTask, type TodoTask } from '../protocol/src/index.ts';
import { subagentEntry, subagentSnapshot, type SubagentEntry, type SubagentSnapshot } from '../protocol/src/subagents.ts';

const clean = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max) : '';
const states: Record<string, TodoTask['status']> = {
  pending: 'pending',
  in_progress: 'in_progress',
  inProgress: 'in_progress',
  completed: 'completed',
  done: 'completed',
};

/** Claude TodoWrite items, Codex/ACP plan entries, and Antigravity update_steps items, in native order. */
export function nativeTodos(items: unknown): TodoTask[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap((item, index) => {
    const row = item && typeof item === 'object' ? item as Record<string, unknown> : {};
    const activeForm = clean(row.activeForm, 160);
    const parsed = todoTask.safeParse({
      id: index + 1,
      subject: clean(row.content ?? row.step ?? row.title ?? row.subject, 160),
      status: states[String(row.status)] ?? 'pending',
      ...(activeForm ? { activeForm } : {}),
    });
    return parsed.success ? [parsed.data] : [];
  });
}

/** Tracks Claude Code's TodoWrite and TaskCreate/TaskUpdate tool calls into a unified TodoTask list. */
export class ClaudeTaskTracker {
  private tasks: TodoTask[] = [];
  private byKey = new Map<string, number>();
  private nextId = 1;

  restore(tasks: TodoTask[]) {
    this.tasks = tasks.map(task => ({ ...task }));
    this.byKey.clear();
    let max = 0;
    for (const task of this.tasks) {
      this.byKey.set(String(task.id), task.id);
      if (task.id > max) max = task.id;
    }
    this.nextId = max + 1;
  }

  snapshot(): TodoTask[] | undefined {
    return this.tasks.length ? this.tasks.map(task => ({ ...task })) : undefined;
  }

  apply(name: string, input: Record<string, unknown> | undefined): TodoTask[] | undefined {
    if (!input) return undefined;
    if (name === 'TodoWrite' && Array.isArray(input.todos)) {
      this.restore(nativeTodos(input.todos));
      return this.tasks.map(task => ({ ...task }));
    }
    if (name === 'TaskCreate') {
      const subject = clean(input.subject ?? input.title ?? input.description, 160);
      if (!subject) return undefined;
      const id = this.nextId++;
      const activeForm = clean(input.activeForm, 160);
      const task: TodoTask = { id, subject, status: 'pending', ...(activeForm ? { activeForm } : {}) };
      this.tasks.push(task);
      this.byKey.set(String(id), id);
      if (typeof input.taskId === 'string' && input.taskId.trim()) this.byKey.set(input.taskId.trim(), id);
      return this.tasks.map(item => ({ ...item }));
    }
    if (name === 'TaskUpdate') {
      const rawKey = input.taskId ?? input.id;
      const key = typeof rawKey === 'string' || typeof rawKey === 'number' ? String(rawKey).trim() : '';
      if (!key) return undefined;
      const numeric = this.byKey.get(key) ?? (/^\d+$/.test(key) ? Number(key) : undefined);
      const index = numeric !== undefined ? this.tasks.findIndex(item => item.id === numeric) : -1;
      if (index < 0) return undefined;
      if (String(input.status) === 'deleted') {
        this.tasks.splice(index, 1);
        return this.tasks.map(item => ({ ...item }));
      }
      const current = this.tasks[index];
      const nextStatus = input.status !== undefined ? states[String(input.status)] : undefined;
      const nextSubject = input.subject !== undefined ? clean(input.subject, 160) : '';
      const nextActiveForm = input.activeForm !== undefined ? clean(input.activeForm, 160) : undefined;
      const addBlocked = Array.isArray(input.addBlockedBy)
        ? input.addBlockedBy.map(v => this.byKey.get(String(v).trim()) ?? (/^\d+$/.test(String(v).trim()) ? Number(v) : NaN)).filter(n => Number.isInteger(n) && n > 0)
        : [];
      const blockedBy = addBlocked.length ? [...new Set([...(current.blockedBy ?? []), ...addBlocked])].slice(0, 20) : current.blockedBy;
      this.tasks[index] = {
        ...current,
        ...(nextSubject ? { subject: nextSubject } : {}),
        ...(nextStatus ? { status: nextStatus } : {}),
        ...(nextActiveForm !== undefined ? (nextActiveForm ? { activeForm: nextActiveForm } : {}) : {}),
        ...(blockedBy?.length ? { blockedBy } : {}),
      };
      return this.tasks.map(item => ({ ...item }));
    }
    return undefined;
  }
}

export function subagentEntryOf(key: unknown, agent: unknown, goal: unknown): SubagentEntry | undefined {
  const parsed = subagentEntry.safeParse({ key: clean(key, 128), agent: clean(agent, 64) || 'agent', goal: clean(goal, 160) || undefined, startedAt: Date.now() });
  return parsed.success && parsed.data.key ? parsed.data : undefined;
}

export function liveSubagents(entries: SubagentEntry[]): SubagentSnapshot {
  const parsed = subagentSnapshot.safeParse({ status: 'live', entries, totalActive: entries.length, omitted: 0 });
  return parsed.success ? parsed.data : { status: 'unavailable', entries: [], totalActive: 0, omitted: 0 };
}
