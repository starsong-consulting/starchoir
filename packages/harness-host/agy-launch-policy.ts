import { randomUUID, sign } from 'node:crypto';
import type { MachineConfig } from '../protocol/src/index.ts';
import { secureUrl } from '../protocol/src/local.ts';
import { agyPolicyPayload, agyPolicyResponse } from '../protocol/src/agy-launch-policy.ts';

// Read at exact resume only. No cached opt-in can outlive a coordinator-side disable.
export async function readAgySkip(config: MachineConfig, resume: string) {
  const request = { machine: config.machine, localId: `agy:${resume}`, nonce: randomUUID(), at: Date.now() };
  try {
    const response = await fetch(new URL('/api/agent/agy-launch-policy', secureUrl(config.url)), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000), headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...request, signature: sign(null, agyPolicyPayload(request), config.privateKey).toString('base64') }),
    });
    if (!response.ok) return false;
    const value = agyPolicyResponse.parse(await response.json());
    return value.machine === request.machine && value.localId === request.localId && value.nonce === request.nonce && value.at === request.at && value.enabled;
  } catch { return false; }
}
