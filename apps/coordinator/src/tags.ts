import type { Store } from './store.ts';
import type { Conversation } from './threads.ts';

export type SystemTags = Record<string, string>;
/**
 * System tags belong to a conversation (not a runtime) and are written only by the coordinator or the operator.
 * Sessions read them; a tag marked inheritable is copied to the threads the conversation starts.
 */
export class Tags {
  constructor(private store: Store) {}
  of(row: Conversation): SystemTags {
    return Object.fromEntries((this.store.db.prepare('SELECT key,value FROM conversation_tags WHERE machine=? AND localId=?').all(row.machine, row.localId) as { key: string; value: string }[]).map(tag => [tag.key, tag.value]));
  }
  /** Every conversation's tags, keyed by JSON [machine, localId]. */
  all(): Map<string, SystemTags> {
    const result = new Map<string, SystemTags>();
    for (const tag of this.store.db.prepare('SELECT machine,localId,key,value FROM conversation_tags').all() as { machine: string; localId: string; key: string; value: string }[]) {
      const key = JSON.stringify([tag.machine, tag.localId]);
      result.set(key, { ...result.get(key), [tag.key]: tag.value });
    }
    return result;
  }
  set(row: Conversation, key: string, value: string, inherit = false) {
    this.store.db.prepare('INSERT INTO conversation_tags(machine,localId,key,value,inherit) VALUES (?,?,?,?,?) ON CONFLICT(machine,localId,key) DO UPDATE SET value=excluded.value,inherit=excluded.inherit').run(row.machine, row.localId, key, value, Number(inherit));
  }
  remove(row: Conversation, key: string) { this.store.db.prepare('DELETE FROM conversation_tags WHERE machine=? AND localId=? AND key=?').run(row.machine, row.localId, key); }
  /** The conversation holding this tag value, the most recently seen one first. */
  holder(machine: string, key: string, value: string): Conversation | undefined {
    return this.store.db.prepare(`SELECT t.machine,t.localId FROM conversation_tags t WHERE t.machine=? AND t.key=? AND t.value=?
      ORDER BY (SELECT MAX(s.status='online') FROM sessions s WHERE s.machine=t.machine AND s.localId=t.localId) DESC,(SELECT MAX(s.lastSeen) FROM sessions s WHERE s.machine=t.machine AND s.localId=t.localId) DESC LIMIT 1`).get(machine, key, value) as Conversation | undefined;
  }
}
/** A thread starts with the inheritable tags of its parent. */
export const copyInheritableTags = (store: Store, parent: Conversation, child: Conversation) =>
  store.db.prepare('INSERT OR IGNORE INTO conversation_tags(machine,localId,key,value,inherit) SELECT ?,?,key,value,inherit FROM conversation_tags WHERE machine=? AND localId=? AND inherit=1').run(child.machine, child.localId, parent.machine, parent.localId);
/** The same conversation continuing under another id keeps all of its tags. */
export const carryTags = (store: Store, machine: string, source: string, target: string) =>
  store.db.prepare('INSERT OR IGNORE INTO conversation_tags(machine,localId,key,value,inherit) SELECT machine,?,key,value,inherit FROM conversation_tags WHERE machine=? AND localId=?').run(target, machine, source);
