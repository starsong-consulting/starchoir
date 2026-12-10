import { z } from 'zod';

/** Longest question header (chip) the dashboard and harness question tools accept. */
export const MAX_QUESTION_HEADER = 24;

// ask_form: an agent-defined form the operator fills in on the dashboard. The spec rides
// on the question frame (QuestionRequest.form); the answer comes back as
// QuestionResponse.form and is checked with the same validator on the coordinator,
// in the dashboard and in the agent process.

/** Question frames carrying a form may be this large; the agent socket accepts frames up to it. */
export const MAX_FORM_FRAME = 1024 * 1024;
export const SCALAR_TYPES = ['text', 'textarea', 'number', 'email', 'url', 'date', 'time', 'datetime', 'checkbox', 'toggle', 'select', 'radio', 'multiselect', 'checkboxes', 'range'] as const;
export const FIELD_TYPES = [...SCALAR_TYPES, 'markdown', 'section', 'table'] as const;
export const SUBMIT_ACTION = 'submit';
const CHOICE_TYPES = new Set(['select', 'radio', 'multiselect', 'checkboxes']);
const MULTI_TYPES = new Set(['multiselect', 'checkboxes']);
const NUMBER_TYPES = new Set(['number', 'range']);
const BOOLEAN_TYPES = new Set(['checkbox', 'toggle']);
const STRING_FORMATS: Record<string, RegExp> = {
  email: /^[^\s@]+@[^\s@]+$/,
  url: /^[a-z][a-z0-9+.-]*:\/\/\S+$/i,
  date: /^\d{4}-\d{2}-\d{2}$/,
  time: /^\d{2}:\d{2}(?::\d{2})?$/,
  datetime: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/,
};

const option = z.object({ value: z.string(), label: z.string().optional(), description: z.string().optional() }).strict();
const scalarProps = {
  name: z.string().min(1), label: z.string().optional(), help: z.string().optional(), required: z.boolean().optional(), default: z.unknown().optional(),
  placeholder: z.string().optional(), min: z.number().optional(), max: z.number().optional(), step: z.number().positive().optional(),
  minLength: z.number().int().nonnegative().optional(), maxLength: z.number().int().nonnegative().optional(), pattern: z.string().optional(),
  options: z.array(option).optional(), preview: z.boolean().optional(),
};
export const formColumn = z.object({ ...scalarProps, type: z.enum(SCALAR_TYPES), readOnly: z.boolean().optional() }).strict();
const formRow = z.object({ id: z.string().min(1), cells: z.record(z.string(), z.unknown()).optional(), detail: z.string().optional() }).strict();
export const formField = z.object({
  ...scalarProps, name: z.string().min(1).optional(), type: z.enum(FIELD_TYPES), content: z.string().optional(),
  columns: z.array(formColumn).optional(), rows: z.array(formRow).optional(), allowAdd: z.boolean().optional(), allowRemove: z.boolean().optional(),
}).strict();
const formAction = z.object({ name: z.string().min(1), label: z.string().optional(), validate: z.boolean().optional() }).strict();
export type FormColumn = z.infer<typeof formColumn>;
export type FormField = z.infer<typeof formField>;
export type FormRow = z.infer<typeof formRow>;
type Scalar = FormColumn | (FormField & { type: (typeof SCALAR_TYPES)[number] });
export type FormValues = Record<string, unknown>;
export type TableRowValue = { id: string } & Record<string, unknown>;

/** Problems in a field definition itself, before any value is checked. */
function specIssue(field: Scalar | FormField, where: string): string | undefined {
  if (CHOICE_TYPES.has(field.type)) {
    if (!field.options?.length) return `${where}: ${field.type} needs options`;
    if (new Set(field.options.map(o => o.value)).size !== field.options.length) return `${where}: option values must be distinct`;
  } else if (field.options) return `${where}: options belong to select, radio, multiselect and checkboxes`;
  if (field.min !== undefined && field.max !== undefined && field.min > field.max) return `${where}: min is greater than max`;
  if (field.minLength !== undefined && field.maxLength !== undefined && field.minLength > field.maxLength) return `${where}: minLength is greater than maxLength`;
  if (field.pattern !== undefined) { try { new RegExp(field.pattern, 'u'); } catch { return `${where}: pattern is not a valid regular expression`; } }
  if (field.default !== undefined && field.type !== 'markdown' && field.type !== 'section' && field.type !== 'table') {
    const problem = scalarError(field as Scalar, field.default, false);
    if (problem) return `${where}: default ${problem}`;
  }
}

export const formSpec = z.object({
  title: z.string().min(1), intro: z.string().optional(), fields: z.array(formField).min(1),
  submitLabel: z.string().min(1).optional(), actions: z.array(formAction).optional(),
}).strict().superRefine((form, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  const names = new Set<string>();
  for (const [i, field] of form.fields.entries()) {
    const where = `fields[${i}]${field.name ? ` (${field.name})` : ''}`;
    if (field.type === 'markdown' || field.type === 'section') {
      if (field.type === 'markdown' && !field.content && !field.label) issue(`${where}: markdown needs content`);
      continue;
    }
    if (!field.name) { issue(`${where}: ${field.type} needs a name`); continue; }
    if (names.has(field.name)) issue(`${where}: field names must be distinct`);
    names.add(field.name);
    if (field.type === 'table') {
      if (!field.columns?.length) { issue(`${where}: table needs columns`); continue; }
      const columns = new Set<string>();
      for (const [j, column] of field.columns.entries()) {
        const at = `${where}.columns[${j}] (${column.name})`;
        if (column.name === 'id' || columns.has(column.name)) issue(`${at}: column names must be distinct and not "id"`);
        columns.add(column.name);
        const problem = specIssue(column, at); if (problem) issue(problem);
      }
      const ids = new Set<string>();
      for (const row of field.rows ?? []) {
        if (ids.has(row.id)) issue(`${where}: row ids must be distinct (${row.id})`);
        ids.add(row.id);
        for (const key of Object.keys(row.cells ?? {})) if (!columns.has(key)) issue(`${where}: row ${row.id} has a cell for unknown column ${key}`);
        for (const column of field.columns) {
          const cell = row.cells?.[column.name];
          if (cell === undefined) continue;
          const problem = column.readOnly ? (typeof cell === 'string' || typeof cell === 'number' || typeof cell === 'boolean' ? undefined : 'must be text, a number or a boolean') : scalarError(column, cell, false);
          if (problem) issue(`${where}: row ${row.id} cell ${column.name} ${problem}`);
        }
      }
      continue;
    }
    if (field.columns || field.rows) issue(`${where}: columns and rows belong to tables`);
    const problem = specIssue(field, where); if (problem) issue(problem);
  }
  const actions = new Set<string>([SUBMIT_ACTION]);
  for (const action of form.actions ?? []) {
    if (actions.has(action.name)) issue(`actions: names must be distinct and not "${SUBMIT_ACTION}" (${action.name})`);
    actions.add(action.name);
  }
});
export type FormSpec = z.infer<typeof formSpec>;
export const formAnswer = z.object({ action: z.string().min(1), values: z.record(z.string(), z.unknown()) }).strict();
export type FormAnswer = z.infer<typeof formAnswer>;

export const isChoice = (type: string) => CHOICE_TYPES.has(type);
export const isMulti = (type: string) => MULTI_TYPES.has(type);

/** The empty value of a field type: what an untouched optional field returns. */
export function emptyValue(type: string): unknown {
  return MULTI_TYPES.has(type) ? [] : BOOLEAN_TYPES.has(type) ? false : NUMBER_TYPES.has(type) || type === 'select' || type === 'radio' ? null : '';
}

/** Why a value does not fit a field, or undefined. Required is checked only when asked. */
export function scalarError(field: Scalar, value: unknown, required: boolean): string | undefined {
  const { type } = field;
  if (BOOLEAN_TYPES.has(type)) {
    if (typeof value !== 'boolean') return 'must be true or false';
    return required && field.required && !value ? 'must be checked' : undefined;
  }
  if (NUMBER_TYPES.has(type)) {
    if (value === null) return required && field.required ? 'is required' : undefined;
    if (typeof value !== 'number' || !Number.isFinite(value)) return 'must be a number';
    if (field.min !== undefined && value < field.min) return `must be at least ${field.min}`;
    if (field.max !== undefined && value > field.max) return `must be at most ${field.max}`;
    return undefined;
  }
  if (MULTI_TYPES.has(type)) {
    if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) return 'must be a list of option values';
    if (new Set(value).size !== value.length || value.some(v => !field.options?.some(o => o.value === v))) return 'must list distinct options';
    if (required && field.required && !value.length) return 'needs at least one choice';
    if (value.length && field.min !== undefined && value.length < field.min) return `needs at least ${field.min} choices`;
    if (field.max !== undefined && value.length > field.max) return `allows at most ${field.max} choices`;
    return undefined;
  }
  if (type === 'select' || type === 'radio') {
    if (value === null) return required && field.required ? 'is required' : undefined;
    return typeof value === 'string' && field.options?.some(o => o.value === value) ? undefined : 'must be one of the options';
  }
  if (typeof value !== 'string') return 'must be text';
  if (!value) return required && field.required ? 'is required' : undefined;
  if (STRING_FORMATS[type] && !STRING_FORMATS[type].test(value)) return `must be a valid ${type}`;
  if (field.minLength !== undefined && value.length < field.minLength) return `must be at least ${field.minLength} characters`;
  if (field.maxLength !== undefined && value.length > field.maxLength) return `must be at most ${field.maxLength} characters`;
  if (field.pattern !== undefined && !new RegExp(`^(?:${field.pattern})$`, 'u').test(value)) return 'does not match the expected format';
  return undefined;
}

/** Starting values: defaults, given table cells, or empty values. Read-only columns are not values. */
export function initialValues(form: FormSpec): FormValues {
  const values: FormValues = {};
  for (const field of form.fields) {
    if (!field.name || field.type === 'markdown' || field.type === 'section') continue;
    if (field.type === 'table') {
      values[field.name] = (field.rows ?? []).map(row => newRow(field.columns!, row.id, row.cells));
      continue;
    }
    values[field.name] = field.default !== undefined ? field.default : emptyValue(field.type);
  }
  return values;
}
export function newRow(columns: FormColumn[], id: string, cells?: Record<string, unknown>): TableRowValue {
  const row: TableRowValue = { id };
  for (const column of columns) if (!column.readOnly) row[column.name] = cells?.[column.name] !== undefined ? cells[column.name] : column.default !== undefined ? column.default : emptyValue(column.type);
  return row;
}

/** Field errors keyed by field name, or table:rowId:column for table cells, and table for the table itself. */
export function formErrors(form: FormSpec, values: FormValues, action = SUBMIT_ACTION): Record<string, string> {
  const required = action === SUBMIT_ACTION || form.actions?.find(a => a.name === action)?.validate === true;
  const errors: Record<string, string> = {};
  for (const field of form.fields) {
    if (!field.name || field.type === 'markdown' || field.type === 'section') continue;
    const value = values[field.name];
    if (field.type !== 'table') { const problem = scalarError(field as Scalar, value, required); if (problem) errors[field.name] = problem; continue; }
    if (!Array.isArray(value)) { errors[field.name] = 'must be a list of rows'; continue; }
    const given = new Map((field.rows ?? []).map(row => [row.id, row])), seen = new Set<string>();
    for (const row of value as TableRowValue[]) {
      if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !row.id || seen.has(row.id)) { errors[field.name] = 'rows need distinct ids'; break; }
      seen.add(row.id);
      const fixed = given.has(row.id);
      if (!fixed && !field.allowAdd) { errors[field.name] = `row ${row.id} was not offered`; break; }
      for (const key of Object.keys(row)) if (key !== 'id' && !field.columns!.some(c => c.name === key && (!c.readOnly || !fixed))) { errors[field.name] = `row ${row.id} has an unexpected cell ${key}`; break; }
      for (const column of field.columns!) {
        if (column.readOnly && fixed) continue;
        const problem = scalarError(column, row[column.name], required);
        if (problem) errors[`${field.name}:${row.id}:${column.name}`] = problem;
      }
    }
    if (!field.allowRemove && !errors[field.name]) for (const id of given.keys()) if (!seen.has(id)) { errors[field.name] = `row ${id} is missing`; break; }
    if (!errors[field.name] && required && field.required && !value.length) errors[field.name] = 'needs at least one row';
  }
  return errors;
}

/** Checks a dashboard answer against its form. Returns the agent's result value, or a reason. */
export function checkFormAnswer(form: FormSpec, answer: FormAnswer): { action: string; values: FormValues } | string {
  if (answer.action !== SUBMIT_ACTION && !form.actions?.some(a => a.name === answer.action)) return `unknown action ${answer.action}`;
  const names = new Set(form.fields.flatMap(f => f.name && f.type !== 'markdown' && f.type !== 'section' ? [f.name] : []));
  for (const key of Object.keys(answer.values)) if (!names.has(key)) return `unknown field ${key}`;
  const values: FormValues = {};
  for (const name of names) values[name] = answer.values[name];
  const errors = Object.entries(formErrors(form, values, answer.action));
  if (errors.length) return errors.map(([key, problem]) => `${key} ${problem}`).join('; ');
  return { action: answer.action, values };
}

/** Readable zod problems for the agent that wrote the spec. */
export function formSpecProblem(error: z.ZodError) {
  return error.issues.slice(0, 20).map(issue => issue.path.length && issue.code !== 'custom' ? `${issue.path.join('.')}: ${issue.message}` : issue.message).join('; ');
}
