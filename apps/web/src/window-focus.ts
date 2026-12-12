import type { Project, ProjectAssignment } from '../../../packages/protocol/src/projects.ts';

/** What one browser window is limited to: a project (with its subprojects) or one thread group. */
export type WindowFocus = { kind: 'project'; id: string } | { kind: 'family'; key: string };
const STORAGE_KEY = 'starchoir-window-focus';
const PARAMETER = 'focus';

const encode = (focus: WindowFocus) => `${focus.kind}:${focus.kind === 'project' ? focus.id : focus.key}`;
function decode(value: string | null): WindowFocus | undefined {
  const at = value?.indexOf(':') ?? -1; if (!value || at < 1) return undefined;
  const kind = value.slice(0, at), rest = value.slice(at + 1);
  if (!rest) return undefined;
  return kind === 'project' ? { kind, id: rest } : kind === 'family' ? { kind, key: rest } : undefined;
}
/** A link opens a window already focused; each window then keeps its own focus in its session storage. */
export function readWindowFocus(): WindowFocus | undefined {
  try {
    const url = new URL(window.location.href); const linked = decode(url.searchParams.get(PARAMETER));
    if (url.searchParams.has(PARAMETER)) { url.searchParams.delete(PARAMETER); window.history.replaceState(window.history.state, '', url); }
    if (linked) { writeWindowFocus(linked); return linked; }
    return decode(window.sessionStorage.getItem(STORAGE_KEY));
  } catch { return undefined; }
}
export function writeWindowFocus(focus: WindowFocus | undefined) {
  try { if (focus) window.sessionStorage.setItem(STORAGE_KEY, encode(focus)); else window.sessionStorage.removeItem(STORAGE_KEY); } catch { /* the focus then lasts until the page reloads */ }
}
export const focusLink = (focus: WindowFocus) => { const url = new URL('/', window.location.origin); url.searchParams.set(PARAMETER, encode(focus)); return url.toString(); };

/** The project and every project below it. */
export function projectSubtree(projects: Project[], id: string) {
  const ids = new Set([id]);
  for (let grown = true; grown;) { grown = false; for (const project of projects) if (project.parentId && ids.has(project.parentId) && !ids.has(project.id)) { ids.add(project.id); grown = true; } }
  return ids;
}
/** Whether a conversation belongs to the focus; a thread counts through its own project, then its root's. */
export function focusFilter<T extends { machine: string; localId: string }>(focus: WindowFocus | undefined, projects: Project[], assignments: ProjectAssignment[], conversationKey: (row: T) => string, rootOf: (row: T) => T) {
  if (!focus) return () => true;
  if (focus.kind === 'family') return (row: T) => conversationKey(rootOf(row)) === focus.key;
  const ids = projectSubtree(projects, focus.id);
  const assigned = new Map(assignments.map(row => [JSON.stringify([row.machine, row.localId]), row.projectId]));
  return (row: T) => ids.has(assigned.get(conversationKey(row)) ?? assigned.get(conversationKey(rootOf(row))) ?? '');
}
