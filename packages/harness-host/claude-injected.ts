import type { MessageProvenance } from '../protocol/src/messages.ts';

// Claude Code puts rows into a conversation by itself: subagent reports and messages, messages from other
// local sessions, background task notices and its own system notices. The model already reads them; these
// helpers turn a transcript row or the matching stream frame into a display row. Nothing here is operator input.
export type Injected = { kind: NonNullable<MessageProvenance['kind']>; sender: { id: string; name: string }; severity?: 'warning';
  /** Identity shared by the stream frame and the transcript row when their uuids differ. */ key?: string };
export type InjectedRow = { text: string; injected: Injected };
type Row = Record<string, any>;

const line = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max) : '';
function flat(content: unknown) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n');
}
const FRAME = /^\s*(?:<system-reminder[^>]*>\s*)?Another Claude session sent a message[^\n]*\n<(agent-message|cross-session-message)\b([^>]*)>\n?([\s\S]*?)\n?<\/\1>/;
const HANDBACK = /^\[Subagent hand-back\][^\n]*\n/;
const TASK = /^\s*<task-notification>/;

function peer(origin: Row, content: string): InjectedRow | undefined {
  const framed = FRAME.exec(content);
  const session = framed ? framed[1] === 'cross-session-message' : typeof origin.senderTaskId !== 'string';
  const report = !session && origin.handback === true;
  let text = report && typeof origin.handbackReportText === 'string' && origin.handbackReportText.trim() ? origin.handbackReportText
    : typeof origin.body === 'string' && origin.body.trim() ? origin.body : framed?.[3] ?? content;
  // The hand-back preamble ends its one line with "The report follows:"; the harness indents the report by two spaces.
  if (report && HANDBACK.test(text)) text = text.replace(HANDBACK, '').replace(/^ {2}/gm, '');
  text = text.trim();
  if (!text) return;
  const id = line(origin.from, 400) || 'unknown';
  const named = line(origin.name, 100) || line(/\bfrom-name="([^"]*)"/.exec(framed?.[2] ?? '')?.[1], 100);
  const name = session ? named || id.slice(0, 120) : named ? `${named} (${id.slice(0, 8)})` : id.slice(0, 120);
  return { text, injected: { kind: session ? 'session-message' : report ? 'subagent-report' : 'subagent-message', sender: { id, name } } };
}

/** A user row Claude Code wrote itself, as a transcript row or a stream-json frame; undefined for anything else. */
export function injectedUser(row: Row): InjectedRow | undefined {
  const origin = row.origin && typeof row.origin === 'object' ? row.origin as Row : undefined, content = flat(row.message?.content);
  if (origin?.kind === 'peer') return peer(origin, content);
  if (origin?.kind === 'task-notification' || !origin && !row.isMeta && TASK.test(content)) {
    if (!TASK.test(content)) return;
    const task = line(/<task-id>([\s\S]*?)<\/task-id>/.exec(content)?.[1], 200), run = line(origin?.runId, 100);
    return { text: content.trim(), injected: { kind: 'task-notification', sender: { id: task ? `task:${task}` : 'claude-code:tasks', name: 'Background tasks' }, ...(run ? { key: `task-run:${run}` } : {}) } };
  }
}

/** A message another session sent while a turn ran: the transcript keeps it as a queued-command attachment. */
export function injectedAttachment(row: Row): InjectedRow | undefined {
  const a = row.attachment;
  if (!a || a.type !== 'queued_command' || a.origin?.kind !== 'peer' || typeof a.prompt !== 'string') return;
  return peer(a.origin, `Another Claude session sent a message:\n${a.prompt}`);
}

/** The task notice Claude Code streams as a system frame, in the shape its transcript row has. */
export function taskNotice(frame: Row): InjectedRow | undefined {
  const task = line(frame.task_id, 200);
  if (!task || frame.skip_transcript === true) return;
  const field = (name: string, value: unknown) => typeof value === 'string' && value.trim() ? `<${name}>${value.trim()}</${name}>\n` : '';
  const result = Array.isArray(frame.result?.content) ? flat(frame.result.content) : typeof frame.result === 'string' ? frame.result : '';
  const text = `<task-notification>\n${field('task-id', task)}${field('tool-use-id', frame.tool_use_id)}${field('output-file', frame.output_file)}${field('status', frame.status)}${field('summary', frame.summary)}${field('result', result)}</task-notification>`;
  const run = line(frame.run_id, 100);
  return { text, injected: { kind: 'task-notification', sender: { id: `task:${task}`, name: 'Background tasks' }, ...(run ? { key: `task-run:${run}` } : {}) } };
}

const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.round(value).toLocaleString('en-US') : undefined;
const tags = (text: string) => text.replace(/<command-message>[\s\S]*?<\/command-message>\s*/g, '').replace(/<\/?(?:local-command-(?:stdout|stderr|caveat)|command-(?:name|args|stdout|stderr))>/g, '').trim();
/** A Claude Code system notice worth showing; hook summaries, turn timings and transcript-only lines are not. */
export function injectedSystem(row: Row): InjectedRow | undefined {
  if (row.type !== 'system' || typeof row.subtype !== 'string') return;
  const content = typeof row.content === 'string' ? row.content.trim() : '';
  const notice = (name: string, text: string, kind: Injected['kind'] = 'notice'): InjectedRow | undefined =>
    text ? { text, injected: { kind, sender: { id: `claude-code:${row.subtype}`, name }, ...(kind === 'model-fallback' || row.level === 'warning' ? { severity: 'warning' as const } : {}) } } : undefined;
  switch (row.subtype) {
    case 'model_refusal_fallback': case 'model_fallback': {
      const from = line(row.originalModel ?? row.original_model, 80), to = line(row.fallbackModel ?? row.fallback_model, 80);
      const models = from && to && !(content.includes(from) && content.includes(to)) ? `Model: ${from} to ${to}.` : '';
      const lead = content || (row.subtype === 'model_refusal_fallback' ? 'Claude Code switched models because a safeguard declined the request.' : 'Claude Code switched to its fallback model.');
      return notice('Model switched', models ? `${lead}\n\n${models}` : lead, 'model-fallback');
    }
    case 'informational': return row.level === 'info' ? undefined : notice('Claude Code notice', content);
    case 'away_summary': return notice('Recap', content);
    case 'local_command': case 'local_command_output': return notice('Command output', tags(content));
    case 'compact_boundary': {
      const meta = row.compactMetadata ?? row.compact_metadata ?? {};
      const before = number(meta.preTokens ?? meta.pre_tokens), after = number(meta.postTokens ?? meta.post_tokens);
      const trigger = meta.trigger === 'auto' ? 'automatically' : meta.trigger === 'manual' ? 'on request' : '';
      return notice('Conversation compacted', `Earlier messages were summarized${trigger ? ` ${trigger}` : ''}${before && after ? `, from ${before} to ${after} tokens` : before ? `, from ${before} tokens` : ''}.`);
    }
  }
}

export function injectedProvenance(injected: Injected): MessageProvenance {
  const agent = injected.kind === 'subagent-report' || injected.kind === 'subagent-message', session = injected.kind === 'session-message';
  return { source: 'harness', kind: injected.kind, origin: agent || session ? 'agent' : 'event', ...(agent ? { relationship: 'worker' as const } : session ? { relationship: 'peer' as const } : {}),
    trust: 'local-extension', sender: injected.sender, ...(injected.severity ? { severity: injected.severity } : {}) };
}
