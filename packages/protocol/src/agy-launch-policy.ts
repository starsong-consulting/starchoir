import { z } from 'zod';
import { nativeIdentity } from './native-harness.ts';

const identity = { machine: z.string().uuid(), localId: z.string().max(124).refine(id => nativeIdentity(id)?.harness === 'agy') };
export const stageAgySkip = z.object({ ...identity, session: z.string().max(256), enabled: z.boolean(), reloadWhenIdle: z.boolean().optional() }).strict();
const lookup = z.object({ ...identity, nonce: z.string().uuid(), at: z.number().int().safe() });
export const agyPolicyRequest = lookup.extend({ signature: z.string().max(128) }).strict();
export const agyPolicyResponse = lookup.extend({ enabled: z.boolean() }).strict();
export function agyPolicyPayload({ machine, localId, nonce, at }: z.infer<typeof lookup>) {
  return Buffer.from(`pirc-agy-launch-policy-v1\n${machine}\n${localId}\n${nonce}\n${at}`);
}
export const AGY_NEW_SESSION_HEADER = 'x-starchoir-agy-new-session';
export const AGY_SKIP_HEADER = 'x-starchoir-agy-skip-tool-approvals';
