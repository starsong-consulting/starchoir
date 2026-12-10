import { randomUUID } from 'node:crypto';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { QuestionRequest } from '../../protocol/src/index.ts';
import { MAX_SECRET_FIELDS, MAX_SECRET_PROMPT, SECRET_INPUTS, SECRET_TTL_MS, secretField, type FileOperation, type FileResult, type SecretField } from '../../protocol/src/files.ts';
import type { SessionFiles } from './files.ts';

export type SecretFieldParams = { name: string; label: string; description?: string; input?: typeof SECRET_INPUTS[number]; optional?: boolean; ttlMinutes?: number; replace?: boolean };
export type SecretParams = { prompt: string; name?: string; ttlMinutes?: number; replace?: boolean; secrets?: SecretFieldParams[] };
type Pending = { id: string; name?: string; expiresAt: number; fields?: (SecretField & { expiresAt: number })[]; finish: (result?: string | Map<string, string>) => void };
const QUESTION_MAX = 2048;
const clip = (text: string) => text.length > QUESTION_MAX ? `${text.slice(0, QUESTION_MAX - 1)}…` : text;

export class SecretRequests {
  private active?: Pending;
  /** `forms` reports whether the coordinator relays Markdown prompts and multi-secret forms. */
  constructor(private publish: (request: QuestionRequest | null) => boolean, private forms: () => boolean = () => false) {}
  private open<T extends string | Map<string, string>>(signal: AbortSignal | undefined, state: Omit<Pending, 'id' | 'finish'>, secret: Exclude<QuestionRequest['secret'], true | undefined>, prompt: string, hint: string): Promise<T | undefined> {
    if (this.active) throw new Error('A secret request is already pending.');
    if (signal?.aborted) return Promise.resolve(undefined);
    return new Promise(resolve => {
      const id = randomUUID();
      const finish = (result?: string | Map<string, string>) => {
        if (this.active?.id !== id) return;
        this.active = undefined; signal?.removeEventListener('abort', abort);
        try { this.publish(null); } catch { /* A transport failure cannot change the result. */ }
        resolve(result as T | undefined);
      };
      const abort = () => finish();
      this.active = { ...state, id, finish }; signal?.addEventListener('abort', abort, { once: true });
      try {
        if (!this.publish({ id, secret: { ...secret, ...(this.forms() ? { prompt } : {}) }, questions: [{ question: clip(prompt), header: 'Secret', multiSelect: false, options: [{ label: 'Submit privately', description: hint }, { label: 'Cancel', description: 'Do not provide a secret' }] }] })) finish();
      } catch { finish(); }
    });
  }
  request(prompt: string, signal?: AbortSignal, options: { name?: string; ttlMs?: number } = {}): Promise<string | undefined> {
    const ttlMs = options.ttlMs ?? SECRET_TTL_MS;
    return this.open(signal, { name: options.name, expiresAt: Date.now() + ttlMs }, { ...(options.name ? { name: options.name } : {}), ttlMs }, prompt, options.name ? `Store privately for reuse as “${options.name}”` : 'Store in a private file');
  }
  /** Asks for several named secrets in one form. Resolves to the path of each newly written value. */
  requestMany(prompt: string, fields: SecretField[], signal?: AbortSignal): Promise<Map<string, string> | undefined> {
    if (!this.forms()) throw new Error(MULTI_UNSUPPORTED);
    const now = Date.now();
    return this.open(signal, { expiresAt: now, fields: fields.map(field => ({ ...field, expiresAt: now + (field.ttlMs ?? SECRET_TTL_MS) })) }, { fields }, prompt, 'Store each value in a private file');
  }
  submit(operation: Extract<FileOperation, { kind: 'secret' | 'secrets' }>, files: SessionFiles): FileResult {
    const active = this.active;
    if (active?.id !== operation.requestId) return { error: 'denied' };
    if (operation.kind === 'secrets') {
      const fields = active.fields; const given = new Set(operation.values.map(item => item.name));
      if (!fields || given.size !== operation.values.length || operation.values.some(item => !fields.some(field => field.name === item.name))
          || fields.some(field => !field.optional && !field.stored && !given.has(field.name))) return { error: 'denied' };
      const paths = new Map<string, string>();
      for (const item of operation.values) {
        const result = files.execute({ kind: 'secret', requestId: operation.requestId, value: item.value });
        if (!result.complete || !result.path) return { error: 'denied' };
        try { files.rememberSecret(item.name, result.path, fields.find(field => field.name === item.name)!.expiresAt); } catch { /* The secret remains usable this once. */ }
        paths.set(item.name, result.path);
      }
      active.finish(paths);
      return { complete: true };
    }
    if (active.fields) return { error: 'denied' };
    const result = files.execute(operation);
    if (result.complete && result.path) {
      if (active.name) { try { files.rememberSecret(active.name, result.path, active.expiresAt); } catch { /* The secret remains usable this once. */ } }
      active.finish(result.path);
    }
    return result;
  }
  cancel(id?: string) { if (!id || this.active?.id === id) this.active?.finish(); }
}

export const SECRET_DESCRIPTION = 'Ask the user for a token or password through a masked dashboard dialog, without putting its value in the transcript. Returns only a private temporary file path. Name the secret to reuse it for later requests in this conversation until its time limit expires; set replace to ask for a new value. Pass secrets to ask for several values in one form (for example a username, a password and a key); the result lists one file path per name. Prompts and descriptions render as Markdown, so link the page where the user creates the credential and list the scopes it needs. Consume the files directly in commands without reading or printing their contents, shell tracing, or putting values in command arguments. Requires the connected dashboard and session file sharing. Do not ask users to paste secrets into chat.';
export const SECRET_NAME_PATTERN = '^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$';
export const SECRET_PARAMETER_HELP = {
  prompt: 'Explain which credential is needed and what it will be used for, in Markdown. With secrets, this is the introduction above the form. Do not include secret values.',
  name: 'Stable name for this credential, such as github-token. Enables reuse until the time limit expires.',
  ttlMinutes: 'How long a named secret may be reused. Defaults to 60 minutes; maximum 7 days.',
  replace: 'Ask again and replace the stored value for this name.',
  secrets: `Ask for 1 to ${MAX_SECRET_FIELDS} secrets in one form instead of a single value. Names must be unique. Stored, unexpired names are reused unless replace is set. Do not combine with the top-level name, ttlMinutes or replace.`,
  label: 'Short field label shown to the user, such as "API token".',
  description: 'Optional Markdown help for this field.',
  input: 'password (default, masked), text (visible single line, such as a username) or multiline (visible, for keys and PEM blocks).',
  optional: 'Let the user leave this field empty.',
};
export const MULTI_UNSUPPORTED = 'This coordinator does not support multi-secret forms. Nothing was requested. Call request_secret once per secret without the secrets parameter.';
const SECRET_HANDLING = 'Consume it without displaying its value or placing it in command arguments.';
const ttl = (minutes?: number) => Math.min(7 * 86_400_000, Math.max(60_000, Math.round((minutes ?? 60) * 60_000)));

/** Checks a multi-secret request. Throws a message the model can act on. */
export function secretFields(params: SecretParams): (SecretField & { replace?: boolean })[] | undefined {
  if (params.secrets === undefined) return undefined;
  if (params.name !== undefined || params.ttlMinutes !== undefined || params.replace !== undefined) throw new Error('With secrets, set name, ttlMinutes and replace on each entry, not at the top level.');
  if (!Array.isArray(params.secrets) || params.secrets.length < 1 || params.secrets.length > MAX_SECRET_FIELDS) throw new Error(`secrets takes 1 to ${MAX_SECRET_FIELDS} entries.`);
  const fields = params.secrets.map(item => {
    const parsed = secretField.safeParse({ name: item?.name?.trim?.(), label: item?.label?.trim?.(), ...(item?.description?.trim?.() ? { description: item.description.trim() } : {}), ...(item?.input && item.input !== 'password' ? { input: item.input } : {}), ...(item?.optional ? { optional: true } : {}), ttlMs: ttl(item?.ttlMinutes) });
    if (!parsed.success) throw new Error(`Invalid secrets entry ${JSON.stringify(String(item?.name ?? '').slice(0, 80))}: ${parsed.error.issues[0].path.join('.') || 'entry'} is missing or out of range.`);
    return { ...parsed.data, ...(item.replace ? { replace: true } : {}) };
  });
  if (new Set(fields.map(field => field.name)).size !== fields.length) throw new Error('Each secrets entry needs a unique name.');
  return fields;
}

async function requestSecrets(files: SessionFiles, requests: SecretRequests, prompt: string, fields: NonNullable<ReturnType<typeof secretFields>>, signal?: AbortSignal) {
  const shown = fields.map(({ replace, ...field }) => ({ ...field, ...(!replace && files.findSecret(field.name) ? { stored: true as const } : {}) }));
  const written = shown.every(field => field.stored) ? new Map<string, string>() : await requests.requestMany(prompt, shown, signal);
  if (!written) return { text: 'Secret request cancelled or unavailable. No values were stored.', details: { cancelled: true } };
  const secrets = shown.map((field): { name: string; status: 'stored' | 'reused' | 'not_provided'; path?: string; expiresAt?: number } => {
    const stored = files.findSecret(field.name); const path = written.get(field.name) ?? stored?.path;
    return path ? { name: field.name, status: written.has(field.name) ? 'stored' : 'reused', path, ...(stored ? { expiresAt: stored.expiresAt } : {}) } : { name: field.name, status: 'not_provided' };
  });
  const lines = secrets.map(item => item.path ? `- ${item.name}: ${JSON.stringify(item.path)} (${item.status === 'reused' ? 'already stored, reused' : 'stored'}${item.expiresAt ? `, reusable until ${new Date(item.expiresAt).toISOString()}` : ''})` : `- ${item.name}: not provided`);
  return { text: `Secret files:\n${lines.join('\n')}\nConsume them without displaying their values or placing them in command arguments.`, details: { secrets } };
}

/** Reuses live named secrets or asks the dashboard. The reply carries only file paths. */
export async function requestSecret(files: SessionFiles, requests: SecretRequests, params: SecretParams, signal?: AbortSignal): Promise<{ text: string; details: Record<string, unknown> }> {
  const fields = secretFields(params);
  if (fields) return requestSecrets(files, requests, params.prompt, fields, signal);
  const name = params.name?.trim();
  const ttlMs = ttl(params.ttlMinutes);
  if (name) {
    const existing = files.findSecret(name);
    if (existing && !params.replace) return { text: `Secret file: ${JSON.stringify(existing.path)} for “${name}”, reusable until ${new Date(existing.expiresAt).toISOString()}. ${SECRET_HANDLING}`, details: { path: existing.path, name, expiresAt: existing.expiresAt } };
  }
  const path = await requests.request(params.prompt, signal, { name, ttlMs });
  const stored = path && name ? files.findSecret(name) : undefined;
  return { text: path ? `Secret file: ${JSON.stringify(path)}${stored ? ` for “${name}”, reusable until ${new Date(stored.expiresAt).toISOString()}` : ''}. ${SECRET_HANDLING}${stored ? '' : ' Delete after use; expires within one hour.'}` : 'Secret request cancelled or unavailable.', details: path ? { path, ...(stored ? { name, expiresAt: stored.expiresAt } : {}) } : { cancelled: true } };
}

export function secretTool(pi: ExtensionAPI, requests: SecretRequests, currentFiles: () => SessionFiles | undefined) {
  if (typeof pi.registerTool !== 'function') return;
  pi.registerTool({
    name: 'request_secret', label: 'Request secret',
    description: SECRET_DESCRIPTION,
    parameters: Type.Object({
      prompt: Type.String({ minLength: 1, maxLength: MAX_SECRET_PROMPT, description: SECRET_PARAMETER_HELP.prompt }),
      name: Type.Optional(Type.String({ minLength: 1, maxLength: 80, pattern: SECRET_NAME_PATTERN, description: SECRET_PARAMETER_HELP.name })),
      ttlMinutes: Type.Optional(Type.Integer({ minimum: 1, maximum: 10080, description: SECRET_PARAMETER_HELP.ttlMinutes })),
      replace: Type.Optional(Type.Boolean({ description: SECRET_PARAMETER_HELP.replace })),
      secrets: Type.Optional(Type.Array(Type.Object({
        name: Type.String({ minLength: 1, maxLength: 80, pattern: SECRET_NAME_PATTERN, description: SECRET_PARAMETER_HELP.name }),
        label: Type.String({ minLength: 1, maxLength: 120, description: SECRET_PARAMETER_HELP.label }),
        description: Type.Optional(Type.String({ maxLength: 2048, description: SECRET_PARAMETER_HELP.description })),
        input: Type.Optional(Type.Union(SECRET_INPUTS.map(kind => Type.Literal(kind)), { description: SECRET_PARAMETER_HELP.input })),
        optional: Type.Optional(Type.Boolean({ description: SECRET_PARAMETER_HELP.optional })),
        ttlMinutes: Type.Optional(Type.Integer({ minimum: 1, maximum: 10080, description: SECRET_PARAMETER_HELP.ttlMinutes })),
        replace: Type.Optional(Type.Boolean({ description: SECRET_PARAMETER_HELP.replace })),
      }), { minItems: 1, maxItems: MAX_SECRET_FIELDS, description: SECRET_PARAMETER_HELP.secrets })),
    }),
    execute: async (_id, params, signal, _update, ctx) => {
      const files = currentFiles();
      if (!files || files.localId !== ctx.sessionManager.getSessionId()) throw new Error('Private secret input is unavailable for this session.');
      const { text, details } = await requestSecret(files, requests, params, signal);
      return { content: [{ type: 'text', text }], details };
    },
  });
}
