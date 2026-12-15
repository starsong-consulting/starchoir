import type { OperatorRelay, ThreadRelation } from '../../../packages/protocol/src/messages.ts';
import { MAX_FAMILY_ENTRIES, type FamilyEntry, type PeerOperation, type PeerResult, type THREAD_METHODS } from '../../../packages/protocol/src/peers.ts';
import { nativeIdentity, supportsHarnessHandoff } from '../../../packages/protocol/src/native-harness.ts';
import { scopedPeerId } from '../../../packages/protocol/src/local.ts';
import type { Conversation, Threads } from './threads.ts';

export type ThreadOperation = Extract<PeerOperation, { method: typeof THREAD_METHODS[number] }>;
/** The caller's authenticated session row. */
export interface ThreadCaller extends Conversation { id: string; runtime: string }
/** The representative session row of a conversation (the online one, else the most recent) and its live state. */
export interface ThreadMember extends Conversation {
  session: string; runtime: string; machineName: string; name: string;
  online: boolean; state: 'idle' | 'working' | 'waiting_for_user'; pending: boolean; lastActivity: number;
}
export interface ThreadSend { id: string; text: string; mode: 'follow_up' | 'steer'; requestedAt: number; onBehalfOfOperator?: true; thread: ThreadRelation }
export type ThreadStart = Omit<Extract<ThreadOperation, { method: 'thread_create' }>, 'method' | 'onBehalfOfOperator'>;
export interface ThreadPeerDeps {
  threads: Threads;
  /** Undefined for a conversation without a session row or on a revoked machine. */
  member(row: Conversation): ThreadMember | undefined;
  /** The operator input behind the caller's current turn, if any: OperatorTurns.current for any session, not only the Dispatcher. */
  operatorTurn(source: ThreadCaller): OperatorRelay | undefined;
  /**
   * The existing peer send path for a resolved family member: message id scoping, duplicates, workspace rules and
   * approvals, the steer restriction and the Dispatcher's operator stamp. An ended thread gets a resume offer that
   * delivers the message once it runs. `thread` goes on the delivery only when the recipient announced x-starchoir-threads.
   */
  send(source: ThreadCaller, target: ThreadMember, message: ThreadSend): PeerResult | Promise<PeerResult>;
  /**
   * Start the thread under the caller (branch_session for a fork, the launch request for a brief) and plan its record
   * with creator 'agent' and the caller as creator, attributed to the operator whose input started the current turn, if any.
   * Resolves to { kind: 'thread', id, status: 'starting', ... } or an error.
   */
  create(source: ThreadCaller, request: ThreadStart, relay?: OperatorRelay): PeerResult | Promise<PeerResult>;
  /** The Dispatcher may rename and move any session, not only its own family. */
  isDispatcher(source: ThreadCaller): boolean;
  /** Any known conversation by localId (and machine when the localId exists on two machines). */
  lookup(localId: string, machine?: string): Conversation | 'not_found' | 'invalid';
  /** The system tags of a conversation: read-only for sessions. */
  tags(row: Conversation): Record<string, string>;
  /** Thread metadata of this conversation changed: publish the inventory. */
  changed(row: Conversation): void;
  /** The open question of a member that its parent may answer: a plain ask, not a secret, form or native approval. */
  question(target: ThreadMember): { id: string } | undefined;
  /** Deliver the parent's answer to that question; invalid when the indexes do not fit it. */
  answer(target: ThreadMember, response: { id: string; answers: { questionIndex: number; selected: number[]; custom?: string }[] }): 'invoked' | 'invalid' | 'unavailable';
  /** Pass the question on to the operator, as if it had been asked of them directly. */
  forward(target: ThreadMember): void;
}

const error = (value: Extract<PeerResult, { kind: 'error' }>['error']): PeerResult => ({ kind: 'error', error: value });
const same = (a: Conversation, b: Conversation) => a.machine === b.machine && a.localId === b.localId;
const conversation = (row: Conversation): Conversation => ({ machine: row.machine, localId: row.localId });

function family(threads: Threads, self: Conversation) {
  const parent = threads.parent(self);
  return { parent, children: threads.children(self), siblings: parent ? threads.children(parent).filter(row => !same(row, self)) : [] };
}
/** A conversation anywhere below the caller in its thread tree, by localId. */
function below(threads: Threads, self: Conversation, localId: string, machine?: string): Conversation | 'not_found' | 'invalid' {
  const found = threads.descendants(self).filter(row => row.localId === localId && (!machine || row.machine === machine));
  return found.length > 1 ? 'invalid' : found[0] ?? 'not_found';
}
type Relation = ThreadRelation['relation'];
/** A family member by `parent` or localId, with the caller's relation to it. Anything outside the family is not found. */
function resolve(threads: Threads, self: Conversation, to: string, machine?: string): { target: Conversation; relation: Relation } | 'not_found' | 'invalid' {
  const { parent, children, siblings } = family(threads, self);
  if (to === 'parent' && !machine) return parent ? { target: parent, relation: 'child' } : 'not_found';
  if (to === self.localId && (!machine || machine === self.machine)) return 'invalid';
  const found = [...(parent ? [{ target: parent, relation: 'child' as const }] : []), ...children.map(target => ({ target, relation: 'parent' as const })), ...siblings.map(target => ({ target, relation: 'sibling' as const }))]
    .filter(item => item.target.localId === to && (!machine || item.target.machine === machine));
  return found.length > 1 ? 'invalid' : found[0] ?? 'not_found';
}

/**
 * The thread tools of an agent session. The caller is already authenticated, peer-enabled and rate limited.
 * Addresses resolve only inside the caller's family; every authority rule of the thread tools lives here.
 */
export async function threadPeer(deps: ThreadPeerDeps, source: ThreadCaller, operation: ThreadOperation, now = Date.now()): Promise<PeerResult> {
  const { threads } = deps; const self = conversation(source);
  const title = () => threads.get(self)?.title ?? deps.member(self)?.name.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 120);
  if (operation.method === 'thread_family') {
    const entry = (row: Conversation): FamilyEntry | undefined => {
      const member = deps.member(row); if (!member) return undefined;
      const record = threads.get(row); const info = record && threads.info(record); const tags = deps.tags(row);
      return {
        ...(Object.keys(tags).length ? { tags } : {}),
        session: member.session, machine: member.machine, machineName: member.machineName.slice(0, 80), name: member.name.slice(0, 120), localId: member.localId, runtime: member.runtime,
        state: member.online ? member.state : 'ended', pending: member.online && member.pending, ...(info?.title ? { title: info.title } : {}), harness: nativeIdentity(member.localId)?.harness ?? 'pi',
        ...(operation.lifecycle ? { ephemeral: !!info?.ephemeral, done: !!info?.done } : {}),
        ...(operation.startup && info?.startupModelError ? { startupModelError: info.startupModelError } : {}),
        lastActivity: member.lastActivity, ...(info?.report ? { report: { at: info.report.at, excerpt: info.report.excerpt, seen: info.report.seen } } : {}), archived: !!info?.archived,
      };
    };
    const own = entry(self); if (!own) return error('unavailable');
    const { parent, children, siblings } = family(threads, self);
    const list = (rows: Conversation[]) => rows.flatMap(row => entry(row) ?? []).slice(-MAX_FAMILY_ENTRIES);
    const up = parent && entry(parent);
    return { kind: 'family', self: own, ...(up ? { parent: up } : {}), root: entry(threads.root(self)) ?? own, children: list(children), siblings: list(siblings) };
  }
  if (operation.method === 'thread_answer') {
    // Only the parent answers or forwards a thread's question; the operator can always answer it in the dashboard.
    const found = resolve(threads, self, operation.to, operation.machine);
    if (typeof found === 'string') return error(found);
    if (found.relation !== 'parent') return error('not_found');
    const target = deps.member(found.target);
    if (!target?.online || deps.question(target)?.id !== operation.question) return error('not_found');
    if (!operation.answers === !operation.forward) return error('invalid');
    if (operation.forward) { deps.forward(target); return { kind: 'message', id: operation.question, status: 'accepted' }; }
    const outcome = deps.answer(target, { id: operation.question, answers: operation.answers! });
    return outcome === 'invoked' ? { kind: 'message', id: operation.question, status: 'invoked' } : error(outcome);
  }
  if (operation.method === 'thread_message' || operation.method === 'thread_report') {
    const found = operation.method === 'thread_report' ? resolve(threads, self, 'parent') : resolve(threads, self, operation.to, operation.machine);
    if (typeof found === 'string') return error(found);
    const target = deps.member(found.target); if (!target) return error('not_found');
    const report = operation.method === 'thread_report'; const name = title();
    const done = report && operation.done === true;
    const text = done ? `I think I am done.\n\n${operation.text}` : operation.text;
    const result = await deps.send(source, target, {
      id: operation.id, text, mode: report ? 'follow_up' : operation.mode, requestedAt: operation.requestedAt,
      ...(!report && operation.onBehalfOfOperator ? { onBehalfOfOperator: true as const } : {}),
      thread: { relation: found.relation, ...(report ? { report: true as const } : {}), ...(name ? { title: name } : {}) },
    });
    // The stored id is the delivered message id, the one the recipient's transcript row carries.
    const delivered = scopedPeerId(`peer/${source.machine}/${source.localId}`, operation.id);
    if (report && result.kind === 'message' && (result.status === 'accepted' || result.status === 'invoked') && threads.get(self)?.reportId !== delivered) {
      threads.report(self, delivered, now, text, done); deps.changed(self);
    }
    return result;
  }
  const dispatcher = deps.isDispatcher(source);
  if (operation.method === 'thread_move') {
    // A session moves threads within its own subtree; the Dispatcher moves any session anywhere.
    const target = dispatcher ? deps.lookup(operation.thread, operation.machine) : below(threads, self, operation.thread, operation.machine);
    if (typeof target === 'string') return error(target);
    let parent: Conversation | null = null;
    if (operation.parent !== null) {
      const own = operation.parent === self.localId && (!operation.parentMachine || operation.parentMachine === self.machine);
      const found = own ? self : dispatcher ? deps.lookup(operation.parent, operation.parentMachine) : below(threads, self, operation.parent, operation.parentMachine);
      if (typeof found === 'string') return error(found);
      parent = found;
    }
    try { threads.setParent(target, parent); } catch { return error('invalid'); }
    deps.changed(target); if (parent) deps.changed(parent);
    return { kind: 'thread', localId: target.localId, machine: target.machine, parent: parent && { machine: parent.machine, localId: parent.localId } };
  }
  if (operation.method === 'thread_rename') {
    let target = self;
    if (operation.thread && !(operation.thread === self.localId && (!operation.machine || operation.machine === self.machine))) {
      const found = dispatcher ? deps.lookup(operation.thread, operation.machine) : resolve(threads, self, operation.thread, operation.machine);
      if (typeof found === 'string') return error(found);
      target = 'target' in found ? found.target : found;
    }
    threads.rename(target, operation.title); deps.changed(target);
    return { kind: 'thread', localId: target.localId, machine: target.machine, title: operation.title };
  }
  const harness = nativeIdentity(source.localId)?.harness ?? 'pi';
  // A fork to another harness goes through the harness handoff.
  if (operation.mode === 'brief' ? !operation.brief || operation.at : operation.harness && operation.harness !== harness && !supportsHarnessHandoff(harness, operation.harness)) return error('invalid');
  const { method: _method, onBehalfOfOperator: _ignored, ...request } = operation;
  return deps.create(source, request, deps.operatorTurn(source));
}
