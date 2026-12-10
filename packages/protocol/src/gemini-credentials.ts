import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { readPrivate, writePrivate, agentStateDir } from './local.ts';

const key = z.string().regex(/^[\w.~+/=-]{8,512}$/);
const project = z.string().regex(/^[a-z][a-z0-9-]{4,62}$/);
const location = z.string().regex(/^[a-z0-9-]{2,40}$/);
export const geminiCredential = z.union([
  z.object({ method: z.literal('gemini-api-key'), apiKey: key }).strict(),
  z.object({ method: z.literal('vertex-ai'), apiKey: key.optional(), project: project.optional(), location: location.optional() }).strict()
    .refine(value => value.apiKey ? !value.project : !!value.project && !!value.location),
]);
export type GeminiCredential = z.infer<typeof geminiCredential>;
export const geminiCredentialInput = { key, project, location };

export function defaultStateDir() { return agentStateDir(); }
const path = (dir: string) => join(dir, 'native-credentials', 'gemini.json');

export function readGeminiCredential(dir = defaultStateDir()) {
  try { return geminiCredential.parse(JSON.parse(readPrivate(path(dir)))); } catch { return undefined; }
}
export function writeGeminiCredential(value: GeminiCredential, dir = defaultStateDir()) {
  writePrivate(path(dir), JSON.stringify(geminiCredential.parse(value)));
}
export function clearGeminiCredential(dir = defaultStateDir()) { rmSync(path(dir), { force: true }); }

// Gemini CLI reads these at startup; ACP authenticate selects the matching method.
export function geminiAuth(value: GeminiCredential | undefined) {
  if (!value) return undefined;
  if (value.method === 'gemini-api-key') return { env: { GEMINI_API_KEY: value.apiKey }, params: { methodId: value.method, _meta: { 'api-key': value.apiKey } } };
  const env: Record<string, string> = { GOOGLE_GENAI_USE_VERTEXAI: 'true' };
  if (value.apiKey) env.GOOGLE_API_KEY = value.apiKey;
  else { env.GOOGLE_CLOUD_PROJECT = value.project!; env.GOOGLE_CLOUD_LOCATION = value.location!; }
  return { env, params: { methodId: value.method } };
}
