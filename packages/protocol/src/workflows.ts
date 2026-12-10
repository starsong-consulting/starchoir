import { z } from 'zod';

export const WORKFLOW_SCOPES = ['session', 'label', 'project', 'workspace', 'global'] as const;
export type WorkflowScope = typeof WORKFLOW_SCOPES[number];
/** Most specific first; a narrower workflow shadows a broader one with the same name. */
export const SCOPE_PRECEDENCE: Record<WorkflowScope, number> = { session: 0, label: 1, project: 2, workspace: 3, global: 4 };
export const MAX_WORKFLOWS = 500;
export const MAX_WORKFLOW_BODY = 16_000;
export const MAX_PARAMETER_VALUE = 2000;

export const workflowName = z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9-]*$/, 'Use lowercase letters, digits and dashes.');
const parameterName = z.string().min(1).max(40).regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Parameter names use letters, digits and underscores.');
const line = (max: number) => z.string().max(max).regex(/^[^\x00-\x1f\x7f]*$/);
export const workflowParameter = z.object({
  name: parameterName,
  type: z.enum(['string', 'enum', 'boolean', 'path']),
  description: line(300).optional(),
  required: z.boolean().optional(),
  default: line(MAX_PARAMETER_VALUE).optional(),
  values: z.array(line(100).min(1)).min(1).max(20).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.type === 'enum' && !value.values) ctx.addIssue({ code: 'custom', message: `Parameter ${value.name} needs a list of values.`, path: ['values'] });
  if (value.type !== 'enum' && value.values) ctx.addIssue({ code: 'custom', message: `Only enum parameters take values.`, path: ['values'] });
  if (value.default !== undefined && value.default !== '' && parameterError(value, value.default)) ctx.addIssue({ code: 'custom', message: `Default for ${value.name} is not valid.`, path: ['default'] });
});
export type WorkflowParameter = z.infer<typeof workflowParameter>;
export const workflowParameters = z.array(workflowParameter).max(12).superRefine((list, ctx) => {
  if (new Set(list.map(item => item.name)).size !== list.length) ctx.addIssue({ code: 'custom', message: 'Parameter names must be unique.' });
});
export const workflowContent = z.object({
  name: workflowName,
  description: line(500).trim().min(1),
  body: z.string().trim().min(1).max(MAX_WORKFLOW_BODY),
  parameters: workflowParameters,
}).strict();
export type WorkflowContent = z.infer<typeof workflowContent>;

/** Who made a change: the dashboard user, or an agent session identified by its conversation. */
export const workflowAuthor = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user') }).strict(),
  z.object({ kind: z.literal('session'), machine: z.string().max(100), localId: z.string().max(300), name: z.string().max(200).optional() }).strict(),
]);
export type WorkflowAuthor = z.infer<typeof workflowAuthor>;

/**
 * target is '' for global, a label, project or workspace id, or for session scope the
 * conversation key JSON.stringify([machine, localId]).
 */
const scopeFields = { scope: z.enum(WORKFLOW_SCOPES), target: z.string().max(500) };
export const sessionTarget = (machine: string, localId: string) => JSON.stringify([machine, localId]);

export const workflowSummary = z.object({
  id: z.string().uuid(), name: workflowName, description: z.string(), parameters: workflowParameters, ...scopeFields,
  enabled: z.boolean(), revision: z.number().int().positive(), updated: z.number().int(), updatedBy: workflowAuthor,
  shadowed: z.boolean().optional(),
}).strict();
export type WorkflowSummary = z.infer<typeof workflowSummary>;
export const workflow = workflowSummary.extend({ body: z.string(), created: z.number().int() }).strict();
export type Workflow = z.infer<typeof workflow>;
export const workflowVersion = z.object({
  version: z.number().int().positive(), name: workflowName, description: z.string(), body: z.string(), parameters: workflowParameters,
  ...scopeFields, enabled: z.boolean(), author: workflowAuthor, created: z.number().int(),
}).strict();
export type WorkflowVersion = z.infer<typeof workflowVersion>;

const revision = z.number().int().nonnegative();
export const workflowMutation = z.discriminatedUnion('action', [
  workflowContent.extend({ action: z.literal('save'), id: z.string().uuid().optional(), revision, ...scopeFields, enabled: z.boolean().optional() }).strict(),
  z.object({ action: z.literal('set_enabled'), id: z.string().uuid(), revision, enabled: z.boolean() }).strict(),
  z.object({ action: z.literal('restore'), id: z.string().uuid(), revision, version: z.number().int().positive() }).strict(),
  z.object({ action: z.literal('delete'), id: z.string().uuid(), revision }).strict(),
]);
export type WorkflowMutation = z.infer<typeof workflowMutation>;

/** Agent tool operations. The coordinator resolves the caller's scopes from its connection. */
export const workflowOperation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }).strict(),
  z.object({ action: z.literal('get'), name: workflowName, params: z.record(z.string().max(40), z.union([z.string().max(MAX_PARAMETER_VALUE), z.boolean()])).optional() }).strict(),
  workflowContent.extend({ action: z.literal('save'), parameters: workflowParameters.optional(), scope: z.enum(WORKFLOW_SCOPES).optional(), id: z.string().uuid().optional(), revision: revision.optional() }).strict(),
]);
export type WorkflowOperation = z.infer<typeof workflowOperation>;
export const workflowResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('workflows'), workflows: z.array(workflowSummary).max(MAX_WORKFLOWS) }).strict(),
  z.object({ kind: z.literal('workflow'), workflow, rendered: z.string().optional(), missing: z.array(z.string()).optional() }).strict(),
  z.object({ kind: z.literal('saved'), workflow: workflowSummary }).strict(),
  z.object({ kind: z.literal('error'), error: z.enum(['invalid', 'conflict', 'not_found', 'denied', 'limited', 'unavailable', 'uncertain', 'approval_pending']), message: z.string().max(500).optional() }).strict(),
]);
export type WorkflowResult = z.infer<typeof workflowResult>;

export function parameterError(parameter: WorkflowParameter, value: string): string | undefined {
  if (value.length > MAX_PARAMETER_VALUE) return `${parameter.name} is too long.`;
  if (parameter.type === 'enum' && !parameter.values?.includes(value)) return `${parameter.name} must be one of ${parameter.values?.join(', ')}.`;
  if (parameter.type === 'boolean' && value !== 'true' && value !== 'false') return `${parameter.name} must be true or false.`;
  if (parameter.type !== 'string' && /[\r\n]/.test(value)) return `${parameter.name} must be a single line.`;
}

/**
 * Substitutes {{name}} placeholders. Unknown placeholders stay as written so a typo is visible
 * in the result. Unfilled optional parameters render empty.
 */
export function renderWorkflow(body: string, parameters: WorkflowParameter[], input: Record<string, string | boolean | undefined>) {
  const values = new Map<string, string>(); const missing: string[] = []; const errors: string[] = [];
  for (const parameter of parameters) {
    const raw = input[parameter.name];
    const value = raw === undefined || raw === '' ? parameter.default ?? '' : String(raw);
    if (!value && parameter.required) { missing.push(parameter.name); continue; }
    const error = value ? parameterError(parameter, value) : undefined;
    if (error) errors.push(error); else values.set(parameter.name, value);
  }
  const text = body.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, (match, name: string) => values.get(name) ?? match);
  return { text, missing, errors };
}

/** The line that ties a run in the transcript back to an exact workflow version. */
export const workflowHeader = (item: Pick<Workflow, 'name' | 'revision'>) => `Workflow ${item.name} v${item.revision}`;
