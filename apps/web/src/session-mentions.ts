export interface SessionMentionAddress { machine: string; localId: string }
const LINK = /\[((?:\\[^\r\n]|[^\\\[\]\r\n])+)\]\(((?:starchoir|pirc)-session:[A-Za-z0-9_-]{1,128}\/[^\s()]+)\)/g;

export function parseSessionMentionAddress(href: string): SessionMentionAddress | undefined {
  const match = /^(?:starchoir|pirc)-session:([A-Za-z0-9_-]{1,128})\/([^\s()]{1,1536})$/.exec(href);
  if (!match) return;
  try {
    const localId = decodeURIComponent(match[2]);
    if (/^[^\x00-\x1f\x7f]{1,128}$/.test(localId)) return { machine: match[1], localId };
  } catch { /* An invalid percent escape is not a session link. */ }
}

export function sessionMentionMarkdown(title: string, address: SessionMentionAddress) {
  const label = title.trim().replace(/[\x00-\x1f\x7f\s]+/g, ' ').slice(0, 120).replace(/[\\\[\]*_`~<>&]/g, '\\$&') || 'Untitled session';
  const localId = encodeURIComponent(address.localId).replaceAll('%3A', ':').replace(/[()]/g, value => value === '(' ? '%28' : '%29');
  return `[${label}](starchoir-session:${address.machine}/${localId})`;
}

interface MentionSpan { start: number; end: number; rawStart: number; rawEnd: number; label: string }
export interface MentionProjection { text: string; spans: MentionSpan[] }
export function projectMentions(raw: string): MentionProjection {
  const spans: MentionSpan[] = [];
  let text = '', offset = 0;
  for (const match of raw.matchAll(LINK)) {
    if (!parseSessionMentionAddress(match[2])) continue;
    const rawStart = match.index!, rawEnd = rawStart + match[0].length;
    text += raw.slice(offset, rawStart);
    const label = `@${match[1].replace(/\\(.)/g, '$1')}`;
    spans.push({ start: text.length, end: text.length + label.length, rawStart, rawEnd, label });
    text += label; offset = rawEnd;
  }
  return { text: text + raw.slice(offset), spans };
}

function rawOffset(projection: MentionProjection, at: number, edge: 'start' | 'end' | 'nearest') {
  let delta = 0;
  for (const span of projection.spans) {
    if (at <= span.start) break;
    if (at < span.end) return edge === 'start' || edge === 'nearest' && at - span.start <= span.end - at ? span.rawStart : span.rawEnd;
    delta = span.rawEnd - span.end;
  }
  return at + delta;
}
export function rawMentionRange(projection: MentionProjection, start: number, end = start) {
  return start === end ? { start: rawOffset(projection, start, 'nearest'), end: rawOffset(projection, end, 'nearest') }
    : { start: rawOffset(projection, start, 'start'), end: rawOffset(projection, end, 'end') };
}

export function visibleMentionCaret(raw: string, at: number) {
  let delta = 0;
  for (const span of projectMentions(raw).spans) {
    if (at <= span.rawStart) break;
    if (at < span.rawEnd) return span.end;
    delta = span.rawEnd - span.end;
  }
  return at - delta;
}

/** Translate a native textarea edit back into the stored draft, expanding edits that cross a pill. */
export function applyMentionEdit(raw: string, projection: MentionProjection, next: string, caret: number) {
  const before = projection.text;
  let start = 0, end = before.length, insertionEnd = next.length;
  while (start < Math.min(end, insertionEnd, caret) && before[start] === next[start]) start++;
  while (end > start && insertionEnd > Math.max(caret, start) && before[end - 1] === next[insertionEnd - 1]) { end--; insertionEnd--; }
  const range = rawMentionRange(projection, start, end), inserted = next.slice(start, insertionEnd);
  const updated = raw.slice(0, range.start) + inserted + raw.slice(range.end);
  return { text: updated, caret: visibleMentionCaret(updated, range.start + inserted.length) };
}

export function mentionQuery(projection: MentionProjection, caret: number) {
  const match = /(?:^|\s)@([^@\r\n]{0,80})$/.exec(projection.text.slice(0, caret));
  if (!match) return;
  const start = caret - match[1].length - 1;
  if (projection.spans.some(span => start < span.end && caret > span.start)) return;
  return { start, end: caret, query: match[1] };
}
