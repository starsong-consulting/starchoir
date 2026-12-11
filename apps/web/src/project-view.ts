import type { Project, ProjectAssignment } from '../../../packages/protocol/src/projects.ts';
import { conversationKey as key } from './conversation-key.ts';

export interface ProjectGroup<T> { id: string; project?: Project; depth: number; sessions: T[] }
interface SessionScope { machine: string; localId: string }

export function projectOrder(projects: Project[]) {
  const children = new Map<string | null, Project[]>(); for (const project of projects) { const rows = children.get(project.parentId) ?? []; rows.push(project); children.set(project.parentId, rows); }
  for (const rows of children.values()) rows.sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));
  const result: { project: Project; depth: number }[] = []; const visit = (parentId: string | null, depth: number, seen: Set<string>) => { for (const project of children.get(parentId) ?? []) { if (seen.has(project.id)) continue; seen.add(project.id); result.push({ project, depth }); visit(project.id, depth + 1, seen); } };
  visit(null, 0, new Set()); for (const project of projects) if (!result.some(row => row.project.id === project.id)) result.push({ project, depth: 0 }); return result;
}

export function projectGroups<T extends SessionScope>(sessions: T[], projects: Project[], assignments: ProjectAssignment[]): ProjectGroup<T>[] {
  const projectIds = new Set(projects.map(project => project.id));
  const assigned = new Map(assignments.map(row => [key(row), row.projectId])); const groups = new Map<string, T[]>(); const unassigned: T[] = [];
  for (const session of sessions) { const id = assigned.get(key(session)); if (!id || !projectIds.has(id)) unassigned.push(session); else { const rows = groups.get(id); if (rows) rows.push(session); else groups.set(id, [session]); } }
  const result: ProjectGroup<T>[] = projectOrder(projects).map(({ project, depth }) => ({ id: project.id, project, depth, sessions: groups.get(project.id) ?? [] }));
  if (unassigned.length) result.push({ id: '', depth: 0, sessions: unassigned });
  return result;
}

export function projectPath(project: Project, projects: Project[]) {
  const byId = new Map(projects.map(row => [row.id, row])); const names = [project.name]; const seen = new Set([project.id]); let parent = project.parentId;
  while (parent && !seen.has(parent)) { const row = byId.get(parent); if (!row) break; names.unshift(row.name); seen.add(parent); parent = row.parentId; }
  return names;
}
