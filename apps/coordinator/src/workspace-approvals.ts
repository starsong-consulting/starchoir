import type { ApprovalScope, WorkspaceApproval } from '../../../packages/protocol/src/workspaces.ts';

const TTL = 5 * 60_000;
type Pending<T> = WorkspaceApproval & { dispatch: (scope: ApprovalScope) => T };
type Ticket<T> = { owner: string; fingerprint: string; expiresAt: number; pending?: Pending<T>; status: 'approval_pending' | 'rejected_scope' | 'rejected_expired' };

/** Deliberately transient: unapproved text is not written to disk and cannot replay after restart. */
export class WorkspaceApprovals<T> {
  private tickets = new Map<string, Ticket<T>>();
  lookup(id: string) { this.prune(); return this.tickets.get(id); }
  request(id: string, owner: string, fingerprint: string, request: Omit<Pending<T>, 'expiresAt' | 'id'>) {
    this.prune();
    const pending = [...this.tickets.values()].filter(value => value.pending);
    if (this.tickets.size >= 4096 || pending.length >= 1024) return false;
    const expiresAt = Date.now() + TTL;
    this.tickets.set(id, { owner, fingerprint, expiresAt, status: 'approval_pending', pending: { ...request, id, expiresAt } });
    return true;
  }
  get count() { this.prune(); return [...this.tickets.values()].filter(ticket => ticket.pending).length; }
  list(): WorkspaceApproval[] {
    this.prune();
    return [...this.tickets.values()].flatMap(({ pending }) => pending ? [(({ dispatch: _dispatch, ...data }) => data)(pending)] : []);
  }
  decide(id: string, approve: boolean, scope: ApprovalScope = 'once') {
    const ticket = this.lookup(id); if (!ticket?.pending) return undefined;
    const { dispatch } = ticket.pending;
    delete ticket.pending;
    ticket.status = 'rejected_scope';
    return approve ? dispatch(scope) : undefined;
  }
  invalidate(predicate: (pending: WorkspaceApproval) => boolean) {
    for (const ticket of this.tickets.values()) if (ticket.pending && predicate(ticket.pending)) { delete ticket.pending; ticket.status = 'rejected_scope'; }
  }
  prune(now = Date.now()) {
    for (const [id, ticket] of this.tickets) {
      if (now >= ticket.expiresAt + TTL) this.tickets.delete(id);
      else if (now >= ticket.expiresAt && ticket.pending) { delete ticket.pending; ticket.status = 'rejected_expired'; }
    }
  }
}
