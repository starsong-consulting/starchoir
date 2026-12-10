import { z } from 'zod';

// Only the CLI's hosted manual redirect is usable from a different device. Do not
// forward callback URLs, arbitrary OAuth clients, or unrecognized query fields.
export function manualClaudeUrl(value: string) {
  try {
    if (value.length > 4096 || /[\x00-\x20\x7f]/.test(value)) return false;
    const u = new URL(value), q = u.searchParams;
    const fields = ['code','client_id','response_type','redirect_uri','scope','code_challenge','code_challenge_method','state'];
    return u.origin === 'https://claude.com' && u.pathname === '/cai/oauth/authorize' && !u.username && !u.password && !u.hash &&
      q.size === fields.length && fields.every(key => q.has(key)) && q.get('client_id') === '9d1c250a-e61b-44d9-88ed-5944d1962f5e' &&
      q.get('redirect_uri') === 'https://platform.claude.com/oauth/code/callback' && q.get('response_type') === 'code' && q.get('code') === 'true' &&
      q.get('code_challenge_method') === 'S256' && /^[\w-]{43}$/.test(q.get('code_challenge')!) && /^[\w-]{16,128}$/.test(q.get('state')!) &&
      /^[a-z_:]+(?: [a-z_:]+)*$/.test(q.get('scope')!);
  } catch { return false; }
}
const job = z.string().uuid();
export const claudeLoginOperation = z.discriminatedUnion('action', [
  z.object({action:z.literal('status')}).strict(), z.object({action:z.literal('start')}).strict(),
  z.object({action:z.literal('cancel'), job}).strict(),
  z.object({action:z.literal('submit'), job, response:z.string().max(2048).regex(/^[\w.~-]+#[\w-]{16,128}$/)}).strict(),
]);
export const claudeLoginResult = z.union([
  z.object({state:z.enum(['signed-in','signed-out','unknown','failed','terminal','expired','disabled','busy','unavailable'])}).strict(),
  z.object({state:z.enum(['starting','verifying']),job}).strict(),
  z.object({state:z.literal('waiting'),job,url:z.string().max(4096).refine(manualClaudeUrl)}).strict(),
]);
export type ClaudeLoginOperation = z.infer<typeof claudeLoginOperation>;
export type ClaudeLoginResult = z.infer<typeof claudeLoginResult>;
