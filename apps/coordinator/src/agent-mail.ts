import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { readPrivate } from '../../../packages/protocol/src/local.ts';
import { mailPreview, sessionMailConfig, sessionMailResult, type SessionMailOperation, type SessionMailResult, type sessionMailChange } from '../../../packages/protocol/src/agent-mail.ts';
import type { PushAlerts } from './push.ts';

const item = z.object({ kind: z.enum(['held', 'access', 'agent', 'permission']), id: z.number().int().positive().safe() });
// session: the Starchoir conversation (machine/localId) of a session agent; null for token agents and older Agent Mail.
const pending = item.extend({ created_at: z.string(), agent: z.string(), account: z.string().nullable(), session: z.string().nullish() });
const queue = z.object({
  pending: z.array(pending),
  activity: z.array(z.object({ id: z.number(), ts: z.string(), agent: z.string().nullable(), operation: z.string(), account: z.string().nullable(), outcome: z.string(), session: z.string().nullish() }))
});
const reviewQueue = queue.extend({ pending: z.array(pending.extend({ subject: z.string().optional(), recipient: z.string().optional(), reason: z.string().nullish() })) });
const decision = z.object({ ticket: z.string().uuid(), choice: z.enum(['send', 'discard', 'hour', 'deny', 'approve', 'reject', 'once', 'run', 'forever']) }).strict();
const preview = mailPreview.and(z.object({ revision: z.string().regex(/^[a-f0-9]{64}$/) }));
export interface MailOptions { keyFile: string; port?: number }
type MailSession = { machine: string; localId: string; runtime: string; label: string };

export class AgentMail {
  private key: string;
  private timer: ReturnType<typeof setInterval>;
  private refreshing?: Promise<void>;
  private pending?: Set<string>;
  private inbox?: z.infer<typeof queue>;
  private tickets = new Map<string, { browser: string; path: string; revision: string; expires: number }>();
  version = 0;
  constructor(private options: MailOptions, private push: PushAlerts) {
    this.key = readPrivate(options.keyFile).trim();
    if (!/^[a-f0-9]{64}$/.test(this.key)) throw new Error('Invalid Agent Mail operator key');
    this.timer = setInterval(() => void this.refresh(), 5000);
    this.timer.unref(); void this.refresh();
  }
  close() { clearInterval(this.timer); this.tickets.clear(); }
  private async request(path: string, data?: unknown) {
    const response = await fetch(`http://127.0.0.1:${this.options.port ?? 8025}/operator/starchoir${path}`, {
      method: data ? 'POST' : 'GET', redirect: 'error', body: data ? JSON.stringify(data) : undefined,
      headers: { 'X-Starchoir-Operator': this.key, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(data ? 45_000 : 5000)
    });
    if (path === '/session' && response.status >= 400 && response.status < 500) {
      return z.object({ error: z.string(), message: z.string() }).parse(await response.json());
    }
    if (!response.ok) { await response.body?.cancel(); throw new Error([404, 409].includes(response.status) ? 'stale' : 'unavailable'); }
    return response.json();
  }
  async session(session: MailSession, operation: SessionMailOperation): Promise<SessionMailResult> {
    try {
      const result = sessionMailResult.parse(await this.request('/session', { session, operation }));
      if (operation.action !== 'list' && operation.action !== 'status') void this.refresh();
      return result;
    } catch {
      return operation.action === 'send' ? { error: 'uncertain', message: 'Delivery unknown. Do not retry.' } : { error: 'unavailable' };
    }
  }
  async configure(session: MailSession, operation: z.infer<typeof sessionMailChange>) {
    const result = sessionMailConfig.parse(await this.request('/session-config', { session, operation }));
    if (operation.action !== 'list') void this.refresh();
    return result;
  }
  refresh() {
    return this.refreshing ??= this.update().finally(() => { this.refreshing = undefined; });
  }
  private async update() {
    try {
      const inbox = queue.parse(await this.request(''));
      const previous = this.pending;
      this.pending = new Set(inbox.pending.map(row => `${row.kind}-${row.id}/${row.created_at}`));
      if (previous) for (const row of inbox.pending) {
        const target = `${row.kind}-${row.id}`, key = `${target}/${row.created_at}`;
        if (!previous.has(key)) this.push.notify({ key: `agent-mail/${key}`, mail: target,
          session: '', name: 'Agent Mail', message: 'A new approval is waiting. Open Agent Mail to review.', current: () => !!this.pending?.has(key) });
      }
      if (JSON.stringify(this.inbox) !== JSON.stringify(inbox)) this.version++;
      this.inbox = inbox;
    } catch { if (this.inbox) this.version++; this.inbox = undefined; }
  }
  async handle(action: 'inbox' | 'queue' | 'preview' | 'decide', browser: string, input: unknown): Promise<[number, unknown]> {
    const now = Date.now();
    for (const [id, ticket] of this.tickets) if (ticket.expires <= now) this.tickets.delete(id);
    try {
      if (action === 'queue') return [200, reviewQueue.parse(await this.request('?review=1'))];
      if (action === 'inbox') {
        if (!this.inbox) await this.refresh();
        return this.inbox ? [200, this.inbox] : [503, {}];
      }
      if (action === 'preview') {
        const row = item.strict().parse(input), path = `/${row.kind}/${row.id}`;
        const result = preview.safeParse(await this.request(path));
        if (!result.success) return [503, {}];
        const { revision, ...detail } = result.data;
        if (row.id !== detail.id || row.kind !== detail.kind) return [409, {}];
        const ticket = randomUUID();
        this.tickets.set(ticket, { browser, path, revision, expires: now + 5 * 60_000 });
        return [200, { ...detail, ticket }];
      }
      const { ticket, choice } = decision.parse(input);
      const grant = this.tickets.get(ticket);
      if (!grant || grant.browser !== browser) return [409, {}];
      // Consume before dispatch. A timeout is not permission to send again.
      this.tickets.delete(ticket);
      try { return [200, await this.request(grant.path, { revision: grant.revision, choice })]; }
      finally { await this.refreshing; await this.refresh(); }
    } catch (error) {
      return [error instanceof z.ZodError ? 400 : error instanceof Error && error.message === 'stale' ? 409 : 503, {}];
    }
  }
}
