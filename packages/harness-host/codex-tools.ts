type Change = { path?: string; kind?: { type?: string; move_path?: string | null }; diff?: string };
export interface CodexTool { name: string; input: string; output: string; details: string; preview: string; durationMs?: number }
const json = (value: unknown) => value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
const line = (value: string) => value.split(/\r?\n/, 1)[0].replace(/\s+/g, ' ').trim().slice(0, 160);
const label = (value: string) => value.replace(/[^A-Za-z0-9_.:-]+/g, '_').slice(0, 64) || 'tool';
const relative = (path: unknown, cwd: string) => typeof path !== 'string' ? '' : path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path;
const contentText = (items: unknown) => Array.isArray(items) ? items.map((c: { type?: string; text?: unknown }) => typeof c?.text === 'string' ? c.text : c?.type === 'inputImage' || c?.type === 'image' ? '[image]' : json(c)).join('\n') : '';
const TAIL = 20_000;
// Codex runs commands through a login shell (`/bin/bash -lc '<command>'`). Unwrap a single quoted
// argument; anything else stays the raw command line.
export function unwrapShell(command: string) {
  const match = /^\S*?\b(?:ba|z)?sh -l?c (?:'((?:[^']|'\\''|'"'"')*)'|"((?:[^"\\]|\\.)*)")$/.exec(command);
  if (!match) return command;
  return match[1] !== undefined ? match[1].replaceAll(`'\\''`, "'").replaceAll(`'"'"'`, "'") : match[2].replace(/\\(["\\$`])/g, '$1');
}
// Codex reports an added or deleted file with its plain content as the diff; prefix it so it renders as one.
function changeDiff(change: Change, cwd: string) {
  const kind = change.kind?.type ?? 'change', diff = (change.diff ?? '').replace(/\n$/, '');
  const body = kind === 'add' || kind === 'delete' ? diff.split('\n').map(l => `${kind === 'add' ? '+' : '-'}${l}`).join('\n') : diff;
  return `${kind} ${relative(change.path, cwd)}${change.kind?.move_path ? ` -> ${relative(change.kind.move_path, cwd)}` : ''}\n${body}`;
}
/** A Codex thread item as a tool row; undefined for items that are not tool calls. */
export function codexTool(item: Record<string, any>, cwd: string, streamed = ''): CodexTool | undefined {
  const durationMs = typeof item.durationMs === 'number' && item.type !== 'sleep' ? item.durationMs : typeof item.completedAtMs === 'number' && typeof item.startedAtMs === 'number' ? item.completedAtMs - item.startedAtMs : undefined;
  const base = { details: '', durationMs };
  switch (item.type) {
    case 'commandExecution': {
      const command = unwrapShell(String(item.command ?? '')), output = String(item.aggregatedOutput ?? streamed);
      return { ...base, name: 'bash', input: json({ command, ...(item.cwd && item.cwd !== cwd ? { cwd: item.cwd } : {}) }), output: output.length > TAIL ? `…${output.slice(-TAIL)}` : output, details: item.exitCode == null ? '' : json({ exitCode: item.exitCode }), preview: line(command) };
    }
    case 'fileChange': {
      const changes: Change[] = Array.isArray(item.changes) ? item.changes : [];
      const files = changes.map(c => ({ path: relative(c.path, cwd), kind: c.kind?.type ?? 'change', ...(c.kind?.move_path ? { movedTo: relative(c.kind.move_path, cwd) } : {}) }));
      return { ...base, name: 'edit', input: json({ files }), output: changes.length ? json({ diff: changes.map(c => changeDiff(c, cwd)).join('\n\n') }) : '', preview: line(files.map(f => f.path).join(', ')) };
    }
    case 'mcpToolCall': return { ...base, name: label(`${item.server}.${item.tool}`), input: json(item.arguments), output: item.error ? String(item.error.message ?? json(item.error)) : contentText(item.result?.content), details: json(item.result?.structuredContent), preview: '' };
    case 'dynamicToolCall': return { ...base, name: label(item.namespace ? `${item.namespace}.${item.tool}` : String(item.tool)), input: json(item.arguments), output: contentText(item.contentItems), preview: '' };
    case 'webSearch': {
      const action = item.action ?? {}, query = item.query || action.query || '';
      return { ...base, name: 'web_search', input: json({ ...(query ? { query } : {}), ...(action.queries?.length > 1 ? { queries: action.queries } : {}), ...(action.url ? { url: action.url } : {}), ...(action.pattern ? { pattern: action.pattern } : {}) }), output: json(Array.isArray(item.results) ? item.results.map((r: Record<string, unknown>) => r?.url ? { title: r.title, url: r.url, snippet: r.snippet } : r) : item.results), preview: line(query || action.url || '') };
    }
    case 'imageView': return { ...base, name: 'view_image', input: json({ path: relative(item.path, cwd) }), output: '', preview: line(relative(item.path, cwd)) };
    case 'imageGeneration': return { ...base, name: 'image_generation', input: json({ prompt: item.revisedPrompt ?? undefined }), output: String(item.savedPath ?? ''), details: json(item.failure), preview: line(item.revisedPrompt ?? '') };
    case 'collabAgentToolCall': return { ...base, name: 'subagent', input: json({ action: item.tool, prompt: item.prompt ?? undefined, model: item.model ?? undefined, agents: item.receiverThreadIds?.length ? item.receiverThreadIds : undefined }), output: item.agentsStates && Object.keys(item.agentsStates).length ? json(item.agentsStates) : '', preview: line(`${item.tool}${item.prompt ? `: ${item.prompt}` : ''}`) };
    case 'sleep': return { ...base, name: 'sleep', input: json({ durationMs: item.durationMs }), output: '', preview: `${Math.round((item.durationMs ?? 0) / 1000)}s` };
  }
  return undefined;
}
