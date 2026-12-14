import { z } from 'zod';

// The browser fragment contains only public pairing data, never the claim signature.
export const voiceRequest = z.object({
  dashboard: z.string().url(), agent: z.string().url(), nonce: z.string().uuid(),
  label: z.string().trim().min(1).max(100).regex(/^[^\x00-\x1f\x7f]+$/),
  key: z.string().regex(/^[A-Za-z0-9_-]{43}$/), expires: z.number().int().positive(),
}).strict();
export type VoiceRequest = z.infer<typeof voiceRequest>;
export const voicePayload = (r: VoiceRequest) => JSON.stringify(['starchoir-voice-v1', r.dashboard, r.agent, r.nonce, r.label, r.key, r.expires]);
export const voiceLifetime = 10 * 60_000;
export const voiceCode = (digest: Uint8Array) => Array.from(digest.slice(0, 6), byte => byte.toString(16).padStart(2, '0')).join('').match(/.{4}/g)!.join(' ').toUpperCase();
