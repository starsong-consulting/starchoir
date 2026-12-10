import type { ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import type { Command } from '../../protocol/src/index.ts';

export interface SessionNameApi { getSessionName?: () => string | undefined; setSessionName?: (name: string) => void }
export function captureSessionName(api: SessionNameApi) { return { name: api.getSessionName?.() }; }
export function restoreSessionName(api: SessionNameApi, saved: { name?: string } | undefined) { if (saved?.name) api.setSessionName?.(saved.name); }

export async function applyNewSession(frame: Command, runtime: string, ctx: Pick<ExtensionCommandContext, 'mode' | 'isIdle' | 'hasPendingMessages' | 'sessionManager' | 'newSession'>, before: () => void): Promise<boolean> {
  if (frame.control.kind !== 'new_session' || frame.runtime !== runtime || frame.localId !== ctx.sessionManager.getSessionId() || frame.expiresAt <= Date.now() || ctx.mode !== 'tui' || !ctx.isIdle() || ctx.hasPendingMessages() || typeof ctx.newSession !== 'function') return false;
  before();
  const result = await ctx.newSession();
  return !result.cancelled;
}
