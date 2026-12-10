import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { machineConfig } from '../../protocol/src/index.ts';
import type { MailOperation } from '../../protocol/src/mail-rpc.ts';
import { MailBroker } from './broker.ts';
import { relaySocket } from './transport.ts';
const configSchema = z.object({ stateDir: z.string().startsWith('/'), library: z.string().startsWith('/'), adapter: z.string().startsWith('/'), himalaya: z.string().startsWith('/'), relay: z.object({ host: z.string().regex(/^[a-zA-Z0-9.-]+$/), user: z.string().regex(/^[a-zA-Z0-9_-]+$/), knownHosts: z.string().startsWith('/') }).strict(), grants: z.record(z.string().uuid(), z.object({ accounts: z.array(z.string().regex(/^[a-zA-Z0-9_-]+$/)).max(100), drafts: z.boolean() }).strict()) }).strict();
export function cliArgs(operation: MailOperation, file?: string): string[] {
  const account = operation.account!;
  if (operation.action.startsWith('draft_')) return ['draft', operation.action.slice(6), account, ...(['draft_read', 'draft_edit'].includes(operation.action) ? [operation.messageId!] : []), ...(file ? ['--file', file] : []), ...(operation.action === 'draft_edit' ? ['--expected-sha256', operation.expectedSha256!] : []), ...(operation.action === 'draft_list' ? ['--limit', String(operation.limit ?? 10)] : [])];
  return [operation.action, account, ...(['list', 'search', 'read'].includes(operation.action) ? ['--folder', operation.folder ?? 'INBOX'] : []), ...(['list', 'search'].includes(operation.action) ? ['--limit', String(operation.limit ?? 10), '--page', String(operation.page ?? 1)] : []), ...(operation.action === 'search' ? [operation.query!] : operation.action === 'read' ? [operation.messageId!] : [])];
}
async function main() {
  const config = configSchema.parse(JSON.parse(readFileSync(process.argv[2], 'utf8'))); const credentials = process.env.CREDENTIALS_DIRECTORY; if (!credentials) throw new Error('Service credentials unavailable');
  const machine = machineConfig.parse(JSON.parse(readFileSync(join(credentials, 'coordinator'), 'utf8'))); const payload = JSON.parse(readFileSync(join(credentials, 'mail-secrets'), 'utf8'));
  const accounts = Object.fromEntries(Object.entries(payload.accounts).map(([alias, profile]) => { const value = profile as { email: string; backend: string; from_aliases?: string[] }; return [alias, { email: value.email, backend: value.backend, fromAliases: value.from_aliases ?? [] }]; }));
  const broker = new MailBroker({ config: machine, stateDir: config.stateDir, accounts, grants: config.grants, socket: url => relaySocket(url, { ...config.relay, identity: join(credentials, 'relay.key') }), status: value => { if (value.startsWith('denied')) console.error('Coordinator authorization denied'); }, execute: async operation => {
    let directory: string | undefined;
    try {
      let file: string | undefined; if (operation.message !== undefined) { directory = mkdtempSync(join(process.env.RUNTIME_DIRECTORY ?? '/run/agent-mail-broker', 'mime-')); file = join(directory, 'draft.eml'); writeFileSync(file, operation.message, { flag: 'wx', mode: 0o600 }); }
      return await new Promise<unknown>((resolve, reject) => { const child = execFile('/usr/bin/python3', [config.adapter, ...cliArgs(operation, file)], { timeout: 95000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: config.stateDir, LANG: 'C.UTF-8', CREDENTIALS_DIRECTORY: credentials, AGENT_MAIL_LIBRARY: config.library, AGENT_MAIL_HIMALAYA: config.himalaya, PYTHONDONTWRITEBYTECODE: '1' } }, (error, stdout) => { if (error) reject(new Error('Mail operation failed')); else { try { const result = JSON.parse(stdout); if (result.error) reject(new Error('Mail operation failed')); else resolve(result); } catch { reject(new Error('Invalid mail result')); } } }); child.stdin?.end(); });
    } finally { if (directory) rmSync(directory, { recursive: true, force: true }); }
  } });
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => { broker.stop(); process.exit(0); }); broker.start();
}
if (process.argv[1]?.endsWith('/daemon.js')) void main().catch(() => { console.error('Mail broker startup failed; private details suppressed.'); process.exitCode = 1; });
