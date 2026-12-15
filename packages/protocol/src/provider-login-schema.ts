import { z } from 'zod';
const id = z.string().regex(/^(pi|native):[a-z0-9-]{1,60}$/);
const job = z.string().uuid();
const text = z.string().max(4096).regex(/^[^\x00-\x1f\x7f]*$/);
// An API key: printable, no whitespace. It is written to the credential store and never returned.
const key = z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/);
export const loginOperation = z.discriminatedUnion('action', [
  z.object({action:z.literal('inventory'), keys:z.literal(true).optional()}).strict(),
  z.object({action:z.literal('key_status'), provider:id}).strict(),
  z.object({action:z.literal('set_key'), provider:id, key}).strict(),
  z.object({action:z.literal('remove_key'), provider:id}).strict(),
  z.object({action:z.literal('start'), provider:id}).strict(),
  z.object({action:z.literal('status'), provider:id}).strict(),
  z.object({action:z.literal('cancel'), provider:id, job}).strict(),
  z.object({action:z.literal('answer'), provider:id, job, step:job, value:text}).strict(),
]);
const https = text.refine(v => { try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password; } catch { return false; } });
const issue = z.enum(['provider','prompt','link','device','google','method']);
export type LoginIssue = z.infer<typeof issue>;
export const loginResult = z.discriminatedUnion('state', [
  z.object({state:z.literal('inventory'), providers:z.array(id).max(100), piAvailable:z.boolean(), keyProviders:z.array(id).max(100).optional()}).strict(),
  // stored: a key in Pi's credential store; oauth: an OAuth login a key would replace; source: where another key comes from, such as an environment variable.
  z.object({state:z.literal('key'), stored:z.boolean(), oauth:z.boolean(), source:z.string().max(120).regex(/^[^\x00-\x1f\x7f]*$/).optional()}).strict(),
  z.object({state:z.enum(['idle','failed','complete','busy','unavailable','signed-in','signed-out','unknown'])}).strict(),
  z.object({state:z.literal('unsupported'),issue}).strict(),
  z.object({state:z.literal('pending'), job, url:https.optional(), code:z.string().regex(/^[\w-]{3,32}$/).optional(),
    prompt:z.object({step:job, kind:z.enum(['select','text','manual_code']), message:text, options:z.array(z.object({id:text,label:text}).strict()).max(12).optional()}).strict().optional()}).strict(),
]);
export type LoginOperation = z.infer<typeof loginOperation>;
export const KEY_ACTIONS: readonly string[] = ['key_status', 'set_key', 'remove_key'];
export type LoginResult = z.infer<typeof loginResult>;

// Verify links again at the browser boundary, including results from a remote launcher.
const hosts:Record<string,string[]> = {
  'pi:openai-codex':['auth.openai.com'], 'pi:openai':['auth.openai.com'], 'pi:anthropic':['claude.ai','claude.com'],
  'pi:openrouter':['openrouter.ai'], 'pi:github-copilot':['github.com'], 'pi:kimi-coding':['kimi.com','www.kimi.com','auth.kimi.com'],
  'pi:xai':['x.ai','auth.x.ai','accounts.x.ai'], 'pi:meta':['meta.com','www.meta.com','auth.meta.com','meta.ai','www.meta.ai'], 'pi:radius':['radius.pi.dev','pi.dev','auth.pi.dev'],
  'native:vibe':['auth.mistral.ai','console.mistral.ai','chat.mistral.ai'],
  'native:codex':['auth.openai.com'], 'native:gemini':['accounts.google.com'], 'native:agy':['accounts.google.com'],
};
export function supportedProvider(provider:string) { return Object.hasOwn(hosts, provider); }
export function officialLoginUrl(provider:string, value:string) {
  try {
    const u = new URL(value);
    return value.length <= 4096 && !/[\s\x00-\x1f]/.test(value) && u.origin === `https://${u.hostname}` && !u.username && !u.password && !u.hash &&
      (hosts[provider]?.includes(u.hostname) || provider === 'pi:github-copilot' && /^[a-z0-9-]+\.ghe\.com$/.test(u.hostname)) && ![...u.searchParams].some(([k,v])=>/token|secret/i.test(k) && !(provider === 'pi:openai-codex' && k === 'id_token_add_organizations' && v === 'true'));
  } catch { return false; }
}
