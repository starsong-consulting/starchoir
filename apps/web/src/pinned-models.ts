import { z } from 'zod';
import { MAX_MODEL_KEY } from '../../../packages/protocol/src/index.ts';
export const PINNED_MODELS_KEY = 'starchoir-pinned-models-v1';
export const MAX_PINNED_MODELS = 100;
const preferences = z.object({ version: z.literal(1), tab: z.enum(['all', 'pinned']), models: z.array(z.string().min(1).max(MAX_MODEL_KEY).regex(/^[^\x00-\x1f\x7f]*$/)).max(MAX_PINNED_MODELS) }).strict();
export type ModelPreferences = z.infer<typeof preferences>;
export function parseModelPreferences(raw: string | null): ModelPreferences | undefined {
  if (!raw || raw.length > 65_536) return;
  try { const value = preferences.safeParse(JSON.parse(raw)); if (value.success) return { ...value.data, models: [...new Set(value.data.models)] }; } catch { /* Ignore malformed preferences without touching other storage. */ }
}
export function readModelPreferences(): ModelPreferences | undefined {
  try { return parseModelPreferences(window.localStorage.getItem(PINNED_MODELS_KEY)); } catch { return; }
}
