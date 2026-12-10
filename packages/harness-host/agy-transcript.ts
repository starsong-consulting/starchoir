import { closeSync, fstatSync, openSync, readSync, watch, type FSWatcher } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { displayJson } from './approval-text.ts';
import { nativeSessionId } from '../protocol/src/native-harness.ts';

/** One line of Antigravity's own step log. */
export interface AgyStep { index: number; source: string; type: string; status: string; content: string; tools: { name: string; input: string }[] }

export function agyTranscriptPath(session: string, home = join(homedir(), '.gemini', 'antigravity-cli')) {
  return join(home, 'brain', nativeSessionId.parse(session), '.system_generated', 'logs', 'transcript.jsonl');
}

const MAX_READ = 32 * 1024 * 1024, MAX_TEXT = 256 * 1024;
function parseStep(line: string): AgyStep | undefined {
  let value: any;
  try { value = JSON.parse(line); } catch { return; }
  if (!value || typeof value !== 'object' || !Number.isSafeInteger(value.step_index) || typeof value.type !== 'string') return;
  const tools = (Array.isArray(value.tool_calls) ? value.tool_calls : []).slice(0, 32).map((call: any) => ({
    name: typeof call?.name === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(call.name) ? call.name : 'tool',
    input: call?.args === undefined ? '' : displayJson(call.args).slice(0, MAX_TEXT),
  }));
  return { index: value.step_index, source: String(value.source ?? ''), type: value.type, status: String(value.status ?? ''),
    content: typeof value.content === 'string' ? value.content.slice(0, MAX_TEXT) : '', tools };
}

/** What a harness-injected system message says started the turn. */
export function agyTrigger(content: string, label = 'Antigravity') {
  const task = /\bsender=\S{0,200}?\/(task-\d{1,12})\b/.exec(content)?.[1];
  if (!task) return `${label} started a turn on its own.`;
  const body = /\bcontent=([\s\S]*)/.exec(content)?.[1] ?? '';
  if (/^Task id "[^"]{0,300}" finished\b/.test(body)) return `${label} continued after background task ${task} finished.`;
  if (/^Task id "[^"]{0,300}" was canceled\b/.test(body)) return `${label} continued after background task ${task} was canceled.`;
  if (/^Background command is still running\b/.test(body)) return `${label} checked on background task ${task}.`;
  return `${label} ran scheduled task ${task}.`;
}

/**
 * Follows the step log from its current end. Steps are reported once, in order, keyed by their index, so a
 * rewritten or replaced file is read again from the start without repeating steps.
 */
export function tailAgyTranscript(path: string, onStep: (step: AgyStep) => void, debounceMs = 250) {
  let offset = 0, inode: number | undefined, last = -1, watcher: FSWatcher | undefined, timer: ReturnType<typeof setTimeout> | undefined, closed = false;
  function scan(report: boolean) {
    let fd: number;
    try { fd = openSync(path, 'r'); } catch { return; }
    try {
      const stat = fstatSync(fd);
      if (inode !== undefined && (stat.ino !== inode || stat.size < offset)) offset = 0;
      inode = stat.ino;
      if (stat.size <= offset) return;
      // Skipping ahead may land inside a line; that fragment fails to parse and is dropped.
      const start = Math.max(offset, stat.size - MAX_READ), buffer = Buffer.allocUnsafe(stat.size - start);
      let read = 0;
      while (read < buffer.length) { const n = readSync(fd, buffer, read, buffer.length - read, start + read); if (!n) break; read += n; }
      const end = buffer.subarray(0, read).lastIndexOf(10);
      if (end < 0) { if (read >= MAX_READ) offset = start + read; return; }
      offset = start + end + 1;
      for (const line of buffer.toString('utf8', 0, end).split('\n')) {
        const step = line.trim() ? parseStep(line) : undefined;
        if (!step || step.index <= last) continue;
        last = step.index;
        if (report) { try { onStep(step); } catch { /* One bad step must not stop the log. */ } }
      }
    } catch { /* The file changed underneath the read; the next change event retries. */ }
    finally { closeSync(fd); }
  }
  function attach() {
    if (watcher || closed) return;
    try {
      // The directory outlives a replaced file, and exists only after the conversation's first turn.
      watcher = watch(dirname(path), { persistent: false }, (_event, name) => {
        if (name && name !== basename(path)) return;
        clearTimeout(timer); timer = setTimeout(() => scan(true), debounceMs);
      });
      watcher.on('error', () => { watcher?.close(); watcher = undefined; });
    } catch { watcher = undefined; }
  }
  scan(false); attach();
  return {
    /** Reports anything already written, without waiting for the change event. */
    read() { clearTimeout(timer); if (!closed) scan(true); },
    attach,
    close() { closed = true; clearTimeout(timer); watcher?.close(); watcher = undefined; },
  };
}
