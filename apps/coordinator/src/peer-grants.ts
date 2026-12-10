import type { Store } from './store.ts';
import type { ApprovalScope, PeerAccessKind } from '../../../packages/protocol/src/workspaces.ts';

type Conversation = { machine: string; localId: string };
const key = (source: Conversation, target: string, kind: PeerAccessKind) => JSON.stringify([source.machine, source.localId, target, kind]);

/**
 * Cross-workspace access a person granted from an approval. 'once' lets one retry of a read through and stays in memory.
 * 'session' is stored and covers the asking conversation until it ends: when it has had no live runtime for `graceMs`,
 * so a reload or a coordinator restart keeps it. 'always' is a workspace rule and lives elsewhere.
 */
export class PeerGrants {
  private once = new Set<string>();
  private sweeps = new Map<string, ReturnType<typeof setTimeout>>();
  constructor(private store: Store, private live: (conversation: Conversation) => boolean, private graceMs: number) {
    for (const row of store.db.prepare('SELECT DISTINCT machine,localId FROM peer_grants').all() as Conversation[]) this.disconnected(row);
  }
  has(source: Conversation, target: string, kind: PeerAccessKind) {
    if (this.once.delete(key(source, target, kind))) return true;
    return !!this.store.db.prepare('SELECT 1 FROM peer_grants WHERE machine=? AND localId=? AND target=? AND kind=?').get(source.machine, source.localId, target, kind);
  }
  grant(source: Conversation, target: string, kind: PeerAccessKind, scope: Exclude<ApprovalScope, 'always'>) {
    if (scope === 'session') this.store.db.prepare('INSERT OR IGNORE INTO peer_grants VALUES (?,?,?,?)').run(source.machine, source.localId, target, kind);
    else if (kind !== 'message') this.once.add(key(source, target, kind));
  }
  /** A runtime of the conversation went away: its session grants end unless it is live again within the grace period. */
  disconnected(conversation: Conversation) {
    if (!this.store.db.prepare('SELECT 1 FROM peer_grants WHERE machine=? AND localId=?').get(conversation.machine, conversation.localId)) return;
    const id = JSON.stringify([conversation.machine, conversation.localId]);
    clearTimeout(this.sweeps.get(id));
    const timer = setTimeout(() => {
      this.sweeps.delete(id);
      if (!this.live(conversation)) this.store.db.prepare('DELETE FROM peer_grants WHERE machine=? AND localId=?').run(conversation.machine, conversation.localId);
    }, this.graceMs);
    timer.unref();
    this.sweeps.set(id, timer);
  }
  close() { for (const timer of this.sweeps.values()) clearTimeout(timer); this.sweeps.clear(); }
}
