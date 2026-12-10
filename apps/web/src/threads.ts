import type { ThreadInfo } from '../../../packages/protocol/src/threads.ts';

/** The part of an inventory session the thread UI reads. */
export interface ThreadSession {
  id: string; machine: string; localId: string; status: string; controllable: boolean; orderAt?: number; lastSeen: number;
  summary: { name?: string; cwd: string; createdAt?: number };
  thread?: ThreadInfo;
}
export type ConversationRef = { machine: string; localId: string };
import { conversationKey } from './conversation-key.ts';
export { conversationKey };
export const sessionTitle = (row: ThreadSession) => row.summary.name?.trim() || row.summary.cwd.split(/[\\/]/).filter(Boolean).slice(-2).join('/') || 'Untitled session';
/** The stored thread title, falling back to the session name. */
export const threadTitle = (row: ThreadSession) => row.thread?.title || sessionTitle(row);

export interface ThreadFamilies<T extends ThreadSession> {
  /** One representative session per conversation, by conversation key. */
  byKey: Map<string, T>;
  parentOf(row: ConversationRef): T | undefined;
  /** The topmost known ancestor; the session itself when it has no known parent. */
  rootOf(row: T): T;
  /** Ancestors from the direct parent up to the root. */
  ancestorsOf(row: T): T[];
  /** Every descendant, flattened, oldest thread first. Archived threads are included. */
  descendantsOf(row: ConversationRef): T[];
}

/**
 * Derive families from the parent pointers on inventory sessions. Several sessions can share a
 * conversation (a resumed runtime); the controllable or newest one represents it. A parent that
 * is not in the inventory makes the child a root, and a pointer loop ends at the first repeat.
 */
export function threadFamilies<T extends ThreadSession>(sessions: T[]): ThreadFamilies<T> {
  const byKey = new Map<string, T>();
  for (const row of sessions) {
    const key = conversationKey(row); const current = byKey.get(key);
    if (!current || Number(row.controllable) > Number(current.controllable) || row.controllable === current.controllable && row.lastSeen > current.lastSeen) byKey.set(key, row);
  }
  const parentOf = (row: ConversationRef) => { const parent = byKey.get(conversationKey(row))?.thread?.parent; return parent ? byKey.get(conversationKey(parent)) : undefined; };
  const ancestorsOf = (row: T) => {
    const path: T[] = []; const seen = new Set([conversationKey(row)]);
    for (let next = parentOf(row); next && !seen.has(conversationKey(next)); next = parentOf(next)) { path.push(next); seen.add(conversationKey(next)); }
    return path;
  };
  const children = new Map<string, T[]>();
  for (const row of byKey.values()) {
    const parent = parentOf(row); if (!parent) continue;
    const list = children.get(conversationKey(parent)) ?? []; list.push(row); children.set(conversationKey(parent), list);
  }
  const created = (row: T) => row.thread?.createdAt ?? row.summary.createdAt ?? 0;
  const descendantsOf = (row: ConversationRef) => {
    const found: T[] = []; const seen = new Set([conversationKey(row)]);
    for (let queue = [...children.get(conversationKey(row)) ?? []]; queue.length;) {
      const next = queue.shift()!; if (seen.has(conversationKey(next))) continue;
      seen.add(conversationKey(next)); found.push(next); queue.push(...children.get(conversationKey(next)) ?? []);
    }
    return found.sort((a, b) => created(a) - created(b) || a.localId.localeCompare(b.localId));
  };
  return { byKey, parentOf, rootOf: row => ancestorsOf(row).at(-1) ?? byKey.get(conversationKey(row)) ?? row, ancestorsOf, descendantsOf };
}
