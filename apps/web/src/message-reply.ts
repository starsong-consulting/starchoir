import type { ContentEntry } from '../../../packages/protocol/src/index.ts';
import { senderLabel } from './message-channels.ts';

const referenceMarker = /^\[Reply to ([^\]·\r\n]{1,80})(?: · (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z))? · ([a-f0-9-]{36})(?:\/([A-Za-z0-9_-]{1,128}))?\](?:\nReferenced message excerpt: ([^\r\n]{1,360}))?\n\n/i;
const quoteMarker = /^Replying to ([^\r\n]{1,80}) \(message ([a-f0-9-]{36})(?:; entry ([A-Za-z0-9_-]{1,128}))?\):\n> ([^\r\n]{1,360})\n\n/i;

const contextFooter = '\n\n[Starchoir context: preceding user message responds to]\n';
export function parseMessageReply(text: string) {
  const natural = /^Re (?:your message|message from ([^\r\n]{1,80}?)) `([a-f0-9-]{36})`(?:\/`([A-Za-z0-9_-]{1,128})`)?(?: from (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z))?:(?:\n> ([^\r\n]{1,360}))?\n\n/i.exec(text);
  if (natural) return { sender: natural[1] ?? 'Pi', rowId: natural[2], entryId: natural[3], timestamp: natural[4], excerpt: natural[5], prefix: natural[0], body: text.slice(natural[0].length) };
  const footer = text.lastIndexOf(contextFooter);
  if (footer > 0) {
    const metadata = text.slice(footer + contextFooter.length) + '\n\n';
    const match = referenceMarker.exec(metadata);
    if (match && match[0] === metadata) return { sender: match[1], timestamp: match[2], rowId: match[3], entryId: match[4], excerpt: match[5], prefix: metadata, body: text.slice(0, footer) };
  }
  const reference = referenceMarker.exec(text);
  if (reference) return { sender: reference[1], timestamp: reference[2], rowId: reference[3], entryId: reference[4], excerpt: reference[5], prefix: reference[0], body: text.slice(reference[0].length) };
  // Keep previously saved replies and drafts readable.
  const quote = quoteMarker.exec(text);
  if (quote) return { sender: quote[1], rowId: quote[2], entryId: quote[3], excerpt: quote[4], prefix: quote[0], body: text.slice(quote[0].length) };
}

export function withReplyContext(text: string, excerpt: string) {
  const ref = parseMessageReply(text);
  if (!ref) return text;
  const author = ref.sender === 'Pi' ? 'your message' : `message from ${ref.sender}`;
  const header = `Re ${author} \`${ref.rowId}\`${ref.entryId ? `/\`${ref.entryId}\`` : ''}${ref.timestamp ? ` from ${ref.timestamp}` : ''}:`;
  const quote = (ref.excerpt || excerpt).replace(/\s+/g, ' ').trim().slice(0, 360);
  return `${header}${quote ? `\n> ${quote}` : ''}\n\n${ref.body}`;
}

export function messageReplyIdentity({ row, at, history }: ContentEntry, name = 'Pi') {
  if (row.kind !== 'message') return;
  const sender = senderLabel(row, name).replace(/[\[\]·\x00-\x1f\x7f\s]+/g, ' ').trim().slice(0, 80) || 'Message';
  const time = row.messageAt ?? (history ? at : undefined);
  const timestamp = time !== undefined && time >= 0 && time < 253402300800000 ? new Date(time).toISOString() : undefined;
  return { sender, timestamp };
}

export function formatReplyTimestamp(timestamp?: string, now = Date.now()) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date(now);
  const sameDay = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate();
  return sameDay
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function replyPreviewExcerpt(rows: ContentEntry[] | undefined, reference: { rowId: string; entryId?: string; timestamp?: string; sender?: string; excerpt?: string }, maxChars = 56) {
  const match = rows?.find(entry => entry.row.kind === 'message' && (entry.row.id === reference.rowId || (reference.entryId && entry.row.entryId === reference.entryId) || (reference.timestamp && messageReplyIdentity(entry)?.timestamp === reference.timestamp && (!reference.sender || messageReplyIdentity(entry)?.sender === reference.sender))));
  const raw = match?.row.kind === 'message' ? (parseMessageReply(match.row.text)?.body ?? match.row.text) : reference.excerpt;
  if (!raw) return '';
  const clean = raw.replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars);
  const space = cut.lastIndexOf(' ');
  return `${(space > 20 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export function insertMessageReply(entry: ContentEntry, draft: string, caret = draft.length, name = 'Pi') {
  const { row } = entry;
  if (row.kind !== 'message' || row.state !== 'complete' || row.failure) return undefined;
  const prior = parseMessageReply(draft);
  const body = prior?.body ?? draft;
  if (!row.text.trim()) return undefined;
  const { sender, timestamp } = messageReplyIdentity(entry, name)!;
  const marker = `${row.id}${row.entryId ? `/${row.entryId}` : ''}`;
  const prefix = `[Reply to ${sender}${timestamp ? ` · ${timestamp}` : ''} · ${marker}]\n\n`;
  return { text: prefix + body, caret: prefix.length + Math.max(0, Math.min(body.length, caret - (prior?.prefix.length ?? 0))) };
}
