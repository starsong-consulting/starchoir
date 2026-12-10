import { z } from 'zod';

export const projectId = z.string().uuid();
export const projectName = z.string().min(1).max(120).regex(/^[^\x00-\x1f\x7f]*$/);
export const projectDescription = z.string().max(4000).regex(/^[^\x00-\x1f\x7f]*$/);
export const projectSource = z.enum(['manual', 'llm', 'bretto']);
export const project = z.object({
  id: projectId,
  parentId: projectId.nullable(),
  order: z.number().int().nonnegative().optional(),
  name: projectName,
  description: projectDescription,
  revision: z.number().int().positive(),
  updated: z.number().int().nonnegative(),
  source: projectSource,
  brettoCardId: z.string().max(64).nullable().optional(),
  syncState: z.enum(['local', 'synced', 'conflict', 'missing']).optional(),
}).strict();
export type Project = z.infer<typeof project>;
export const projectAssignment = z.object({
  machine: z.string().min(1).max(128),
  localId: z.string().min(1).max(128),
  projectId,
  source: projectSource,
  updated: z.number().int().nonnegative(),
}).strict();
export type ProjectAssignment = z.infer<typeof projectAssignment>;
export const projectPlanProject = z.object({
  key: z.string().min(1).max(200).optional(),
  name: projectName,
  description: projectDescription.optional(),
  parent: z.string().max(200).nullable().optional(),
}).strict();
export const projectPlan = z.object({
  projects: z.array(projectPlanProject).max(200),
  assignments: z.array(z.object({ machine: z.string().min(1).max(128), localId: z.string().min(1).max(128), project: z.string().min(1).max(200) }).strict()).max(2000),
}).strict();
export type ProjectPlan = z.infer<typeof projectPlan>;
export const projectMutation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), name: projectName, description: projectDescription.optional(), parentId: projectId.nullable().optional() }).strict(),
  z.object({ action: z.literal('update'), id: projectId, name: projectName.optional(), description: projectDescription.optional(), parentId: projectId.nullable().optional() }).strict(),
  z.object({ action: z.literal('delete'), id: projectId }).strict(),
  z.object({ action: z.literal('move'), id: projectId, parentId: projectId.nullable(), beforeId: projectId.nullable(), revision: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal('assign'), machine: z.string().min(1).max(128), localId: z.string().min(1).max(128), projectId: projectId.nullable() }).strict(),
  z.object({ action: z.literal('apply'), plan: projectPlan }).strict(),
  z.object({ action: z.literal('sync') }).strict(),
]);
export type ProjectMutation = z.infer<typeof projectMutation>;

export interface ProjectState {
  projects: Project[];
  assignments: ProjectAssignment[];
  revision: number;
  bretto: {
    configured: boolean;
    boardId?: string;
    boardUrl?: string;
    lastSync?: number;
    lastError?: string;
    lastPushed?: number;
    lastPulled?: number;
  };
}

export function projectRevision(projects: Project[], assignments: ProjectAssignment[], revision: number) {
  return `${revision}:${projects.length}:${assignments.length}`;
}

export const brettoConfigMutation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('connect'), boardUrl: z.string().url().max(2048), token: z.string().min(8).max(512).optional() }).strict(),
  z.object({ action: z.literal('sync') }).strict(),
  z.object({ action: z.literal('disconnect') }).strict(),
]);
export type BrettoConfigMutation = z.infer<typeof brettoConfigMutation>;

export const projectStateSchema = z.object({
  projects: z.array(project),
  assignments: z.array(projectAssignment),
  revision: z.number().int().nonnegative(),
  bretto: z.object({
    configured: z.boolean(),
    boardId: z.string().optional(),
    boardUrl: z.string().optional(),
    lastSync: z.number().int().nonnegative().optional(),
    lastError: z.string().optional(),
    lastPushed: z.number().int().nonnegative().optional(),
    lastPulled: z.number().int().nonnegative().optional(),
  }).strict(),
}).strict();
export const projectAgentState = projectStateSchema.extend({
  sessions: z.array(z.object({
    machine: z.string().min(1).max(128),
    localId: z.string().min(1).max(128),
    name: z.string().max(200),
    cwd: z.string().max(4096),
    status: z.union([z.literal('online'), z.literal('stale'), z.literal('offline')]),
    state: z.string().max(64),
    projectId: projectId.nullable(),
    lastSeen: z.number().int().nonnegative(),
  }).strict()).max(1000),
}).strict();
export const projectApplyResult = z.object({ created: z.number().int().nonnegative(), updated: z.number().int().nonnegative(), assignments: z.number().int().nonnegative() }).strict();

export type ProjectAgentState = z.infer<typeof projectAgentState>;
