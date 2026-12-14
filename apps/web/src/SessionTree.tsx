import { SessionHarness, useHarnessName } from './SessionHarness.ts';
import React from 'react';
import { createPortal } from 'react-dom';
import { ActionIcon } from './ActionIcon.tsx';
import { CommandButton, CommandDialog, CommandInput, IconButton, Select, toast } from './CommandControls.tsx';
import type { TreePage } from '../../../packages/protocol/src/tree.ts';
import type { ContentRow } from '../../../packages/protocol/src/index.ts';
import { ThreadActionsContext } from './thread-actions.tsx';
import { WorkspaceViewVisible } from './WorkspaceTiles.tsx';
type Node = TreePage['nodes'][number];
type Props = { session: string; available: boolean; ready: boolean; enabled: boolean; branch?: (target?: string) => Promise<void>; branchReady?: boolean; load: (offset: number) => Promise<TreePage>; navigate: (kind: 'navigate' | 'fork', target: string, leaf: string | null) => Promise<void> };

function HistoryIcon({ kind }: { kind: 'tree' | 'jump' | 'fork' }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{kind === 'jump' ? <path d="m8 4-5 5 5 5M3 9h10a7 7 0 0 1 0 14" /> : <><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="5" r="2" /><path d={kind === 'tree' ? 'M6 7v10M6 13c8 0 12-2 12-6' : 'M6 17v-6c0-4 12 2 12-4M6 7v4'} /></>}</svg>;
}
export function treeIndex(nodes: Node[], leaf: string | null) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const children = new Map<string | null, Node[]>();
  for (const node of nodes) children.set(node.parent, [...(children.get(node.parent) ?? []), node]);
  const path = new Set<string>();
  for (let id = leaf; id && !path.has(id); id = byId.get(id)?.parent ?? null) path.add(id);
  const depth = new Map<string, number>();
  for (const node of nodes) depth.set(node.id, (depth.get(node.parent ?? '') ?? 0) + ((children.get(node.parent)?.length ?? 0) > 1 ? 1 : 0));
  return { byId, children, path, depth };
}
export async function legacyMessageIds(nodes: Node[]) {
  const encoder = new TextEncoder();
  return new Map<string, string>(await Promise.all(nodes.filter(node => node.type === 'user' || node.type === 'assistant').map(async node => {
    const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(node.id));
    const hash = [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    return [`${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`, node.id] as const;
  })));
}
export function messageNode(row: Extract<ContentRow, { kind: 'message' }>, nodes: Node[], path: Set<string>, legacyIds?: Map<string, string>) {
  if (row.id.startsWith('previous:')) return undefined;
  const id = row.entryId ?? legacyIds?.get(row.id);
  if (id) return nodes.find(node => node.id === id && path.has(node.id));
  if (row.messageAt === undefined) return undefined;
  const excerpt = row.text.replace(/\s+/g, ' ').slice(0, 200);
  const matches = nodes.filter(node => path.has(node.id) && node.messageAt === row.messageAt && node.type === row.role && node.excerpt === excerpt);
  return matches.length === 1 ? matches[0] : undefined;
}
export async function readTree(load: Props['load'], previous?: TreePage, cancelled = () => false) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const first = await load(0);
    if (cancelled()) return;
    if (first.offset !== 0 || !first.nodes.length && first.total) throw new Error('History could not be loaded. Refresh to try again.');
    if (previous && first.revision === previous.revision && first.total === previous.total) return;
    const nodes = [...first.nodes];
    while (nodes.length < first.total) {
      const next = await load(nodes.length);
      if (cancelled()) return;
      // Restart rather than combining pages from different revisions.
      if (next.revision !== first.revision) break;
      if (next.offset !== nodes.length || !next.nodes.length) throw new Error('History could not be loaded. Refresh to try again.');
      nodes.push(...next.nodes);
    }
    if (nodes.length === first.total) return { ...first, nodes };
  }
  throw new Error('History is still updating. Refresh to try again.');
}
function useTree(props: Props) {
  const [page, setPage] = React.useState<TreePage>(); const [legacyIds, setLegacyIds] = React.useState(new Map<string, string>());
  const [busy, setBusy] = React.useState(false); const [notice, setNotice] = React.useState('');
  const generation = React.useRef(0); const running = React.useRef(false); const retryTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => { setPage(undefined); setLegacyIds(new Map()); setNotice(''); setBusy(false); return () => { generation.current++; running.current = false; clearTimeout(retryTimer.current); }; }, [props.session]);
  async function refresh(background = false, attempt = 0) {
    if (!props.available || !props.enabled || running.current) return;
    const current = generation.current; clearTimeout(retryTimer.current); running.current = true; setBusy(true); if (!background) setNotice('');
    try {
      const next = await readTree(props.load, page, () => current !== generation.current);
      if (!next) return;
      const ids = await legacyMessageIds(next.nodes);
      if (current === generation.current) { setLegacyIds(ids); setPage(next); }
    } catch (error) {
      if (current === generation.current) {
        const transient = [409, 503].includes((error as { status?: number }).status ?? 0);
        if (background && transient && attempt < 3) retryTimer.current = setTimeout(() => void refresh(true, attempt + 1), 1500 * (attempt + 1));
        else if (!background) setNotice(transient ? 'History is temporarily unavailable. Try refreshing the tree.' : error instanceof Error && error.message.startsWith('History ') ? error.message : 'Could not load history. Try refreshing the tree.');
      }
    }
    finally { if (current === generation.current) { running.current = false; setBusy(false); } }
  }
  async function act(kind: 'navigate' | 'fork', node: Node) {
    if (!props.ready || running.current || !page) return false;
    const current = generation.current; running.current = true; setBusy(true); setNotice('');
    try { await props.navigate(kind, node.id, page.leaf); return true; }
    catch { if (current === generation.current) setNotice('Navigation unconfirmed. Check Pi before retrying.'); return false; }
    finally { if (current === generation.current) { running.current = false; setBusy(false); } }
  }
  async function separateBranch(node: Node) {
    if (!props.branch || !props.available || props.branchReady === false || running.current) return false;
    const current = generation.current; running.current = true; setBusy(true); setNotice('');
    try { await props.branch(node.id); return true; }
    catch { if (current === generation.current) setNotice('Branch request unconfirmed. Check the session list before retrying.'); return false; }
    finally { if (current === generation.current) { running.current = false; setBusy(false); } }
  }
  const index = React.useMemo(() => treeIndex(page?.nodes ?? [], page?.leaf ?? null), [page]);
  return { ...props, page, legacyIds, busy, notice, clearNotice: () => setNotice(''), refresh, act, separateBranch, ...index };
}
type Tree = ReturnType<typeof useTree>;
const HistoryContext = React.createContext<{ tree: Tree; open: (query?: string) => void } | undefined>(undefined);
export function ConversationHistory({ children, version, ...props }: Props & { children: React.ReactNode; version?: string }) {
  const tree = useTree(props); const [open, setOpen] = React.useState(false); const [query, setQuery] = React.useState('');
  const visible = React.useContext(WorkspaceViewVisible);
  React.useEffect(() => {
    if (!visible || !props.available || !props.enabled || !(props.ready || props.branch && props.available)) return;
    const timer = setTimeout(() => void tree.refresh(true), 400);
    return () => clearTimeout(timer);
  }, [visible, props.ready, props.available, props.enabled, version]);
  const show = (value = '') => { setQuery(value); setOpen(true); if (!tree.page) void tree.refresh(); };
  const target = document.getElementById(`conversation-history-control/${props.session}`); const inMenu = target?.classList.contains('sheet-history-control');
  const trigger = <button className={inMenu ? 'sheet-action' : 'history-trigger'} type="button" aria-label="Conversation tree" title="Conversation tree" aria-expanded={open} onClick={() => show()}><HistoryIcon kind="tree" />{inMenu && <span>History</span>}</button>;
  const native = React.useContext(SessionHarness);
  React.useEffect(() => { if (!open && tree.notice) { toast(tree.notice, { tone: 'danger' }); tree.clearNotice(); } }, [open, tree.notice]);
  if (native && !tree.enabled) return <>{children}</>;
  return <HistoryContext.Provider value={{ tree, open: show }}>
    {target ? createPortal(trigger, target) : trigger}
    {open && <TreeDialog close={() => setOpen(false)}><TreeView tree={tree} query={query} setQuery={setQuery} close={() => setOpen(false)} inDialog /></TreeDialog>}
    {children}
  </HistoryContext.Provider>;
}
function TreeDialog({ children, close }: { children: React.ReactNode; close: () => void }) {
  return <CommandDialog title="Conversation tree" size="lg" className="history-dialog" onClose={close}>{children}</CommandDialog>;
}
function branchAt(node: Node, tree: Tree) {
  let branch = node; const visited = new Set<string>();
  while (!visited.has(branch.id) && (tree.children.get(branch.parent)?.length ?? 0) <= 1 && branch.parent && tree.byId.has(branch.parent)) { visited.add(branch.id); branch = tree.byId.get(branch.parent)!; }
  return branch;
}
function branchTip(root: Node, tree: Tree) {
  let tip = root; const visited = new Set<string>();
  while (!visited.has(tip.id)) { visited.add(tip.id); const next = tree.children.get(tip.id); if (!next?.length) break; tip = next.at(-1)!; }
  return tip;
}
/** Rewind and branch actions for one message, shared by the inline buttons and the compact message menu. */
export function useMessageHistory(row: Extract<ContentRow, { kind: 'message' }>) {
  const context = React.useContext(HistoryContext), threads = React.useContext(ThreadActionsContext), harness = useHarnessName(), native = React.useContext(SessionHarness);
  const tree = context?.tree;
  const complete = row.state === 'complete';
  const node = complete && tree ? messageNode(row, tree.page?.nodes ?? [], tree.path, tree.legacyIds) : undefined;
  const thread = threads?.createFrom ? { disabled: !complete, title: 'Start a thread from this message; this session keeps running', run: (anchor: HTMLElement | null) => threads.createFrom!({ ...(node && tree?.branch ? { target: node.id } : {}), marker: row.entryId ?? row.id, text: row.text }, anchor, row) } : undefined;
  if (!tree) return thread ? { thread } : undefined;
  const disabled = !complete || !node || !tree.ready || tree.busy;
  // Claude Code and Codex cut at the start of a turn: a reply in the latest turn rewinds to that turn's prompt.
  const nodes = tree.page?.nodes ?? [], index = node ? nodes.findIndex(item => item.id === node.id) : -1;
  const turnStartOnly = native === 'claude' || native === 'codex';
  const latestTurn = turnStartOnly && !!node && node.type !== 'user' && !nodes.slice(index + 1).some(item => item.type === 'user');
  const target = latestTurn ? nodes.slice(0, Math.max(0, index)).findLast(item => item.type === 'user') : node;
  return {
    rewind: { label: latestTurn ? "Rewind to this turn's prompt" : 'Rewind to here', disabled: !target || disabled || target.id === tree.page?.leaf, title: !node ? 'Rewind is unavailable until conversation history loads' : !target ? 'This reply has no prompt before it to rewind to' : disabled ? `Wait for idle ${harness} to rewind` : latestTurn ? `Rewind to the prompt of this turn; ${harness} rewinds to the start of a turn. Later branches and workspace files stay unchanged` : 'Rewind session to here; later branches and workspace files stay unchanged', run: () => { if (target) void tree.act('navigate', target); } },
    branch: { disabled: !node || !tree.branch || !tree.available || tree.branchReady === false || tree.busy, title: !node ? 'Branching is unavailable until conversation history loads' : tree.branch ? 'Branch off a new separate session from here; the original keeps running' : 'Separate session branching is unavailable', run: () => { if (node) void tree.separateBranch(node); } },
    thread,
  };
}
export function BranchSwitcher({ row }: { row: Extract<ContentRow, { kind: 'message' }> }) {
  const context = React.useContext(HistoryContext);
  if (!context) return null;
  const { tree } = context;
  const complete = row.state === 'complete';
  const node = complete ? messageNode(row, tree.page?.nodes ?? [], tree.path, tree.legacyIds) : undefined;
  const branch = node ? branchAt(node, tree) : undefined;
  const siblings = branch ? tree.children.get(branch.parent) ?? [] : [];
  const position = branch ? siblings.findIndex(value => value.id === branch.id) : -1;
  const disabled = !complete || !node || !tree.ready || tree.busy;
  return <>{siblings.length > 1 && branch && <span className="branch-switcher" aria-label="Conversation branches"><button className="message-icon" type="button" aria-label="Previous branch" title="Previous branch" disabled={disabled || tree.page?.truncated || position === 0} onClick={() => void tree.act('navigate', branchTip(siblings[position - 1], tree))}>‹</button><span>{position + 1}/{siblings.length}</span><button className="message-icon" type="button" aria-label="Next branch" title="Next branch" disabled={disabled || tree.page?.truncated || position === siblings.length - 1} onClick={() => void tree.act('navigate', branchTip(siblings[position + 1], tree))}>›</button></span>}</>;
}
export function MessageHistory({ row }: { row: Extract<ContentRow, { kind: 'message' }> }) {
  const actions = useMessageHistory(row);
  if (!actions) return null;
  const { rewind, branch, thread } = actions;
  return <span className="message-history">
    <BranchSwitcher row={row} />
    {rewind && <button className="message-icon" type="button" aria-label={rewind.label} title={rewind.title} disabled={rewind.disabled} onClick={rewind.run}><ActionIcon name="rewind" /></button>}
    {thread ? <button className="message-icon" type="button" aria-label="Thread from here" title={thread.title} disabled={thread.disabled} onClick={event => thread.run(event.currentTarget)}><ActionIcon name="branch" /></button>
      : branch && <button className="message-icon" type="button" aria-label="Branch off a new separate session from here" title={branch.title} disabled={branch.disabled} onClick={branch.run}><ActionIcon name="branch" /></button>}
  </span>;
}
const nodeName = (node: Node, harness = 'Pi') => node.type === 'user' ? 'Input' : node.type === 'assistant' ? harness : node.type.replaceAll('_', ' ');
function TreeView({ tree, query, setQuery, close, inDialog = false }: { tree: Tree; query: string; setQuery: (query: string) => void; close?: () => void; inDialog?: boolean }) {
  const harness = useHarnessName(); const [mode, setMode] = React.useState('messages'); const [branchOnly, setBranchOnly] = React.useState(false); const [selection, setSelection] = React.useState('');
  const list = React.useRef<HTMLOListElement>(null); const nodes = tree.page?.nodes ?? [];
  const isBranchPoint = (node: Node) => !node.parent || (tree.children.get(node.id)?.length ?? 0) !== 1 || (tree.children.get(node.parent)?.length ?? 0) > 1;
  const visible = nodes.filter(node => (mode === 'all' || mode === 'branches' && isBranchPoint(node) || mode === 'messages' && (node.type === 'user' || node.type === 'assistant' && !!node.excerpt) || !!node.label || node.id === tree.page?.leaf) && (!branchOnly || tree.path.has(node.id)) && `${node.label} ${node.excerpt} ${node.type}`.toLowerCase().includes(query.toLowerCase()));
  const selected = visible.find(node => node.id === selection) ?? (query ? visible[0] : visible.find(node => node.id === tree.page?.leaf) ?? visible.at(-1));
  React.useEffect(() => { list.current?.querySelector('[aria-pressed=true]')?.scrollIntoView?.({ block: 'nearest' }); }, [selected?.id]);
  function keys(event: React.KeyboardEvent) {
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('.tree-entry') ?? [])]; const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? Math.min(index + 1, buttons.length - 1) : event.key === 'ArrowUp' ? Math.max(0, index - 1) : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : -1;
    if (next < 0 || !buttons[next]) return; event.preventDefault(); buttons[next].click(); buttons[next].focus({ preventScroll: true });
  }
  async function act(kind: 'navigate' | 'fork') { if (selected && await tree.act(kind, selected)) close?.(); }
  const count = <span className="tree-count">{tree.busy ? 'Loading…' : `${visible.length} entries`}</span>;
  const refresh = <IconButton icon="reload" size="sm" label="Refresh tree" disabled={!tree.available || tree.busy} onClick={() => void tree.refresh()} />;
  return <section className="tree-panel" aria-label="History browser">{!inDialog && <header><strong>Conversation tree</strong>{count}{refresh}{close && <IconButton icon="close" size="sm" label="Close tree" onClick={close} />}</header>}
    {!tree.enabled ? <p>Reload Pi with content sharing enabled to browse history.</p> : <><div className="tree-filters"><CommandInput aria-label="Search conversation tree" placeholder="Find a message…" value={query} onChange={event => setQuery(event.target.value)} /><Select aria-label="History view" value={mode} onChange={event => setMode(event.target.value)}><option value="messages">Messages</option><option value="branches">Branch points</option><option value="all">All entries</option></Select><CommandButton aria-label="Current branch only" aria-pressed={branchOnly} title="Show only the current branch" onClick={() => setBranchOnly(value => !value)}>Current</CommandButton>{inDialog && <>{count}{refresh}</>}</div>
    <div className="tree-workspace"><ol ref={list} className="tree-nodes" aria-label="History entries" onKeyDown={keys}>{visible.map(node => {
      const siblings = tree.children.get(node.parent) ?? []; const split = siblings.length > 1;
      return <li key={node.id}><button className="tree-entry" type="button" aria-pressed={node.id === selected?.id} tabIndex={node.id === selected?.id ? 0 : -1} data-current={tree.path.has(node.id)} style={{ paddingLeft: `${6 + Math.min(tree.depth.get(node.id) ?? 0, 12) * 12}px` }} title={`${nodeName(node, harness)} · ${node.label || node.excerpt || node.type}`} onClick={() => setSelection(node.id)}><span className="tree-route" aria-hidden="true">{split ? siblings.at(-1)?.id === node.id ? '└' : '├' : '│'}</span><span className="tree-role">{node.type === 'user' ? 'Input' : node.type === 'assistant' ? harness : '·'}</span><span className="tree-excerpt">{node.label || node.excerpt || nodeName(node)}</span>{split && <small>{siblings.indexOf(node) + 1}/{siblings.length}</small>}{node.id === tree.page?.leaf && <small className="tree-current">Current</small>}</button></li>;
    })}</ol><aside className="tree-inspector" aria-label="Selected history entry">{selected ? <><div className="tree-selection-meta"><strong>{nodeName(selected, harness)}</strong><time>{selected.at ? new Date(selected.at).toLocaleString() : ''}</time>{tree.path.has(selected.id) && <small>On current branch</small>}</div>{selected.label && <strong>{selected.label}</strong>}<p className="tree-selection-text">{selected.excerpt || `No text preview (${nodeName(selected)}).`}</p><div className="tree-node-actions"><CommandButton size="sm" disabled={!tree.ready || tree.busy || selected.id === tree.page?.leaf} onClick={() => void act('navigate')}>Jump here</CommandButton>{tree.branch ? <CommandButton size="sm" disabled={!tree.available || tree.branchReady === false || tree.busy} onClick={async () => { if (await tree.separateBranch(selected)) close?.(); }}>Branch here</CommandButton> : selected.forkable && <CommandButton size="sm" disabled={!tree.ready || tree.busy} onClick={() => void act('fork')}>Fork session</CommandButton>}</div><small>{tree.branch ? `Branch opens a separate ${harness} session in tmux. The original keeps running; workspace files are shared.` : tree.ready ? 'Jump changes context. Fork creates a session. Files stay unchanged.' : 'Wait for idle Pi; resolve queued messages and pending questions.'}</small></> : <p>{tree.busy ? 'Loading history…' : 'No matching entries.'}</p>}</aside></div></>}
    {tree.page?.truncated && <p className="tree-warning">First 2,000 entries only; some branches are incomplete.</p>}{tree.notice && <p className="tree-warning" role="status">{tree.notice}</p>}
  </section>;
}
export function SessionTree(props: Props) {
  const tree = useTree(props); const [query, setQuery] = React.useState('');
  return <details className="session-tree" onToggle={event => { if (event.currentTarget.open && !tree.page) void tree.refresh(); }}><summary>Conversation tree</summary><TreeView tree={tree} query={query} setQuery={setQuery} /></details>;
}
