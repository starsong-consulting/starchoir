import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { machineConfig } from '../../protocol/src/index.ts';
import type { MailOperation } from '../../protocol/src/mail-rpc.ts';
import { MailBroker } from './broker.ts';
import { relaySocket } from './transport.ts';
const configSchema = z.object({ stateDir: z.string().startsWith('/'), agentMail: z.string().startsWith('/'), url: z.string().regex(/^http:\/\/127\.0\.0\.1:\d{1,5}$/), relay: z.object({ host: z.string().regex(/^[a-zA-Z0-9.-]+$/), user: z.string().regex(/^[a-zA-Z0-9_-]+$/), knownHosts: z.string().startsWith('/') }).strict(), grants: z.record(z.string().uuid(), z.object({ accounts: z.array(z.string().regex(/^[a-zA-Z0-9_-]+$/)).max(100), drafts: z.boolean() }).strict()) }).strict();
const tokensSchema = z.record(z.string().uuid(), z.string().min(1));
// Options come before `--` and positionals after it, so a query or message ID that starts with "-" stays a value.
export function cliArgs(operation: MailOperation, url: string, file?: string): string[] {
  const account = operation.account!; const action = operation.action === 'check' ? 'folders' : operation.action;
  if (action === 'accounts') return ['accounts', '--url', url];
  if (action.startsWith('draft_')) return ['draft', action.slice(6), '--url', url, ...(file ? ['--file', file] : []), ...(action === 'draft_edit' ? ['--expected-sha256', operation.expectedSha256!] : []), ...(action === 'draft_list' ? ['--limit', String(operation.limit ?? 10)] : []), '--', account, ...(['draft_read', 'draft_edit'].includes(action) ? [operation.messageId!] : [])];
  return [action, '--url', url, ...(['list', 'search', 'read'].includes(action) ? ['--folder', operation.folder ?? 'INBOX'] : []), ...(['list', 'search'].includes(action) ? ['--limit', String(operation.limit ?? 10), '--page', String(operation.page ?? 1)] : []), '--', account, ...(action === 'search' ? [operation.query!] : action === 'read' ? [operation.messageId!] : [])];
}
async function main() {
  const config = configSchema.parse(JSON.parse(readFileSync(process.argv[2], 'utf8'))); const credentials = process.env.CREDENTIALS_DIRECTORY; if (!credentials) throw new Error('Service credentials unavailable');
  const machine = machineConfig.parse(JSON.parse(readFileSync(join(credentials, 'coordinator'), 'utf8'))); const tokens = tokensSchema.parse(JSON.parse(readFileSync(join(credentials, 'agent-tokens'), 'utf8')));
  const broker = new MailBroker({ config: machine, stateDir: config.stateDir, grants: config.grants, socket: url => relaySocket(url, { ...config.relay, identity: join(credentials, 'relay.key') }), status: value => { if (value.startsWith('denied')) console.error('Coordinator authorization denied'); }, execute: async (operation, caller) => {
    const token = tokens[caller]; if (!token) throw new Error('No Agent Mail token for this machine');
    let directory: string | undefined;
    try {
      let file: string | undefined; if (operation.message !== undefined) { directory = mkdtempSync(join(process.env.RUNTIME_DIRECTORY ?? '/run/agent-mail-broker', 'mime-')); file = join(directory, 'draft.eml'); writeFileSync(file, operation.message, { flag: 'wx', mode: 0o600 }); }
      return await new Promise<unknown>((resolve, reject) => { const child = execFile(config.agentMail, cliArgs(operation, config.url, file), { timeout: 95000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: config.stateDir, LANG: 'C.UTF-8', AGENT_MAIL_TOKEN: token } }, (error, stdout) => { if (error) reject(new Error('Mail operation failed')); else { try { const result = JSON.parse(stdout); if (result.error) reject(new Error('Mail operation failed')); else resolve(result); } catch { reject(new Error('Invalid mail result')); } } }); child.stdin?.end(); });
    } finally { if (directory) rmSync(directory, { recursive: true, force: true }); }
  } });
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => { broker.stop(); process.exit(0); }); broker.start();
}
if (process.argv[1]?.endsWith('/daemon.js')) void main().catch(() => { console.error('Mail broker startup failed; private details suppressed.'); process.exitCode = 1; });
