export const CLAW_CHANNEL = 'starchoir';
export function clawConversationConfig<T extends { session?: Record<string, unknown> }>(cfg: T) {
  return { ...cfg, session: { ...cfg.session, dmScope: 'per-channel-peer' } };
}
export function requireClawConversation(sessionKey: string) {
  if (!sessionKey.includes(`:${CLAW_CHANNEL}:`)) throw new Error('Dedicated coordinator conversation unavailable');
}
