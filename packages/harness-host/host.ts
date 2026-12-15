import { sessionFocus, type SessionFocus } from '../protocol/src/focus.ts';
import { fitsHumanBatch, humanPrompt } from '../protocol/src/human-input.ts';
import { SessionFiles } from '../pi-extension/src/files.ts';
import { resolveHostArchive, type SelectedArchive } from './pi-source-archive.ts';
import { archivePointer, vibeHandoff } from '../pi-extension/src/source-archive.ts';
import { readAgySkip } from './agy-launch-policy.ts';
import { receiptText, type PermissionReceipt } from '../protocol/src/claude-receipt.ts';
import { claudePreferences } from './claude-settings.ts';
import { approvalModeStore } from './approval-mode.ts';
import { codexBudgetStore } from './codex-context.ts';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { AgentClient } from '../pi-extension/src/client.ts';
import { Ledger } from '../pi-extension/src/ledger.ts';
import { hash, readPrivate, agentStateDir } from '../protocol/src/local.ts';
import { acquireSessionLock, activeSessionLock, launchPi } from '../protocol/src/launch.ts';
import { MAX_FRAME, MAX_NATIVE_CAPTURE_ROWS, MAX_TOOL_DURATION_MS, sessionKey, sessionName, machineConfig, contextUsage, todoSnapshot, type Command, type ContentRow, type HistoryPage, type Outcome, type QuestionRequest, type QuestionResponse, type Summary, type TodoTask } from '../protocol/src/index.ts';
import type { SubagentSnapshot } from '../protocol/src/subagents.ts';
import { acpHarness, harnessLabel, nativeIdentity, type NativeHarness } from '../protocol/src/native-harness.ts';
import { navigationReceipt, type TreePage } from '../protocol/src/tree.ts';
import type { codex, Events } from './codex.ts';
import type { claude } from './claude.ts';
import type { agy } from './agy.ts';
import type { gemini } from './gemini.ts';
import { providerFailure, sessionUsage, type SessionUsage } from '../protocol/src/usage.ts';
import { peerInput, type MessageProvenance } from '../protocol/src/messages.ts';
import { nativeMessaging } from './messaging.ts';
import { connectIntercom, type LocalIntercom } from './intercom.ts';
import { NativeMessageBody, textBody, textPage } from './message-body.ts';
import type { HistoryEntry } from './claude-history.ts';
import { injectedProvenance, type Injected } from './claude-injected.ts';
import { boundContentRow } from '../pi-extension/src/live-content.ts';
import { addPromptUsage } from './usage.ts';
import { SecretRequests, requestSecret } from '../pi-extension/src/secrets.ts';
import { MAX_SECRET_FIELDS, type SecretField } from '../protocol/src/files.ts';
import { GOAL_COMMAND_DESCRIPTION, goalMachine, goalValue, type GoalMachine } from '../pi-extension/src/goal-state.ts';
import { toolQuestion } from './question-form.ts';
import { askQueue, type Asked } from './ask-queue.ts';
import { formRequest } from '../protocol/src/form-request.ts';
import type { FormSpec } from '../protocol/src/forms.ts';

export async function host(kind: NativeHarness, start: typeof codex | typeof agy | typeof gemini | typeof claude, executable: string, cwd: string, name?: string, resume?: string, bridge?: { replace?: (machine: string, id: string, title?: string, navigation?: { command: string; source: string }) => never; expectedMachine?: string }) {
  const dir = agentStateDir();
  const config = machineConfig.parse(JSON.parse(readPrivate(join(dir, 'machine.json'))));
  if (bridge?.expectedMachine && config.machine !== bridge.expectedMachine) throw Error('Enrollment changed');
  const lock = resume && activeSessionLock(dir, `${kind}:${resume}`);
  if (lock && !(bridge?.expectedMachine && lock.pid === process.pid)) throw Error('Session already running');
  const runtime = randomUUID(), ledger = new Ledger(dir), rows = new Map<string, ContentRow>();
  const share = process.env.STARCHOIR_CONTENT !== 'off', acp = acpHarness(kind);
  let client: AgentClient | undefined, busy = false, compacting = false, dead = false, connected = false;
  const navigation = navigationReceipt.safeParse(JSON.parse(process.env.STARCHOIR_NATIVE_NAVIGATION ?? 'null')).data;
  delete process.env.STARCHOIR_NATIVE_NAVIGATION;
  let files: SessionFiles | undefined, closing = false;
  let unlock: (() => void) | undefined;
  type Approval = { request: QuestionRequest; resolve: (yes: boolean | 'always') => void; persistentLabel?:string; denialReason?: (reason: string) => void; input?: NativeMessageBody };
  // Overlapping requests each get their own decision, shown one at a time in arrival order.
  const approvals: Approval[] = [];
  let approval: Approval | undefined;
  let form: QuestionRequest | 'unsupported' | null = null, formInput: NativeMessageBody | undefined;
  const asks = askQueue(() => showForm(), (what, value) => void prompt(randomUUID(), `The operator answered ${what} after its turn ended:\n${JSON.stringify(value, null, 2)}`));
  // Auto-mode refusals wait for the operator across turns, behind live approvals and questions. Refusals that arrive
  // while a card is open join it, so one answer covers them all; leaving auto mode allows the open ones.
  type Denial = { tool: string; title: string; reason: string };
  let escalation: (Asked & { denials: Denial[] }) | undefined;
  const autoMode = () => !('approvalModes' in native) || native.approvalModes?.current === 'auto';
  function closeEscalation() { escalation?.input?.close(); escalation = undefined; showForm(); }
  function resolveEscalation(denials: Denial[], choice: string, notes = '') {
    closeEscalation();
    if (choice === 'Keep blocked' && !notes) return;
    const list = denials.map(d => `${d.tool}: ${d.title}`);
    const what = list.length === 1 ? `the action auto mode blocked (${list[0]})` : `the actions auto mode blocked:\n${list.map(line => `- ${line}`).join('\n')}\n`;
    const text = choice === 'Allow' ? `I approve ${what}. Run ${list.length === 1 ? 'it' : 'them'} now, skipping anything you have already done another way.` : choice === 'Keep blocked' ? `About ${what}: leave ${list.length === 1 ? 'it' : 'them'} blocked.` : `About ${what}: ${choice}`;
    void prompt(randomUUID(), notes ? `${text}\n\n${notes}` : text);
  }
  function escalate(denial: Denial) {
    const denials = [...(escalation?.denials ?? []), denial];
    const list = denials.map(d => `${d.tool}: ${d.title}`);
    const q = toolQuestion([{ question: `Auto mode blocked ${denials.length === 1 ? 'an action' : `${denials.length} actions`}:\n${list.map(line => `• ${line}`).join('\n')}\nReason: ${[...new Set(denials.map(d => d.reason))].join('; ')}`, header: 'Auto mode', options: [
      { label: 'Allow', description: `Allow: tell Claude you approve ${denials.length === 1 ? 'it' : 'them'} and to run what isn't done yet` },
      { label: 'Keep blocked', description: 'Keep blocked: Claude works around it or leaves it to you' }] }]);
    if (!q) return;
    // A list too long for the card's question travels whole as the request body.
    const input = q.full && client?.supportsInputBodies ? new NativeMessageBody(dir) : undefined;
    input?.append(q.full!);
    const request = input ? { ...q.request, native: { ...q.request.native!, inputBody: input.snapshot().body } } : q.request;
    const entry: Asked & { denials: Denial[] } = { denials, request, input, answer(response) {
      const value = q.encode(response) as { cancelled?: true; answers?: { answers: string[]; notes?: string }[]; note?: string } | undefined; if (!value || escalation !== entry) return;
      const picked = value.answers?.[0], notes = [picked?.notes, value.note].filter(Boolean).join('\n');
      if (value.cancelled) { closeEscalation(); return; }
      resolveEscalation(denials, picked?.answers.join(', ') ?? '', notes);
    }, cancel() { if (escalation === entry) closeEscalation(); } };
    escalation?.input?.close();
    escalation = entry; showForm();
  }
  function showForm() {
    if (approval) client?.question(approval.request);
    else if (asks.head) client?.question(asks.head.request);
    else if (escalation && client?.supportsAgyForms) client.question(escalation.request);
    else if (client) client.question(client.supportsAgyForms && form !== 'unsupported' ? form : null);
    client?.refresh();
  }
  function notice(text: string) {
    const id = randomUUID(); publish(id, { id, kind: 'message', role: 'custom', text, state: 'complete', truncated: false });
  }
  function settle(a: Approval, yes: boolean | 'always', reason: string) {
    a.input?.close();
    if (!yes) a.denialReason?.(reason);
    a.resolve(yes);
  }
  function decide(yes: boolean | 'always', reason = 'approval closed before confirmation') {
    if (!approval) return;
    settle(approvals.shift()!, yes, reason); approval = approvals[0]; showForm();
  }
  function cancelApprovals(reason?: string) {
    if (!approval) return;
    for (const a of approvals.splice(0)) settle(a, false, reason ?? 'approval closed before confirmation');
    approval = undefined; showForm();
  }
  const bodies = new Map<string, NativeMessageBody>();
  type ToolRow = Extract<ContentRow, { kind: 'tool' }>;
  const toolDetails = new Map<string, ToolRow>();
  const timestamps = new Map<string, number>();
  const historyIds = new Set<string>();
  let rowsVersion = 0;
  function publish(key: string, row: ContentRow) {
    if (!share) return;
    // Keep when each row first appeared, so re-sending the window after a reconnect does not restamp it.
    if (!timestamps.has(row.id)) timestamps.set(row.id, Date.now());
    rows.set(key, row); rowsVersion++;
    if (rows.size > MAX_NATIVE_CAPTURE_ROWS) {
      const candidates = [...rows].filter(([k]) => k !== key);
      // Rows loaded from the transcript go first (history paging brings them back), then the oldest finished row.
      // Preferring tool rows used to evict a brand-new tool call at once when the window was all history messages.
      const live = (r: ContentRow) => r.state === 'streaming' || r.state === 'running';
      const oldest = candidates.find(([, r]) => historyIds.has(r.id)) ?? candidates.find(([, r]) => !live(r)) ?? candidates[0];
      if (oldest) {
        const [k, r] = oldest; rows.delete(k); historyIds.delete(r.id); timestamps.delete(r.id);
        bodies.get(r.id)?.close(); bodies.delete(r.id); toolDetails.delete(r.id);
      }
    }
    client?.content(row, { history: historyIds.has(row.id), at: timestamps.get(row.id) });
  }
  function message(key: string, id: string, role: 'assistant' | 'custom' | 'user', text: string | null, done: boolean, provenance?: MessageProvenance, entry?: string) {
    if (!share) return;
    const previous = rows.get(key), entryId = entry ?? (previous?.kind === 'message' ? previous.entryId : undefined);
    const body = bodies.get(id) ?? new NativeMessageBody(dir);
    bodies.set(id, body);
    if (text !== null) { if (done) body.finish(text); else body.append(text); }
    // Load chunks build the host-private body. Only the completed history row is displayable.
    if (!done && historyIds.has(id)) return;
    publish(key, { id, ...(entryId ? { entryId } : {}), kind: 'message', role, provenance, ...(acp && !historyIds.has(id) ? { messageAt: body.startedAt } : {}), ...body.snapshot(), state: done ? 'complete' : 'streaming' });
  }
  // The browser normally holds next-turn work. Admission here also serializes
  // stale-idle submissions and concurrent senders, under their original ledger IDs.
  type Input = { id: string; text: string };
  // custom marks Starchoir's own input, such as a goal continuation, shown like Pi's custom messages.
  type Pending = { inputs: Input[]; seq?: number; provenance?: MessageProvenance; custom?: boolean; finish(outcome: Outcome): void };
  const queue: Pending[] = [];
  let starting = false, changingPolicy = false, redirecting = false, connectionEpoch = 0;
  // A lost connection drops dashboard input (it carries a ledger seq) so the browser outbox can resend it. Peer messages
  // and Starchoir's own prompts have no resender: they stay queued and run after the turn.
  function discardQueue() {
    const dropped = queue.filter(item => item.seq !== undefined);
    queue.splice(0, queue.length, ...queue.filter(item => item.seq === undefined));
    for (const item of dropped) item.finish('rejected_scope');
  }
  function enqueue(inputs: Input[], provenance?: MessageProvenance, seq?: number, custom?: boolean): Promise<Outcome> {
    if (dead) return Promise.resolve('uncertain');
    if (closing || changingPolicy || redirecting) return Promise.resolve('rejected_busy');
    return new Promise(finish => {
      queue.push({ inputs, provenance, seq, custom, finish });
      void drain(); client?.refresh();
    });
  }
  function prompt(id: string, text: string, provenance?: MessageProvenance) { return enqueue([{ id, text }], provenance); }
  // The completed conversation, oldest first, as a linear tree of native entries.
  function conversation() {
    const nodes: TreePage['nodes'] = [], seen = new Set<string>();
    // With the whole transcript at hand (Claude Code), older messages beyond the live window can be branched or rewound too.
    for (const entry of 'historyEntries' in native ? native.historyEntries : []) {
      if (!entry.uuid || entry.role === 'custom' || seen.has(entry.uuid)) continue;
      seen.add(entry.uuid);
      nodes.push({ id: entry.uuid, parent: nodes.at(-1)?.id ?? null, depth: nodes.length, type: entry.role, at: entry.at ? new Date(entry.at).toISOString() : '', label: '', excerpt: (entry.peer?.text ?? entry.text).replace(/\s+/g, ' ').slice(0, 200), forkable: entry.role === 'user' });
    }
    for (const row of rows.values()) {
      if (row.kind !== 'message' || !row.entryId || row.state !== 'complete' || seen.has(row.entryId)) continue;
      seen.add(row.entryId);
      const at = timestamps.get(row.id) ?? bodies.get(row.id)?.startedAt;
      nodes.push({ id: row.entryId, parent: nodes.at(-1)?.id ?? null, depth: nodes.length, type: row.role, at: at ? new Date(at).toISOString() : '', label: '', excerpt: row.text.replace(/\s+/g, ' ').slice(0, 200), forkable: row.role === 'user' });
    }
    return nodes;
  }
  // The dashboard reads the whole tree page by page; it is rebuilt only when the transcript or the rows change.
  let treeMemo: { entries: unknown; version: number; nodes: TreePage['nodes']; leaf: string | null; revision: string } | undefined;
  function tree(offset: number): TreePage {
    const entries = 'historyEntries' in native ? native.historyEntries : undefined;
    if (!treeMemo || treeMemo.entries !== entries || treeMemo.version !== rowsVersion) {
      const nodes = conversation(), leaf = nodes.at(-1)?.id ?? null;
      treeMemo = { entries, version: rowsVersion, nodes, leaf, revision: createHash('sha256').update(JSON.stringify({ leaf, nodes })).digest('hex') };
    }
    const { nodes, leaf, revision } = treeMemo;
    const page = { leaf, revision, offset, total: nodes.length, truncated: false, nodes: nodes.slice(offset, offset + 40) };
    while (Buffer.byteLength(JSON.stringify(page)) > 24 * 1024 && page.nodes.length) page.nodes.pop();
    return page;
  }
  // One row per injected entry, whether it arrives on the live stream, in the loaded history or in an older page.
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function injectedId(entry: { uuid?: string; injected: Injected }) {
    if (!entry.injected.key) return entry.uuid && UUID.test(entry.uuid) ? entry.uuid.toLowerCase() : undefined;
    const h = hash(`${kind}/injected/${entry.injected.key}`);
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  }
  // Older pages for a harness that keeps its whole transcript (Claude Code): entries before the oldest row the browser has.
  function historyPage(before: string | null, anchor?: { at: number; row: ContentRow }): HistoryPage | null {
    const entries = ('historyEntries' in native ? native.historyEntries : undefined)?.filter(entry => entry.uuid && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entry.uuid));
    // A fresh conversation has nothing older yet: say so rather than reporting history unavailable.
    if (!entries?.length) return { cursor: null, hasMore: false, rows: [] };
    let end = entries.length;
    if (before) end = entries.findIndex(entry => entry.uuid === before);
    else if (anchor) {
      const id = anchor.row.kind === 'message' && anchor.row.entryId ? anchor.row.entryId : anchor.row.id;
      end = entries.findIndex(entry => entry.uuid === id);
      if (end < 0) { const later = entries.findIndex(entry => (entry.at ?? 0) >= anchor.at); end = later < 0 ? entries.length : later; }
    }
    if (end < 0) return null;
    // A page fills one frame from its newest entry back. A long message carries its prefix; the rest is read as a body.
    const rows: HistoryPage['rows'] = [];
    let start = end, bytes = 0;
    while (start > 0) {
      const entry = entries[start - 1], id = historyRowId(entry), shown = entry.peer?.text ?? entry.text, body = textBody(shown, historyVersion(id, shown));
      const row = entry.injected ? { id, kind: 'message' as const, role: 'custom' as const, provenance: injectedProvenance(entry.injected), ...body, state: 'complete' as const }
        : entry.peer ? { id, entryId: entry.uuid!, kind: 'message' as const, role: 'custom' as const, provenance: entry.peer.provenance, ...body, state: 'complete' as const }
        : { id, entryId: entry.uuid!, kind: 'message' as const, role: entry.role, ...body, state: 'complete' as const };
      const item = { at: entry.at ?? 0, history: true as const, row }, size = Buffer.byteLength(JSON.stringify(item)) + 1;
      if (rows.length && bytes + size > MAX_FRAME - 1024) break;
      rows.push(item); bytes += size; start--;
    }
    return { cursor: entries[start]?.uuid ?? null, hasMore: start > 0, rows: rows.reverse() };
  }
  const historyRowId = (entry: HistoryEntry) => entry.injected ? injectedId({ uuid: entry.uuid, injected: entry.injected })! : entry.uuid!;
  function historyVersion(id: string, text: string) {
    const h = hash(`${kind}/history-body/${id}/${text}`);
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  }
  // The rest of a long message from an older history page, read from the transcript.
  function historyBodyPage(rowId: string, version: string, offset: number) {
    const entry = ('historyEntries' in native ? native.historyEntries : []).find(entry => entry.uuid && UUID.test(entry.uuid) && historyRowId(entry) === rowId);
    const shown = entry?.peer?.text ?? entry?.text;
    return entry && shown !== undefined && historyVersion(rowId, shown) === version ? textPage(shown, offset) : null;
  }
  function publishInput(id: string, text: string, provenance?: MessageProvenance, custom?: boolean) {
    message(id, id, provenance || custom ? 'custom' : 'user', text, true, provenance);
    if (!provenance && !custom) { setAttention(false); goals?.userMessage(); }
  }
  async function drain() {
    if (dead || busy || starting || redirecting || kind === 'claude' && changingPolicy) return;
    const item = queue.shift();
    if (!item) return;
    // Queued sends wait for the turn however long it runs; only a lost connection drops them, so the outbox can resend.
    if (item.seq !== undefined && !('steer' in native) && !client?.isConnected) {
      item.finish('rejected_scope'); discardQueue(); void drain(); return;
    }
    const group = [item], inputs = [...item.inputs];
    // Ledger sequence gaps include controls or peer work: never coalesce across one.
    while (!('steer' in native) && item.seq !== undefined && queue.length && queue[0].seq === item.seq + inputs.length &&
           fitsHumanBatch([...inputs, ...queue[0].inputs].map(input => input.text))) {
      const next = queue.shift()!; group.push(next); inputs.push(...next.inputs);
    }
    busy = true; starting = true; intercom?.presence(true); client?.refresh();
    try {
      const { provenance, custom } = item;
      for (const { id, text } of inputs) publishInput(id, text, provenance, custom);
      const text = humanPrompt(inputs.map(i => i.text));
      const input = provenance ? peerInput(provenance, text) : text;
      const profile = client?.agentProfile();
      const entry = await native.prompt(profile ? `[Starchoir working instructions for this turn]\n${profile.text}\n[End working instructions]\n\n${input}` : input);
      if (typeof entry === 'string') for (const { id } of inputs) {
        const row = rows.get(id);
        if (row?.kind === 'message') publish(id, { ...row, entryId: entry });
      }
      for (const row of group) row.finish('invoked');
    } catch { for (const row of group) row.finish('uncertain'); native.close(); }
    finally { starting = false; client?.refresh(); void drain(); }
  }
  let todos: TodoTask[] | undefined, agents: SubagentSnapshot = { status: 'live', entries: [], totalActive: 0, omitted: 0 };
  let issue: Summary['providerIssue'];
  let saveIssue: (() => void) | undefined;
  let context: Summary['context'], usage: SessionUsage | undefined;
  let saveContext: ((value: NonNullable<Summary['context']>) => void) | undefined;
  let saveUsage: ((value: SessionUsage) => void) | undefined;
  // Starchoir messaging is on unless the launcher opts out with 0; the coordinator's per-machine peer switch still applies.
  // Intercom defaults to Pi's own broker socket; "off" disables it.
  const peers = process.env.STARCHOIR_NATIVE_PEERS !== '0';
  const piIntercom = join(homedir(), '.pi', 'agent', 'intercom', 'broker.sock');
  const socketPath = process.env.STARCHOIR_NATIVE_INTERCOM_SOCKET === 'off' ? undefined : process.env.STARCHOIR_NATIVE_INTERCOM_SOCKET || (existsSync(piIntercom) ? piIntercom : undefined);
  let intercom: LocalIntercom | undefined;
  let archive: SelectedArchive | undefined;
  function releaseSnapshot() { archive?.dispose(); archive = undefined; }
  const archiveTools = true;
  let attention = false, goals: GoalMachine | undefined, saveState: (() => void) | undefined, secretStore = false;
  let focus: SessionFocus | undefined;
  function setAttention(value: boolean) { if (attention === value) return; attention = value; saveState?.(); client?.refresh(); }
  const secrets = new SecretRequests(request => {
    if (request) {
      if (!client || !connected) return false;
      asks.add({ request, answer: response => { if (response.cancelled) secrets.cancel(response.id); }, cancel: () => secrets.cancel() });
      return true;
    }
    const entry = asks.find(item => !!item.request.secret);
    return !!entry && asks.drop(entry);
    }, () => client?.supportsSecretForms === true);
  function askQuestion(raw: unknown[]): Promise<unknown> {
    const q = toolQuestion(raw);
    if (!q) return Promise.resolve({ kind: 'error', error: 'invalid' });
    if (!client?.supportsAgyForms || !connected) return Promise.resolve({ kind: 'error', error: 'unavailable' });
    return new Promise(resolve => {
      const input = q.full && client!.supportsInputBodies ? new NativeMessageBody(dir) : undefined;
      input?.append(q.full!);
      const request = input ? { ...q.request, native: { ...q.request.native!, inputBody: input.snapshot().body } } : q.request;
      asks.question(q, request, input, resolve);
    });
  }
  function askForm(spec: FormSpec): Promise<unknown> {
    const f = formRequest(spec);
    if ('error' in f) return Promise.resolve({ kind: 'error', error: f.error });
    if (!client?.supportsForms || !connected) return Promise.resolve({ kind: 'error', error: 'The Starchoir dashboard is not connected or does not support forms yet.' });
    return new Promise(resolve => {
      asks.form(f.request, spec.title, f.encode, resolve);
    });
  }
  const tools = nativeMessaging({ harness: kind, sessionMail: (op, signal) => client!.sessionMail(op, signal), records: op => client!.conversationRecords(op), workflows: (op, signal) => client!.workflows(op, signal), channels: (op, signal) => client!.channels(op, signal), active: () => !dead && busy && !!client,
    ...(share ? { exportFolder(action: 'add' | 'remove' | 'list', path?: string) {
      if (!connected || !files || (action !== 'list' && !path)) throw Error('File sharing unavailable');
      return action === 'list' ? files.listExports() : files.exportFolder(path!, action === 'remove');
    } } : {}),
    ...(archiveTools ? { archive: query => archive ? archive.query(query) : { kind: 'error', error: 'No source archive selected.' } } : {}),
    ...(peers ? { peer: op => client!.peer(op) } : {}), ...(socketPath ? { intercom: () => intercom } : {}), wakeups: () => client,
    attention() { setAttention(true); return client?.supportsAttention ? 'Session marked as needing attention.' : 'Session marked locally; the flag will sync when a compatible coordinator connects.'; },
    goals: () => goals,
    focus(value) { focus = value; saveState?.(); client?.refresh(); return value.state === 'idle' ? 'Recorded: nothing open.' : 'Recorded in the open-work list.'; },
    ...(share ? { secret(params) {
      if (!files || !secretStore) throw Error('Private secret input is unavailable for this session.');
      return requestSecret(files, secrets, params);
    } } : {}),
    // Codex, Antigravity and Claude Code ask quick questions through their own native forms.
    ...(share && (kind === 'gemini' || kind === 'vibe') ? { ask: askQuestion } : {}), ...(share ? { form: askForm } : {}) });
  const toolRowId = (toolCallId: string) => hash(`${runtime}/${toolCallId}`);
  // Dashboard tool row id -> the harness's own tool call id, while the call runs.
  const runningTools = new Map<string, string>();
  const policies = approvalModeStore(ledger.db, config.machine, kind);
  ledger.db.exec('CREATE TABLE IF NOT EXISTS native_forks(kind TEXT, id TEXT, source TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(kind, id))');
  function policyReceipt(tool: string, toolCallId: string, policy: string) {
    if (!connected || !client?.supportsApprovalModes || !busy || dead || closing || approval) return false;
    const id = randomUUID();
    publish(id, { id, kind: 'message', role: 'custom', approvalToolId: toolRowId(toolCallId), text: `Starchoir approval receipt: selected Allow once for ${tool} under this conversation's ${policy} policy.`, state: 'complete', truncated: false });
    return true;
  }
  const events: Events = {
    ownTurn() { if (busy) return; busy = true; intercom?.presence(true); client?.refresh(); },
    ...(share ? { notice, autoDenied: escalate, async secretValues(prompt: string, fields: SecretField[]) {
      if (!files || !secretStore) throw Error('private input is unavailable for this session.');
      // The values go to the harness itself, so their private files are removed once read.
      const values = new Map<string, string>();
      for (let i = 0; i < fields.length; i += MAX_SECRET_FIELDS) {
        const paths = await secrets.requestMany(prompt, fields.slice(i, i + MAX_SECRET_FIELDS));
        if (!paths) return undefined;
        for (const [name, path] of paths) { values.set(name, readFileSync(path, 'utf8')); rmSync(path, { force: true }); }
      }
      return values;
    }, question(request: QuestionRequest | 'unsupported' | null, full?: string) {
      formInput?.close(); formInput = undefined;
      if (request && request !== 'unsupported' && full && client?.supportsInputBodies) {
        formInput = new NativeMessageBody(dir); formInput.append(full);
        request = { ...request, native: { ...request.native!, inputBody: formInput.snapshot().body } };
      }
      form = request;
      if (form && connected && !client?.supportsAgyForms) notice(`${harnessLabel(kind)} is asking a question. Update the Starchoir coordinator to answer, or abort the turn.`);
      showForm();
    } } : {}),
    claudePreferences: kind === 'claude' ? claudePreferences(ledger.db, config.machine) : undefined,
    ...(kind === 'claude' ? { permissionReceipt(receipt: PermissionReceipt, linked: boolean) {
      const id = randomUUID();
      publish(id, { id, kind: 'message', role: 'custom', approvalToolId: linked ? toolRowId(receipt.use) : undefined, permissionReceipt: receipt, text: receiptText(receipt), state: 'complete', truncated: false });
    } } : {}),
    policies,
    forkOrigin(id) {
      const row = ledger.db.prepare('SELECT source, at FROM native_forks WHERE kind=? AND id=?').get(kind, id);
      return typeof row?.source === 'string' && typeof row.at === 'string' ? { source: row.source, at: row.at } : undefined;
    },
    policyChanged() { if (escalation && !autoMode()) { notice('Auto mode is off, so the actions it blocked were allowed.'); resolveEscalation(escalation.denials, 'Allow'); } client?.refresh(); },
    ...(acp && share ? { managedReceipt(tool: string, toolCallId: string) { return policyReceipt(tool, toolCallId, 'managed read'); },
      toolApprovalReceipt(tool: string, toolCallId: string) { return !!client?.supportsAgyPolicy && policyReceipt(tool, toolCallId, 'auto-approve tool requests'); } } : {}),
    budgets: kind === 'codex' ? codexBudgetStore(ledger.db) : undefined,
    messaging: tools.specs.length ? tools : undefined,
    telemetry(update) {
      if ('providerIssue' in update) { issue = update.providerIssue; saveIssue?.(); }
      if (update.context) { context = update.context; saveContext?.(context); }
      else if ('context' in update) context = undefined;
      if (update.usage) {
        const next = acp ? addPromptUsage(usage, update.usage) : update.usage;
        if (next) { usage = next; saveUsage?.(next); }
      }
      client?.refresh();
    },
    todos(tasks) { if (share) { todos = tasks; saveState?.(); client?.todos(tasks); } },
    ...(kind === 'claude' ? { subagents(snapshot: SubagentSnapshot) { agents = snapshot; if (connected) client?.subagents(snapshot); client?.refresh(); } } : {}),
    history(role,text,index,done = true,entry,at,peer){
      if(!share||!resume)return;
      const h=hash(`${kind}/${resume}/history/${index}/${role}`);
      const id=`${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;
      // The harness log's own time, when it records one; otherwise the row shows when it was loaded.
      if (at) timestamps.set(id, at);
      historyIds.add(id); message(id, id, peer ? 'custom' : role, text, done, peer, entry);
    },
    injected(entry, history) {
      const id = injectedId(entry);
      if (!share || !id || rows.has(id) || history && !resume) return;
      if (history) historyIds.add(id);
      if (entry.at) timestamps.set(id, entry.at);
      message(id, id, 'custom', entry.text, true, injectedProvenance(entry.injected));
    },
    text(key, text, done, entry) {
      if (!share) return;
      message(key, rows.get(key)?.id ?? randomUUID(), 'assistant', text, done, undefined, entry);
    },
    tool(key, name, state, title='', output='', full, meta) {
      const row: ToolRow = { id: toolRowId(key), kind: 'tool', name, input: title, output, details: '', state, truncated: false, ...(meta?.preview ? { preview: meta.preview.slice(0, 512) } : {}), ...(meta?.durationMs != null ? { durationMs: Math.min(MAX_TOOL_DURATION_MS, Math.max(0, Math.round(meta.durationMs))) } : {}) };
      if (state === 'running') runningTools.set(row.id, key); else runningTools.delete(row.id);
      const previous = toolDetails.get(row.id);
      const detail = full || previous ? boundContentRow({ ...row, input: full?.input || previous?.input || title, output: full?.output || previous?.output || output, details: full?.details || previous?.details || '' }) as ToolRow : undefined;
      if (share && detail) toolDetails.set(row.id, detail);
      publish(`tool:${key}`, { ...row, truncated: !!detail && (detail.truncated || detail.input !== title || detail.output !== output || !!detail.details) });
    },
    settled(error) {
      releaseSnapshot();
      busy = false; compacting = false; intercom?.presence(false); cancelApprovals('turn ended before confirmation'); asks.endTurn();
      if (error) { const id = randomUUID(); publish(id, { id, kind: 'message', role: 'custom', text: `${kind} turn stopped without completing.`, state: 'complete', truncated: false }); }
      const next = goals?.boundary(!error && !dead && !closing && !queue.length);
      if (next) queue.unshift({ inputs: [{ id: randomUUID(), text: next }], custom: true, finish() {} });
      else goals?.settled();
      client?.refresh(); void drain();
    },
    lost() { releaseSnapshot(); dead = true; asks.cancelAll(); files?.dispose(); discardQueue(); intercom?.close(); cancelApprovals('harness disconnected'); client?.stop(); if (!closing) unlock?.(); },
    cancelApproval() { decide(false); },
    approve(description,persistentLabel,denialReason,fullInput) {
      if (dead || !share || !connected || !client) { denialReason?.(dead ? 'harness disconnected' : !share ? 'content sharing disabled' : 'dashboard disconnected'); return Promise.resolve(false); }
      if (fullInput && !client.supportsInputBodies) { denialReason?.('update coordinator to inspect complete request'); return Promise.resolve(false); }
      return new Promise(resolve => {
        const input = fullInput ? new NativeMessageBody(dir) : undefined;
        if (fullInput) input!.append(fullInput);
        const request: QuestionRequest = { id: randomUUID(), native: { kind: 'confirm', since: Date.now(), inputBody: input?.snapshot().body }, questions: [{ question: description, header: 'Permission', multiSelect: false, options: [{ label: 'Deny', description: 'Do not allow this action.' }, { label: 'Allow once', description: 'Allow this specific action.' }, ...(persistentLabel ? [{label:persistentLabel,description:'Remember this approval using the native harness rule.'}] : [])] }] };
        approvals.push({ request, resolve, persistentLabel, denialReason, input });
        if (!approval) { approval = approvals[0]; showForm(); }
      });
    },
  };
  const skip = kind === 'agy' && (!resume || await readAgySkip(config, resume));
  const native = await start(executable, cwd, events, resume, skip);
  const controls = 'settings' in native ? native.settings : undefined;
  const settings = controls as typeof controls & { whileBusy?: boolean; mode?: string; levels: import('../protocol/src/thinking.ts').ThinkingLevel[]; thinking: import('../protocol/src/thinking.ts').ThinkingLevel | '' };
  ledger.db.exec('CREATE TABLE IF NOT EXISTS native_titles(kind TEXT,id TEXT,title TEXT,PRIMARY KEY(kind,id))');
  const storedTitle = (ledger.db.prepare('SELECT title FROM native_titles WHERE kind=? AND id=?').get(kind,native.id) as {title:string}|undefined)?.title;
  // A title given at launch is kept for later resumes, like a rename.
  if (!storedTitle && name) ledger.db.prepare('INSERT OR IGNORE INTO native_titles VALUES (?,?,?)').run(kind, native.id, name);
  name = storedTitle ?? name;
  // Clear keeps the conversation name, as Pi's /new does.
  if (navigation && name) ledger.db.prepare('INSERT OR REPLACE INTO native_titles VALUES (?,?,?)').run(kind, native.id, name);
  const localId = `${kind}:${native.id}`;
  try {
    ledger.db.exec('CREATE TABLE IF NOT EXISTS native_agent_state(localId TEXT PRIMARY KEY, attention INTEGER NOT NULL, goal TEXT)');
    const stateColumns = ledger.db.prepare('PRAGMA table_info(native_agent_state)').all() as { name: string }[];
    if (!stateColumns.some(column => column.name === 'focus')) ledger.db.exec('ALTER TABLE native_agent_state ADD COLUMN focus TEXT');
    if (!stateColumns.some(column => column.name === 'todos')) ledger.db.exec('ALTER TABLE native_agent_state ADD COLUMN todos TEXT');
    const saved = ledger.db.prepare('SELECT attention, goal, focus, todos FROM native_agent_state WHERE localId=?').get(localId);
    const putState = ledger.db.prepare('INSERT OR REPLACE INTO native_agent_state(localId, attention, goal, focus, todos) VALUES (?,?,?,?,?)');
    saveState = () => {
      try { putState.run(localId, attention ? 1 : 0, goals?.goal ? JSON.stringify(goals.goal) : null, focus ? JSON.stringify(focus) : null, todos?.length ? JSON.stringify(todos) : null); }
      catch { console.error('Could not retain the attention flag, goal or open-work entry.'); }
    };
    attention = saved?.attention === 1;
    try { focus = typeof saved?.focus === 'string' ? sessionFocus.parse(JSON.parse(saved.focus)) : undefined; } catch { focus = undefined; }
    if (!todos && typeof saved?.todos === 'string') {
      try { const parsed = todoSnapshot.safeParse(JSON.parse(saved.todos)); if (parsed.success && parsed.data.length) todos = parsed.data; } catch { /* Ignore malformed cached todos. */ }
    }
    goals = goalMachine(() => { saveState?.(); client?.refresh(); });
    goals.restore(typeof saved?.goal === 'string' ? goalValue.safeParse(JSON.parse(saved.goal)).data : undefined);
    if (kind === 'agy') {
      ledger.db.exec('CREATE TABLE IF NOT EXISTS agy_last_quota(machine TEXT,id TEXT,issue TEXT,PRIMARY KEY(machine,id))');
      const key = [config.machine, native.id];
      if (resume) {
        const saved = ledger.db.prepare('SELECT issue FROM agy_last_quota WHERE machine=? AND id=?').get(...key);
        if (typeof saved?.issue === 'string') issue = providerFailure.parse(JSON.parse(saved.issue));
      }
      saveIssue = () => {
        try {
          if (issue) ledger.db.prepare('INSERT OR REPLACE INTO agy_last_quota VALUES (?,?,?)').run(...key, JSON.stringify(issue));
          else ledger.db.prepare('DELETE FROM agy_last_quota WHERE machine=? AND id=?').run(...key);
        } catch { console.error('Could not retain the Antigravity quota notice.'); }
      };
    }
    unlock = acquireSessionLock(dir, localId);
    let uploadResume = false;
    if (share) {
      try { files = new SessionFiles(dir, cwd, localId, undefined, 'attachments'); uploadResume = true; secretStore = true; }
      catch {
        console.error('Private upload storage unavailable; offering linked file previews only.');
        files = new SessionFiles(dir, cwd, localId, undefined, 'preview');
      }
    }
    if (kind === 'codex') {
      ledger.db.exec('CREATE TABLE IF NOT EXISTS codex_last_context(thread TEXT PRIMARY KEY, reading TEXT NOT NULL)');
      const put = ledger.db.prepare('INSERT OR REPLACE INTO codex_last_context VALUES (?,?)');
      saveContext = reading => {
        try { put.run(native.id, JSON.stringify(reading)); } catch { console.error('Could not retain the last Codex window reading.'); }
      };
      if (context) saveContext(context);
      else if (resume) {
        const previous = ledger.db.prepare('SELECT reading FROM codex_last_context WHERE thread=?').get(native.id);
        if (typeof previous?.reading === 'string') context = contextUsage.parse(JSON.parse(previous.reading));
      }
    }
    ledger.db.exec('CREATE TABLE IF NOT EXISTS native_usage(localId TEXT PRIMARY KEY, totals TEXT NOT NULL)');
    const save = ledger.db.prepare('INSERT OR REPLACE INTO native_usage VALUES (?,?)');
    saveUsage = totals => {
      try { save.run(localId, JSON.stringify(totals)); }
      catch { console.error('Could not persist native usage totals for resume.'); }
    };
    // A thread snapshot received during resume supersedes our last saved totals.
    if (usage) saveUsage(usage);
    else if (resume && kind !== 'claude') {
      const row = ledger.db.prepare('SELECT totals FROM native_usage WHERE localId=?').get(localId);
      if (typeof row?.totals === 'string') usage = sessionUsage.parse(JSON.parse(row.totals));
    }
    // Advertised from the start: a new conversation only becomes resumable after its first prompt, and a
    // reload waits until then instead of the bridge never offering one.
    const bridgeReload = !!bridge?.replace && 'resumable' in native;
    const navigator = share && 'navigation' in native ? native.navigation : undefined;
    // Rewinding restarts the bridge on the cut conversation, like a reload with a receipt.
    const rewinds = !!navigator && !!bridge?.replace;
    const unsettled = (id: string) => busy || starting || approval || queue.length || ledger.db.prepare("SELECT 1 FROM ledger WHERE runtime=? AND id<>? AND (outcome IS NULL OR outcome='uncertain') LIMIT 1").get(runtime, id);
    client = new AgentClient({
      // Follow-ups queue behind a compaction like behind any turn; steering waits for it to end.
      compactionHold: true, redirect: 'cancelTurn' in native, questionForms: share,
      ...(share && 'historyEntries' in native ? { history: (before: string | null, anchor?: { at: number; row: ContentRow }) => historyPage(before, anchor) } : {}),
      // Queued prompts and follow-ups go out together as one turn; steering never takes this path.
      executeHumanBatch: (frames: Command[]) => {
        const inputs: Input[] = [];
        for (const [i, frame] of frames.entries()) {
          if (frame.peer || frame.archiveLookup || (frame.control.kind !== 'prompt' && frame.control.kind !== 'follow_up') ||
              frame.seq !== frames[0].seq + i || frames.some((other, j) => i !== j && other.id === frame.id)) return Promise.resolve(frames.map(() => 'rejected_scope' as const));
          inputs.push({ id: frame.id, text: frame.control.text });
        }
        return ledger.executeHumanBatch(frames, runtime, localId, () => fitsHumanBatch(inputs.map(i => i.text)) ? enqueue(inputs, undefined, frames[0].seq) : Promise.resolve('rejected_scope'));
      },
      ...(rewinds ? { tree } : {}), branchSessions: !!navigator,
      agySkipRunning: 'skipToolApprovals' in native ? native.skipToolApprovals : undefined, agyNewSession: kind === 'agy' && !resume, bridgeReload, lifecycle: { end: true, detach: false, newSession: !!bridge?.replace, compact: 'compact' in native }, ...(navigation ? { navigation } : {}),
      ...(files ? { uploadResume, imageThumbnails:true, largeFileReads: true, largeFiles: true, files: (op, id) => !dead && !closing && connected && id === localId ? op.kind === 'thumbnail' ? files!.imageThumbnail(op.path,op.digest,op.version) : op.kind === 'secret' || op.kind === 'secrets' ? secrets.submit(op, files!) : files!.execute(op) : { error: 'denied' } } : {}),
      ...(share ? { goals: true, slashCommands: [{ name: 'goal', description: GOAL_COMMAND_DESCRIPTION, source: 'extension' as const }] } : {}),
      subagents: !!events.subagents && share, cancelTools: true, backgroundTools: kind === 'claude', config, runtime, piSourceFile: true, sourceArchive: kind !== 'vibe' || !!settings, exactSourceArchive: true, peers, messageChannels: peers, version: `starchoir-${kind}`, content: share, providerUsage: 'providerUsage' in native ? native.providerUsage : undefined, advancedControls: true, thinkingControls:!!settings, thinkingWhileBusy:!!settings?.whileBusy, modelWhileBusy:!!settings?.whileBusy, ...(settings ? {models:()=>({models:settings.models.map(id=>`${kind}/${id}`),omitted:0})} : {}), wakeups: true,
      summary: () => ({ localId, cwd, context, usage, ...(focus ? { focus } : {}), ...('backgroundTasks' in native && native.backgroundTasks ? { background: { jobs: native.backgroundTasks, subscriptions: 0, blocking: false } } : {}), ...(controls && 'appliedModel' in controls && typeof controls.appliedModel === 'string' ? { claudeResolvedModel: controls.appliedModel } : {}), providerIssue: issue, ...(attention ? { needsAttention: true } : {}), ...(share && client?.supportsGoals ? { goal: goals?.snapshot() } : {}), approvalModes: 'approvalModes' in native ? native.approvalModes : undefined, contextSettings: 'contextSettings' in native ? native.contextSettings : undefined, nativeQueue: true, ...('activeTurnId' in native ? { activeTurnId: native.activeTurnId } : {}), ...(settings?.mode?{harnessMode:settings.mode}:{}), ...(settings ? {thinkingLevels:settings.levels,thinking:settings.thinking||undefined} : {}), ...(settings?.current ? { model:`${kind}/${settings.current}`, models:settings.models.map(id=>`${kind}/${id}`).filter(key=>key.length<=192).slice(0,80) } : {}), name: name ?? `${kind}: ${basename(cwd)}`.slice(0, 256), state: approval || form || asks.waiting() ? 'waiting_for_user' : compacting ? 'compacting' : busy || starting ? 'working' : 'idle', pending: queue.length > 0, ...(process.env.STARCHOIR_LAUNCH_ID ? { launchId: process.env.STARCHOIR_LAUNCH_ID } : {}) }),
      status: status => { if (status === 'revoked') native.close(); },
      ...(acp && share ? { restore: () => [...rows.values()].map(row => ({ row, at: timestamps.get(row.id), ...(historyIds.has(row.id) ? { history: true as const } : {}) })) } : {}),
      capture: (capturing, _lazy, restoring) => {
        connected = capturing;
        if (!capturing) { connectionEpoch++; discardQueue(); if (!dead && 'cancelPermissions' in native) native.cancelPermissions('dashboard disconnected'); cancelApprovals('dashboard disconnected'); return; }
        if (form || asks.head || escalation) showForm();
        if (!restoring) for (const row of rows.values()) client?.content(row, { history: historyIds.has(row.id), at: timestamps.get(row.id) });
        if (todos) client?.todos(todos);
        if (events.subagents) client?.subagents(agents);
      },
      toolDetails: id => toolDetails.get(id),
      messagePage: ({rowId, version, offset}) => (approvals.find(a => a.request.id === rowId)?.input ?? (asks.head?.request.id === rowId ? asks.head.input : undefined) ?? (escalation?.request.id === rowId ? escalation.input : undefined) ?? (form && form !== 'unsupported' && form.id === rowId ? formInput : bodies.get(rowId)))?.page(version, offset) ?? historyBodyPage(rowId, version, offset),
      receipts: commands => ledger.receipts(runtime, commands),
      answer: (a: QuestionResponse) => { if (asks.head?.request.id === a.id) { asks.head.answer(a); return; } if (!approval && !asks.head && escalation?.request.id === a.id) { escalation.answer(a); return; }
        if (form && form !== 'unsupported' && form.id === a.id && !approval && 'answerQuestion' in native) { native.answerQuestion(a); return; }
        if (approval?.request.id !== a.id) return; const index=!a.cancelled && a.answers.length===1 && a.answers[0].questionIndex===0 && a.answers[0].selected.length===1 && !a.answers[0].custom && !a.answers[0].notes && !a.globalNote ? a.answers[0].selected[0] : 0; decide(index===2 && approval.persistentLabel ? 'always' : index===1, a.cancelled ? 'operator cancelled' : a.answers[0]?.selected?.[0] === 0 ? 'operator selected Deny' : 'no valid confirmation'); },
      execute: frame => ledger.executeAsync(frame, runtime, localId, async () => {
        if (dead) return 'uncertain';
        // A forced end stops the harness whatever it is doing, including another lifecycle change.
        const force = !frame.peer && frame.control.kind === 'end' && !!frame.control.force;
        // A forced reload goes ahead mid-turn too, but not while another lifecycle change is underway.
        const forceReload = !frame.peer && frame.control.kind === 'reload' && !!frame.control.force;
        if (!force && (closing || !forceReload && (changingPolicy || redirecting))) return 'rejected_busy';
        if (!frame.peer && (frame.control.kind === 'end' || bridgeReload && frame.control.kind === 'reload' || bridge?.replace && frame.control.kind === 'new_session')) {
          const unsaved = 'resumable' in native && !native.resumable;
          // A forced reload of a conversation that was never saved has nothing to resume: it starts fresh in its place.
          const reload = frame.control.kind === 'reload' && !(forceReload && unsaved && !resume), fresh = frame.control.kind === 'new_session' || forceReload && !reload;
          // A reload restarts the harness; Claude Code's background commands would stop and resurface as unfinished.
          if (!force && !forceReload && (unsettled(frame.id) || reload && ('backgroundTasks' in native && native.backgroundTasks > 0 || unsaved))) return 'rejected_busy';
          closing = true;
          // Record invocation and let AgentClient write its receipt before closing the pipe.
          setImmediate(async () => {
            try {
              if (dead) return;
              native.close();
              if ('exited' in native) await native.exited;
              // execve keeps our PID (and session lock) until the exact replacement takes over.
              if (reload) bridge!.replace!(config.machine, native.id, name);
              // A fresh session leaves the old one unlocked and resumable.
              if (fresh) { unlock?.(); unlock = undefined; bridge!.replace!(config.machine, '', name, { command: frame.id, source: localId }); }
            } catch { console.error('Native bridge reload failed. Check this host before resuming.'); process.exitCode = 1; }
            finally { unlock?.(); }
          });
          return 'invoked';
        }
        if (!frame.peer && frame.control.kind === 'navigate') {
          const { target, leaf } = frame.control, nodes = conversation();
          // A refused rewind says why in the session instead of failing silently.
          const refuse = (reason: string) => { events.notice?.(`Rewind not done: ${reason}`); return 'rejected_scope' as const; };
          if (!rewinds) return refuse('this bridge cannot restart on a cut conversation. Reload it, then try again.');
          if (unsettled(frame.id) || form || asks.head) return 'rejected_busy';
          if (leaf !== (nodes.at(-1)?.id ?? null)) return refuse('the conversation changed since the history was loaded. Try again.');
          if (target === leaf) return refuse('that is already the latest message.');
          if (!nodes.some(node => node.id === target)) return refuse('that message is no longer in the shared history.');
          closing = true;
          try { const result = await navigator!.rewind(target); if (result !== true) { closing = false; return refuse(typeof result === 'string' ? result : `${kind} declined it.`); } }
          catch { closing = false; native.close(); return 'uncertain'; }
          setImmediate(async () => {
            try {
              if (dead) return;
              native.close();
              if ('exited' in native) await native.exited;
              bridge!.replace!(config.machine, native.id, name, { command: frame.id, source: localId });
            } catch { console.error('Native bridge restart after rewind failed. Check this host before resuming.'); process.exitCode = 1; }
            finally { unlock?.(); }
          });
          return 'invoked';
        }
        if (!frame.peer && frame.control.kind === 'branch_session') {
          const { target, tmuxName } = frame.control, nodes = conversation(), entry = target ?? nodes.at(-1)?.id;
          if (!navigator || !tmuxName.endsWith(frame.id) || !entry || !nodes.some(node => node.id === entry)) return 'rejected_scope';
          const branch = await navigator.branch(entry);
          if (!branch) return 'rejected_scope';
          // The branch keeps the conversation's approval policy and is named like Pi's branches.
          const title = sessionName.parse(`${name ?? `${kind}: ${basename(cwd)}`} (branch)`.slice(0, 120));
          ledger.db.prepare('INSERT OR REPLACE INTO native_titles VALUES (?,?,?)').run(kind, branch.id, title);
          if ('origin' in branch) ledger.db.prepare('INSERT OR REPLACE INTO native_forks VALUES (?,?,?,?)').run(kind, branch.id, branch.origin.source, branch.origin.at);
          const mode = policies.read(native.id);
          if (mode) policies.write(branch.id, mode);
          process.env[`STARCHOIR_${kind.toUpperCase()}_BIN`] ||= executable;
          await launchPi(cwd, tmuxName, { harness: kind, localId: `${kind}:${branch.id}`, launchId: frame.id, sessionName: title, tmuxExecutable: process.env.STARCHOIR_TMUX_EXECUTABLE });
          return 'invoked';
        }
        if (frame.peer) {
          const p = frame.peer;
          if (!peers || p.id !== frame.id || p.recipient.machine !== config.machine || p.recipient.runtime !== runtime || p.recipient.localId !== localId || p.recipient.session !== sessionKey(config.machine, runtime, localId) || frame.control.kind !== 'follow_up') return 'rejected_scope';
          return prompt(frame.id, frame.control.text, { source: 'coordinator', origin: 'agent', relationship: 'peer', trust: 'authenticated', id: p.id, threadId: p.threadId, replyTo: p.replyTo, sender: { id: p.sender.session, name: p.sender.name }, recipient: p.recipient.session, ...(p.operator ? { operator: p.operator } : {}), ...(p.thread ? { thread: p.thread } : {}) });
        }
        if (frame.control.kind === 'source_archive') {
          if (kind === 'claude' && !frame.archiveLookup) return 'rejected_scope';
          if (busy || starting || queue.length) return 'rejected_busy';
          const { source, instruction, recent } = frame.control;
          releaseSnapshot();
          const tail = vibeHandoff(source, instruction, recent);
          if (tail) return prompt(frame.id, tail);
          const result = resolveHostArchive(source, cwd, frame.archiveLookup?.piSource, archiveTools);
          if ('error' in result) return frame.archiveLookup ? result.error : 'rejected_archive';
          if (frame.expiresAt < Date.now()) {
            result.archive.dispose();
            return 'rejected_expired';
          }
          archive = result.archive;
          return prompt(frame.id, archivePointer(source, archive, instruction, archiveTools, kind, recent));
        }
        if (frame.control.kind === 'compact') {
          if (!('compact' in native)) return 'rejected_scope';
          if (busy || starting || queue.length || approval || form) return 'rejected_busy';
          busy = true; compacting = true; intercom?.presence(true); client?.refresh();
          try { await native.compact(); return 'invoked'; }
          catch { native.close(); return 'uncertain'; }
        }
        if (frame.control.kind === 'clear_attention') { setAttention(false); return 'invoked'; }
        if (frame.control.kind === 'slash') {
          const [command, ...args] = frame.control.text.slice(1).split(' ');
          if (command !== 'goal' || !goals || !share) return 'rejected_scope';
          if (busy || starting || queue.length || approval || form || asks.waiting()) return 'rejected_busy';
          const result = goals.command(args.join(' '));
          if ('warning' in result || !result.start) { notice('warning' in result ? result.warning : result.message); return 'invoked'; }
          return enqueue([{ id: frame.id, text: result.message }], undefined, undefined, true);
        }
        if (frame.control.kind === 'rename') { ledger.db.prepare('INSERT OR REPLACE INTO native_titles VALUES (?,?,?)').run(kind,native.id,frame.control.name); name=frame.control.name; client?.refresh(); return 'invoked'; }
        if (frame.control.kind === 'approval_mode') {
          if (kind === 'codex' && (busy || starting || queue.length || approval)) return 'rejected_busy';
          if (!('setApprovalMode' in native)) return 'rejected_scope';
          changingPolicy = true;
          try { return await native.setApprovalMode(frame.control.mode) ? 'invoked' : 'rejected_scope'; }
          catch { native.close(); return 'uncertain'; }
          finally { changingPolicy = false; client?.refresh(); void drain(); }
        }
        if (frame.control.kind === 'context_budget') {
          if (!('stageBudget' in native) || !native.stageBudget(frame.control.model, frame.control.tokens)) return 'rejected_model';
          client?.refresh(); return 'invoked';
        }
        if (frame.control.kind === 'thinking' || frame.control.kind === 'model') {
          if (!settings?.whileBusy && (busy || starting || queue.length || approval || form)) return 'rejected_busy';
          if (!settings) return 'rejected_model';
          changingPolicy = true;
          try {
            const c = frame.control;
            const applied = c.kind === 'thinking' ? await settings.setThinking(c.level) : c.provider === kind && await settings.select(c.modelId);
            if (kind === 'claude' && c.kind === 'model' && applied) context = undefined;
            return applied ? 'invoked' : 'rejected_model';
          } finally { changingPolicy = false; client?.refresh(); void drain(); }
        }
        if (frame.control.kind === 'redirect') {
          if (!('cancelTurn' in native) || !busy || starting || approval || form || !client?.isConnected || native.activeTurnId !== frame.control.expectedTurnId) return 'rejected_scope';
          const epoch = connectionEpoch;
          redirecting = true; // settled() must not start an older queue entry in the cancellation gap.
          let timer: NodeJS.Timeout | undefined;
          try {
            await Promise.race([native.cancelTurn(frame.control.expectedTurnId), new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(Error('Cancellation unconfirmed')), Math.max(0, frame.expiresAt - Date.now()));
            })]);
            if (busy || dead || closing || !client.isConnected || connectionEpoch !== epoch || Date.now() > frame.expiresAt) throw Error('Redirect expired');
            const input = { id: frame.id, text: frame.control.text };
            return new Promise<Outcome>(finish => queue.unshift({ inputs: [input], finish }));
          } catch { discardQueue(); return 'uncertain'; }
          finally { clearTimeout(timer); redirecting = false; void drain(); client.refresh(); }
        }
        if (frame.control.kind === 'cancel_tools') {
          // Like Pi: interrupt the turn, then start the next one with a note so the agent continues from the partial results.
          if (!busy || starting) return 'rejected_busy';
          cancelApprovals('tools cancelled'); asks.endTurn();
          if (await native.abort() === false) return 'rejected_scope';
          queue.unshift({ inputs: [{ id: randomUUID(), text: 'The user cancelled the running tools. Continue with the interrupted results and any queued instructions.' }], custom: true, finish() {} });
          client?.refresh(); void drain(); return 'invoked';
        }
        if (frame.control.kind === 'background_tool') {
          const key = runningTools.get(frame.control.tool);
          if (!('background' in native) || !key) return 'rejected_scope';
          return await native.background(key) ? 'invoked' : 'rejected_scope';
        }
        if (frame.control.kind === 'abort') { if (!busy) return 'rejected_scope'; cancelApprovals('turn aborted'); asks.endTurn(); return await native.abort() === false ? 'rejected_scope' : 'invoked'; }
        if (frame.control.kind === 'steer') {
          const { text, expectedTurnId } = frame.control;
          if (!('steer' in native) || !expectedTurnId) return 'rejected_scope';
          if (compacting) return 'rejected_busy';
          const outcome = await native.steer(text, expectedTurnId);
          if (outcome === 'invoked') publishInput(frame.id, text);
          return outcome;
        }
        if (frame.control.kind !== 'prompt' && frame.control.kind !== 'follow_up') return 'rejected_scope';
        return enqueue([{ id: frame.id, text: frame.control.text }], undefined, frame.seq);
      }),
    });
    if (dead) throw Error('Harness disconnected');
    client.start();
    // A restart cut the last turn short: have the agent act on what it never answered, once, as the next turn.
    if ('interrupted' in native && native.interrupted) {
      notice('This session restarted before it answered the last message; asking it to pick that up now.');
      void enqueue([{ id: randomUUID(), text: 'This session was restarted before you acted on the message above (a background task result or my message). Act on it now, as you would have without the restart.' }], undefined, undefined, true);
    }
    if (socketPath) {
      try { intercom = connectIntercom(socketPath, cwd, settings?.current || kind, runtime, localId, (text, p) => prompt(randomUUID(), text, p)); }
      catch { console.error('Native Intercom unavailable. Check private broker socket and Intercom config.'); }
    }
    // The coordinator marks a snapshot stale after 15 seconds without a refresh.
    if (events.subagents && share) setInterval(() => { if (connected && !dead) client?.subagents(agents); }, 5000).unref();
    process.once('SIGTERM', native.close); process.once('SIGINT', native.close);
  } catch (error) { native.close(); unlock?.(); throw error; }
}
