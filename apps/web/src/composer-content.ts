import { MAX_FRAME } from '../../../packages/protocol/src/index.ts';
import { fitsHumanBatch } from '../../../packages/protocol/src/human-input.ts';
import { parseMessageReply } from './message-reply.ts';
import { compactUploads, usedUploads, type UploadAttachment } from './upload-draft.ts';

export function composerPayload(text: string, attachments: UploadAttachment[], reply?: string) {
  const placed = new Set(usedUploads(text, attachments));
  const files = attachments.filter(item => !placed.has(item)).map(item => item.token).join('\n');
  return (reply ?? '') + text + (files ? `${text ? '\n\n' : ''}${files}` : '');
}

export function pastedUploads(value: string, existing: UploadAttachment[]) {
  const candidate = value.trim();
  if (!candidate.startsWith('[') || !candidate.endsWith(')')) return [];
  const restored = unpackComposer(candidate, existing);
  return restored.text.trim() || restored.reply ? [] : restored.attachments;
}

export function unpackComposer(payload: string, uploads?: UploadAttachment[]) {
  const reply = parseMessageReply(payload);
  const compact = compactUploads(reply?.body ?? payload, uploads);
  const footer = compact.attachments.map(item => item.token).join('\n');
  let text = compact.text;
  if (footer && text === footer) text = '';
  else if (footer && text.endsWith(`\n\n${footer}`) && usedUploads(text.slice(0, -footer.length - 2), compact.attachments).length === 0) text = text.slice(0, -footer.length - 2);
  else {
    const split = text.lastIndexOf('\n\n');
    if (split >= 0) {
      const body = text.slice(0, split); const placed = new Set(usedUploads(body, compact.attachments));
      const tail = compact.attachments.filter(item => !placed.has(item)).map(item => item.token).join('\n');
      if (tail && text.slice(split + 2) === tail) text = body;
    }
  }
  return { text, attachments: compact.attachments, reply: reply?.prefix };
}

export const tooLarge = (session?: { commandBytes?: number }) => `This message is too large for this session's connection (${Math.floor((session?.commandBytes ?? MAX_FRAME) / 1024)} KiB). Shorten it before sending.`;
export function oversize(text: string, session?: { commandBytes?: number }) {
  const frame = session?.commandBytes ?? MAX_FRAME;
  // JSON escaping expands a UTF-16 unit to at most 6 bytes, so short texts skip the encode.
  return text.length * 6 + 2048 <= frame || fitsHumanBatch([text], frame) ? '' : tooLarge(session);
}
