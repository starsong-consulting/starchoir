import { createReadStream } from 'node:fs';
import { access, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { injectedAttachment, injectedSystem, injectedUser, type Injected } from './claude-injected.ts';
import { ClaudeTaskTracker } from './native-tasks.ts';
import { parsePeerInput, type MessageProvenance } from '../protocol/src/messages.ts';
import type { TodoTask } from '../protocol/src/index.ts';

/** Claude Code adds a zero-token "No response requested." when a resumed conversation ends with an unanswered message. */
export const UNANSWERED = 'Not answered: Claude stopped before replying to the message above. Send it again if you still need an answer.';
/** `injected` marks a row Claude Code added itself (role custom): shown with its provenance, never a prompt or a rewind point. */
/** `peer` is a Starchoir peer message the host gave Claude Code as this prompt: still a prompt, but displayed as that message. */
export type HistoryEntry = { role: 'user' | 'assistant' | 'custom'; text: string; uuid?: string; parent?: string; at?: number; injected?: Injected; peer?: { text: string; provenance: MessageProvenance } };

function text(content: unknown) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n');
}

const configRoot = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');

// Claude Code stores each conversation at <config>/projects/<cwd slug>/<id>.jsonl.
export async function claudeTranscriptFile(id: string, configDir = configRoot()) {
  const projects = join(configDir, 'projects');
  for (const dir of await readdir(projects).catch(() => [] as string[])) {
    const file = join(projects, dir, `${id}.jsonl`);
    if (await access(file).then(() => true, () => false)) return file;
  }
  return undefined;
}

// The transcript is a tree linked by parentUuid; a rewind starts a new branch and records the
// kept leaf. Only the chain ending at the current leaf (or at `leaf`, for a fork point) is the
// conversation. Top-level user and assistant text is displayable history, and so is what Claude Code
// injected with a known sender or purpose. Tool results, sidechains (subagents) and other meta rows stay out.
export async function claudeChain(id: string, configDir = configRoot(), leaf?: string) {
  const file = await claudeTranscriptFile(id, configDir);
  if (!file) return { entries: [] as HistoryEntry[], leaf: undefined, todos: undefined as TodoTask[] | undefined };
  const rows: Record<string, any>[] = [], parents = new Map<string, string | undefined>();
  let current: string | undefined;
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (!row || typeof row !== 'object' || row.isSidechain) continue;
    if (row.type === 'last-prompt' && (row.rewound === true || row.explicit === true) && typeof row.leafUuid === 'string') current = row.leafUuid;
    if (typeof row.uuid !== 'string') { rows.push(row); continue; }
    const parent = row.parentUuid ?? row.logicalParentUuid;
    parents.set(row.uuid, typeof parent === 'string' ? parent : undefined); current = row.uuid; rows.push(row);
  }
  leaf ??= current;
  const chain = new Set<string>();
  for (let uuid = leaf; uuid && !chain.has(uuid); uuid = parents.get(uuid)) chain.add(uuid);
  const entries: HistoryEntry[] = [];
  const tracker = new ClaudeTaskTracker();
  for (const row of rows) {
    if (typeof row.uuid === 'string' && !chain.has(row.uuid)) continue;
    const at = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN;
    const identity = { ...(typeof row.uuid === 'string' ? { uuid: row.uuid } : {}), ...(typeof row.parentUuid === 'string' ? { parent: row.parentUuid } : {}), ...(Number.isFinite(at) ? { at } : {}) };
    const injected = row.type === 'user' ? injectedUser(row) : row.type === 'system' ? injectedSystem(row) : row.type === 'attachment' ? injectedAttachment(row) : undefined;
    if (injected) { entries.push({ role: 'custom', ...injected, ...identity }); continue; }
    if ((row.type !== 'user' && row.type !== 'assistant') || row.isMeta) continue;
    if (row.type === 'assistant' && Array.isArray(row.message?.content)) {
      for (const block of row.message.content) {
        if (block?.type === 'tool_use' && typeof block.name === 'string' && block.input && typeof block.input === 'object') {
          tracker.apply(block.name, block.input as Record<string, unknown>);
        }
      }
    }
    const raw = text(row.message?.content).trim();
    const value = row.type === 'assistant' && row.message?.model === '<synthetic>' && raw === 'No response requested.' ? UNANSWERED : raw;
    const peer = row.type === 'user' ? parsePeerInput(value) : undefined;
    if (value) entries.push({ role: row.type, text: value, ...(peer ? { peer } : {}), ...identity });
  }
  return { entries, leaf: chain.size ? leaf : undefined, todos: tracker.snapshot() };
}

export async function claudeTranscript(id: string, configDir = configRoot()): Promise<HistoryEntry[]> {
  return (await claudeChain(id, configDir)).entries;
}
