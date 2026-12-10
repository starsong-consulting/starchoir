import { z } from 'zod';
export const clawTarget = z.object({ machine: z.string().uuid(), localId: z.string().min(1).max(128) }).strict();
export type ClawTarget = z.infer<typeof clawTarget>;
const ASK = 'CLAW_BRIDGE_V1 ASK\n'; const NOTIFY = 'CLAW_BRIDGE_V1 NOTIFY\n';
export function clawMessage(text: string, expectReply: boolean) {
  const value = (expectReply ? ASK : NOTIFY) + text;
  if (!text.trim() || Buffer.byteLength(value, 'utf8') > 8192) throw new Error('Claw messages must be nonempty and fit within 8192 UTF-8 bytes.');
  return value;
}
export function readClawMessage(text: string, reply = false) {
  if (text.startsWith(ASK)) return { text: text.slice(ASK.length), expectReply: true };
  if (text.startsWith(NOTIFY)) return { text: text.slice(NOTIFY.length), expectReply: false };
  return { text, expectReply: !reply };
}
export function boundedClawReply(text: string) {
  if (Buffer.byteLength(text, 'utf8') <= 8192) return text;
  const suffix = '\n[Claw reply shortened. Ask for a narrower follow-up.]';
  return new TextDecoder().decode(Buffer.from(text).subarray(0, 8192 - Buffer.byteLength(suffix)), { stream: true }) + suffix;
}
