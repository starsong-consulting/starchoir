import { conversationKey, threadTitle, type ConversationRef, type ThreadFamilies, type ThreadSession } from './threads.ts';

/** An archived thread stays hidden until its session is online again. */
export const threadHidden = (row: ThreadSession) => !!row.thread?.archived && row.status !== 'online';

export interface FamilyChild<T> { session: T; /** Title of the direct parent when it is not shown directly above the thread. */ prefix?: string; context?: boolean }
export interface ThreadBranch<T> extends FamilyChild<T> { children: ThreadBranch<T>[]; dots: T[]; expandable: boolean }
export interface FamilyRow<T> {
  root: T;
  /** The root does not pass the filters itself and is shown as context for its matching threads. */
  muted: boolean;
  /** Listed threads, flattened one level under the root, oldest first. */
  children: FamilyChild<T>[];
  /** Every thread of the family that is not hidden, listed or not: the thread dots read this. */
  threads: T[];
}

/**
 * Turn the ordered, already filtered sidebar list into top-level rows. Threads leave the top level and
 * hang under their root, and a family takes the position of its first listed member.
 */
export function familyRows<T extends ThreadSession>(listed: T[], families: ThreadFamilies<T>): FamilyRow<T>[] {
  const shown = new Map<string, T>();
  for (const row of listed) if (!shown.has(conversationKey(row))) shown.set(conversationKey(row), row);
  const rows: FamilyRow<T>[] = []; const done = new Set<string>();
  for (const row of shown.values()) {
    const root = families.rootOf(row); const key = conversationKey(root);
    if (done.has(key)) continue;
    done.add(key);
    const threads = families.descendantsOf(root).filter(thread => !threadHidden(thread));
    const children = threads.filter(thread => shown.has(conversationKey(thread))).map(thread => {
      const parent = families.parentOf(thread);
      return { session: shown.get(conversationKey(thread))!, ...(parent && conversationKey(parent) !== key ? { prefix: threadTitle(parent) } : {}) };
    });
    if (!shown.has(key) && !children.length) continue;
    rows.push({ root: shown.get(key) ?? root, muted: !shown.has(key), children, threads });
  }
  return rows;
}

/** Whether `child` may be moved under `target`: not itself, not one of its own descendants, not an archived thread, not the parent it already has. */
export function canMoveUnder<T extends ThreadSession>(families: ThreadFamilies<T>, child: T, target: T) {
  const key = conversationKey(target);
  if (key === conversationKey(child) || threadHidden(target)) return false;
  const parent = families.parentOf(child);
  return !(parent && conversationKey(parent) === key) && !families.descendantsOf(child).some(row => conversationKey(row) === key);
}

/** Whether one of the given conversations is the root or a thread of the family. */
export function familyHolds<T extends ThreadSession>(row: FamilyRow<T>, items: Array<ConversationRef | undefined>) {
  const members = new Set([row.root, ...row.threads].map(conversationKey));
  return items.some(item => !!item && members.has(conversationKey(item)));
}

const activityAt = (row: ThreadSession) => Number.isFinite(row.orderAt) ? row.orderAt! : Number.isFinite(row.summary.createdAt) ? row.summary.createdAt! : row.lastSeen;
/** The latest activity of the root and all its threads. */
export const familyLatest = <T extends ThreadSession>(row: FamilyRow<T>) => Math.max(...[row.root, ...row.threads].map(activityAt));

/** A thread that waits for input, has an open question or an unseen report. */
export const threadNeedsAttention = (row: ThreadSession, kind: string) => kind === 'waiting' || !!row.thread?.report && !row.thread.report.seen;
/**
 * What a root shows of its threads. All listed threads appear under it while the family holds the open conversation
 * or filters narrowed it, otherwise only the ones that need attention; the other threads become dots on the root line.
 */
/** The operator's choice for one thread group; without one, the group follows the open conversation and attention. */
export type FamilyMode = 'expanded' | 'collapsed';
const MODES_KEY = 'starchoir-family-modes';
export function readFamilyModes() { try { const stored = JSON.parse(localStorage.getItem(MODES_KEY) ?? '{}') as Record<string, unknown>; return new Map(Object.entries(stored).filter((entry): entry is [string, FamilyMode] => entry[1] === 'expanded' || entry[1] === 'collapsed')); } catch { return new Map<string, FamilyMode>(); } }
export function writeFamilyModes(modes: Map<string, FamilyMode>) { try { localStorage.setItem(MODES_KEY, JSON.stringify(Object.fromEntries([...modes].slice(-500)))); } catch { /* the choice then lasts until the page reloads */ } }
export function familyDisplay<T extends ThreadSession>(row: FamilyRow<T>, open: boolean, attention: (thread: T) => boolean, mode?: FamilyMode) {
  const shown = mode === 'collapsed' ? [] : open || mode === 'expanded' ? row.children : row.children.filter(child => attention(child.session));
  const listed = new Set(shown.map(child => conversationKey(child.session)));
  return { shown, dots: row.threads.filter(thread => !thread.thread?.archived && !listed.has(conversationKey(thread))) };
}

/** Keep attention paths visible unless the operator closed a branch. Hidden rows contribute dots once. */
export function familyTree<T extends ThreadSession>(row: FamilyRow<T>, open: boolean, attention: (thread: T) => boolean, families: ThreadFamilies<T>, modes: ReadonlyMap<string, FamilyMode>) {
  const root: ThreadBranch<T> = { session: row.root, context: row.muted, children: [], dots: [], expandable: false };
  const nodes = new Map<string, ThreadBranch<T>>();
  for (const child of row.children) nodes.set(conversationKey(child.session), { ...child, children: [], dots: [], expandable: false });
  for (const node of nodes.values()) {
    const ancestors = families.ancestorsOf(node.session);
    const parent = ancestors.find(ancestor => nodes.has(conversationKey(ancestor)));
    if (parent && parent === ancestors[0]) node.prefix = undefined;
    (parent ? nodes.get(conversationKey(parent))! : root).children.push(node);
  }
  const mode = modes.get(conversationKey(row.root));
  const { shown } = familyDisplay(row, open, attention, mode);
  const active = new Set(shown.map(child => conversationKey(child.session)));
  const visible = new Set(active);
  for (const child of shown) for (const ancestor of families.ancestorsOf(child.session)) visible.add(conversationKey(ancestor));
  function visit(node: ThreadBranch<T>, expanded: boolean, hiddenBy?: ThreadBranch<T>) {
    const choice = modes.get(conversationKey(node.session));
    node.expandable = node.children.length > 0;
    const all = expanded || choice === 'expanded';
    node.children = node.children.filter(child => {
      const key = conversationKey(child.session);
      const owner = hiddenBy ?? (choice === 'collapsed' ? node : !all && !visible.has(key) ? root : undefined);
      if (owner && !child.session.thread?.archived) owner.dots.push(child.session);
      child.context = !all && !active.has(key);
      visit(child, all, owner);
      return !owner;
    });
  }
  visit(root, open);
  root.dots.push(...row.threads.filter(thread => !thread.thread?.archived && !nodes.has(conversationKey(thread))));
  return root;
}

const pinRef = (row: ConversationRef): ConversationRef => ({ machine: row.machine, localId: row.localId });
/** The family root a pin stands for; a pin outside the inventory stands for itself. */
function pinRoot<T extends ThreadSession>(families: ThreadFamilies<T>, pin: ConversationRef) {
  const row = families.byKey.get(conversationKey(pin));
  return pinRef(row ? families.rootOf(row) : pin);
}
/** The pinned families in pin order: a pinned thread stands for its root, and a family keeps the place of its first pinned member. */
export function rootPins<T extends ThreadSession>(pins: ConversationRef[], families: ThreadFamilies<T>) {
  const roots = new Map<string, ConversationRef>();
  for (const pin of pins) { const root = pinRoot(families, pin); if (!roots.has(conversationKey(root))) roots.set(conversationKey(root), root); }
  return [...roots.values()];
}
/** The pins after placing one pinned family before or after another, written as roots. */
export function movePin<T extends ThreadSession>(pins: ConversationRef[], families: ThreadFamilies<T>, dragged: ConversationRef, target: ConversationRef, before: boolean) {
  const moved = pinRoot(families, dragged), key = conversationKey(moved), targetKey = conversationKey(pinRoot(families, target));
  if (key === targetKey) return undefined;
  const rest = rootPins(pins, families).filter(pin => conversationKey(pin) !== key);
  const at = rest.findIndex(pin => conversationKey(pin) === targetKey); if (at < 0) return undefined;
  rest.splice(before ? at : at + 1, 0, moved);
  return rest;
}
/** Whether the family of a conversation is in the Pinned section. */
export const familyPinned = <T extends ThreadSession>(pins: ConversationRef[], families: ThreadFamilies<T>, row: ConversationRef) => {
  const key = conversationKey(pinRoot(families, row)); return pins.some(pin => conversationKey(pinRoot(families, pin)) === key);
};
/** The pins without any member of the conversation's family. */
export const unpinFamily = <T extends ThreadSession>(pins: ConversationRef[], families: ThreadFamilies<T>, row: ConversationRef) => {
  const key = conversationKey(pinRoot(families, row)); return pins.filter(pin => conversationKey(pinRoot(families, pin)) !== key);
};

/** A session being dragged from the sidebar or thread strip. */
export const SESSION_DRAG = 'application/x-starchoir-session';
export const hasSessionDrag = (transfer: DataTransfer | null) => !!transfer && [...transfer.types].includes(SESSION_DRAG);
export function setSessionDrag(transfer: DataTransfer, id: string) {
  transfer.setData(SESSION_DRAG, id); transfer.effectAllowed = 'move';
}
