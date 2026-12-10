// Claude Code reports background task outcomes as user turns carrying <task-notification> blocks,
// sometimes inside a <system-reminder>. They are harness notices, not operator input.
export interface TaskNotification { id?: string; tool?: string; status?: string; summary: string; note?: string; output?: string; result?: string }
const block = /<task-notification>([\s\S]*?)<\/task-notification>/g;
const field = (body: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(body)?.[1].trim() || undefined;

/** The notifications in a message and whatever text remains around them; undefined when there are none. */
export function parseTaskNotifications(text: string): { notifications: TaskNotification[]; rest: string } | undefined {
  const notifications: TaskNotification[] = [];
  const rest = text.replace(block, (_, body: string) => {
    notifications.push({ id: field(body, 'task-id'), tool: field(body, 'tool-use-id'), status: field(body, 'status'), summary: field(body, 'summary') ?? 'Background task update', note: field(body, 'note'), output: field(body, 'output-file'), result: field(body, 'result') });
    return '';
  }).replace(/<\/?system-reminder>/g, '').trim();
  return notifications.length ? { notifications, rest } : undefined;
}

/** Claude Code's cross-session messaging notices, e.g. a message held by a session in another permission mode. */
export function parseSessionNotice(text: string): { kind: 'delivery' | 'idle'; text: string } | undefined {
  const match = /^\s*\[Cross-session (delivery|idle) notice\]\s*/.exec(text);
  return match ? { kind: match[1] as 'delivery' | 'idle', text: text.slice(match[0].length) } : undefined;
}

/** The one line a collapsed report or message shows: its first line of prose, without markdown marks. */
export function messageSummary(text: string, max = 200) {
  const first = text.split('\n').map(line => line.replace(/^[\s>#*-]+/, '').replace(/[*_`]+/g, '').trim()).find(Boolean) ?? '';
  return first.length > max ? `${first.slice(0, max - 3).trimEnd()}...` : first;
}
