import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

const modelName = z.string().min(1).max(512).regex(/^[^\x00-\x1f\x7f]*$/);
const effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
const preferences = z.object({ model: modelName.optional(), effort: effort.optional() });
export function claudePreferences(db: DatabaseSync, machine: string) {
  db.exec('CREATE TABLE IF NOT EXISTS claude_preferences(machine TEXT,id TEXT,value TEXT NOT NULL,PRIMARY KEY(machine,id))');
  return {
    read(id: string) {
      const row = db.prepare('SELECT value FROM claude_preferences WHERE machine=? AND id=?').get(machine, id);
      return row ? preferences.parse(JSON.parse(String(row.value))) : {};
    },
    write(id: string, value: z.infer<typeof preferences>) {
      db.prepare('INSERT OR REPLACE INTO claude_preferences VALUES (?,?,?)').run(machine, id, JSON.stringify(value));
    },
  };
}

export type Control = (subtype: string, fields?: Record<string, unknown>) => Promise<Record<string, any>>;
export function permissionChoices(help: string) {
  // Commander wraps the description and choice list to the terminal width.
  const option = help.split(/\n\s*(?=-{1,2}[a-zA-Z])/).find(line => line.trimStart().startsWith('--permission-mode <mode>'));
  const choices = option?.match(/\(choices:([^)]*)\)/)?.[1] ?? '';
  return ['default', ...['acceptEdits', 'auto', 'dontAsk', 'plan', 'bypassPermissions'].filter(mode => choices.includes(`"${mode}"`))];
}

export async function claudeModels(init: Record<string, any>, control: Control, busy: () => boolean, id: string, store?: ReturnType<typeof claudePreferences>) {
  const catalog = new Map<string, { resolved?: string; levels: z.infer<typeof effort>[] }>();
  for (const row of Array.isArray(init.models) ? init.models : []) {
    if (!row || row.disabled || !modelName.safeParse(row.value).success) continue;
    catalog.set(row.value, { resolved: modelName.safeParse(row.resolvedModel).data, levels: effort.options.filter(level => row.supportsEffort !== false && Array.isArray(row.supportedEffortLevels) && row.supportedEffortLevels.includes(level)) });
  }
  // Claude Code reaches its newest models only through aliases (default, opus, fable); list their
  // resolved IDs too so they can be pinned and selected by name.
  for (const { resolved, levels } of [...catalog.values()]) if (resolved && !catalog.has(resolved)) catalog.set(resolved, { resolved, levels });
  let current: string | undefined, appliedModel: string | undefined, thinking: z.infer<typeof effort> | undefined;
  let saved = store?.read(id) ?? {};
  async function read(requested?: string) {
    const response = await control('get_settings');
    const applied = response.subtype === 'success' && response.response?.applied;
    appliedModel = modelName.safeParse(applied?.model).data;
    thinking = effort.safeParse(applied?.effort).data;
    const matches = (key?: string) => !!key && (key === appliedModel || catalog.get(key)?.resolved === appliedModel && !!appliedModel);
    current = matches(requested) ? requested : appliedModel && ([...catalog.keys()].find(matches) ?? appliedModel);
    return appliedModel !== undefined;
  }
  async function select(key: string) {
    if (busy() || !catalog.has(key) || (await control('set_model', { model: key })).subtype !== 'success') return false;
    if (!await read(key) || current !== key) return false;
    saved = { model: key, ...(saved.effort === thinking ? { effort: thinking } : {}) }; store?.write(id, saved); return true;
  }
  async function setThinking(value: string) {
    const level = effort.safeParse(value).data;
    if (busy() || !current || !level || !catalog.get(current)?.levels.includes(level)) return false;
    if ((await control('apply_flag_settings', { settings: { effortLevel: level } })).subtype !== 'success') return false;
    if (!await read(current) || thinking !== level) return false;
    saved = { ...saved, effort: level }; store?.write(id, saved); return true;
  }
  await read(saved.model);
  const restore = saved;
  if (restore.model && catalog.has(restore.model) && !await select(restore.model)) throw Error('Claude could not restore selected model');
  if (restore.effort && current && catalog.get(current)?.levels.includes(restore.effort) && !await setThinking(restore.effort)) throw Error('Claude could not restore selected effort');
  return { get models() { return [...catalog.keys()]; }, get current() { return current; }, get appliedModel() { return appliedModel; }, get thinking() { return thinking; }, get levels() { return catalog.get(current ?? '')?.levels ?? []; }, select, setThinking };
}
