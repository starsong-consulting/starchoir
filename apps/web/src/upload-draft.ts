import { z } from 'zod';
import { uploadName } from '../../../packages/protocol/src/files.ts';
import { imageTypeFromName } from './clipboard.ts';
import { localFile } from './files.ts';
export const uploadAttachment = z.object({
  id: z.string().uuid(), uploadId: z.string().uuid(), token: z.string().regex(/^\[(?:Image|File) [1-9]\d{0,3}\]$/),
  name: uploadName, type: z.string().max(128), size: z.number().int().min(0).safe(), lastModified: z.number().int().nonnegative().safe(),
  offset: z.number().int().min(0).safe().default(0), digest: z.string().regex(/^[a-f0-9]{64}$/).optional(), path: z.string().min(1).max(4096).regex(/^[^\x00-\x1f\x7f]*$/).optional(),
}).strict();
export type UploadAttachment = z.infer<typeof uploadAttachment>;
const tokens = (text: string) => [...text.matchAll(/\[(?:Image|File) [1-9]\d{0,3}\]/g)].filter(match => text[match.index! - 1] !== '\\' && text[match.index! + match[0].length] !== '(');
export const usedUploads = (text: string, attachments: UploadAttachment[]) => { const used = new Set(tokens(text).map(match => match[0])); return attachments.filter(item => used.has(item.token)); };
export function newUploads(text: string, attachments: UploadAttachment[], files: File[]) {
  const taken = new Set([...tokens(text).map(match => match[0]), ...attachments.map(item => item.token)]);
  return files.map(file => {
    const kind = file.type.startsWith('image/') ? 'Image' : 'File'; let number = 1; while (taken.has(`[${kind} ${number}]`)) number++;
    const token = `[${kind} ${number}]`; taken.add(token); const id = crypto.randomUUID();
    return uploadAttachment.parse({ id, uploadId: id, token, name: file.name, type: file.type, size: file.size, lastModified: file.lastModified, offset: 0 });
  });
}
export function removeUploadAnchors(text: string, token: string) {
  for (const match of tokens(text).reverse()) if (match[0] === token) text = text.slice(0, match.index!) + text.slice(match.index! + token.length);
  return text;
}
export function insertUploads(text: string, attachments: UploadAttachment[], start = text.length, end = start) {
  start = Math.max(0, Math.min(text.length, start)); end = Math.max(start, Math.min(text.length, end));
  const before = text.slice(0, start); const after = text.slice(end); const body = attachments.map(item => item.token).join(' ');
  const insertion = `${before && !/\s$/.test(before) ? ' ' : ''}${body}${after && !/^\s/.test(after) ? ' ' : ''}`;
  return { text: before + insertion + after, caret: start + insertion.length };
}
export function uploadProblem(text: string, attachments: UploadAttachment[], allowPending = false) {
  const byToken = new Map(attachments.map(item => [item.token, item]));
  for (const match of tokens(text)) {
    const item = byToken.get(match[0]);
    if (!item) return `${match[0]} is not attached. Attach its file again or remove the marker.`;
    if (!item.path && !allowPending) return `${item.token} is not uploaded yet. Resume or remove it before sending.`;
  }
  return '';
}
const encodePath = (path: string) => path.split('/').map(part => encodeURIComponent(part).replace(/[()]/g, value => value === '(' ? '%28' : '%29')).join('/');
export function expandUploads(text: string, attachments: UploadAttachment[], recovery = false) {
  const byToken = new Map(attachments.map(item => [item.token, item]));
  return text.replace(/\[(?:Image|File) [1-9]\d{0,3}\]/g, (token, offset: number) => {
    if (text[offset - 1] === '\\' || text[offset + token.length] === '(') return token;
    const item = byToken.get(token);
    if (!item?.path) { if (recovery) return `${token} (upload pending${item ? `: ${item.name}` : ''})`; throw new Error('An attachment is not ready.'); }
    return `${token}(${encodePath(item.path)})`;
  });
}
export function compactUploads(text: string, attachments: UploadAttachment[] = []) {
  const result = [...attachments];
  const compact = text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (link, label: string, value: string) => {
    const path = localFile(value);
    if (!path || !/(?:^|\/)uploads\/[a-f0-9]{64}\/[a-f0-9-]{36}-[^/]+$/i.test(path)) return link;
    const existing = result.find(item => item.path === path); if (existing) return existing.token;
    const name = path.split('/').at(-1)!.replace(/^[a-f0-9-]{36}-/i, '').slice(0, 120);
    const type = imageTypeFromName(name); const kind = type ? 'Image' : 'File'; let number = 1;
    while (tokens(text).some(match => match[0] === `[${kind} ${number}]`) || result.some(item => item.token === `[${kind} ${number}]`)) number++;
    const id = crypto.randomUUID(); const token = `[${kind} ${number}]`;
    result.push({ id, uploadId: id, token, name: name || label.slice(0, 120), type, size: 0, lastModified: 0, offset: 0, path }); return token;
  });
  return { text: compact, attachments: usedUploads(compact, result) };
}
