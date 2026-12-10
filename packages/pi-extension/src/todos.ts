import { todoTask, type TodoTask } from '../../protocol/src/index.ts';

export function tasksFromDetails(details: unknown): TodoTask[] | undefined {
  if (!details || typeof details !== 'object' || !Array.isArray((details as { tasks?: unknown }).tasks)) return undefined;
  const tasks = (details as { tasks: unknown[] }).tasks.flatMap(value => {
    if (!value || typeof value !== 'object') return [];
    const task = value as Record<string, unknown>;
    const parsed = todoTask.safeParse({ id: task.id, subject: task.subject, status: task.status,
      ...(typeof task.activeForm === 'string' ? { activeForm: task.activeForm } : {}),
      ...(Array.isArray(task.blockedBy) ? { blockedBy: task.blockedBy } : {}) });
    return parsed.success ? [parsed.data] : [];
  });
  const visible = tasks.filter(task => task.status !== 'completed');
  const completed = tasks.filter(task => task.status === 'completed');
  return [...visible, ...completed.slice(-Math.max(0, 60 - visible.length))].slice(0, 60).sort((a, b) => a.id - b.id);
}

export function historyTasks(branch: unknown): TodoTask[] | undefined {
  if (!Array.isArray(branch)) return undefined;
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i] as { type?: string; message?: { role?: string; toolName?: string; details?: unknown } } | null;
    if (entry?.type !== 'message' || entry.message?.role !== 'toolResult' || entry.message.toolName !== 'todo') continue;
    const tasks = tasksFromDetails(entry.message.details);
    if (tasks) return tasks;
  }
  return undefined;
}
