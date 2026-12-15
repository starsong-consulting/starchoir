import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Command } from '../../protocol/src/index.ts';

const carriesContext = (entry: { type: string }) => ['message', 'custom_message', 'compaction', 'branch_summary'].includes(entry.type);

/** Navigate before the first context-bearing entry. No branch summary or old prompt goes into the next turn. */
export function contextRoot(manager: ExtensionContext['sessionManager']) {
  const branch = manager.getBranch();
  const first = branch.findIndex(carriesContext);
  if (first < 0) return;
  if (first > 0) return branch[first - 1].id;
  const root = branch[0];
  // Pi moves to the parent for user and custom messages, but retains other selected entries.
  if (root.type === 'custom_message' || root.type === 'message' && root.message.role === 'user') return root.id;
}

export async function clearContext(pi: ExtensionAPI, ctx: ExtensionCommandContext, target: string) {
  const editor = ctx.ui.getEditorText(), model = ctx.model, thinking = pi.getThinkingLevel();
  const result = await ctx.navigateTree(target, { summarize: false });
  if (result.cancelled) return false;
  if (!editor.trim()) ctx.ui.setEditorText(editor);
  if (ctx.sessionManager.getBranch().some(carriesContext)) return false;
  // Persist the new leaf and current selection even if Pi exits before another prompt.
  pi.appendEntry('starchoir-context-cleared', {});
  if (model) {
    try { if (!await pi.setModel(model)) return false; }
    finally { if (pi.getThinkingLevel() !== thinking) pi.setThinkingLevel(thinking); }
  }
  return true;
}

export interface SessionNameApi { getSessionName?: () => string | undefined; setSessionName?: (name: string) => void }
export function captureSessionName(api: SessionNameApi) { return { name: api.getSessionName?.() }; }
export function restoreSessionName(api: SessionNameApi, saved: { name?: string } | undefined) { if (saved?.name) api.setSessionName?.(saved.name); }

export async function applyNewSession(frame: Command, runtime: string, ctx: Pick<ExtensionCommandContext, 'mode' | 'isIdle' | 'hasPendingMessages' | 'sessionManager' | 'newSession'>, before: () => void): Promise<boolean> {
  if (frame.control.kind !== 'new_session' || frame.runtime !== runtime || frame.localId !== ctx.sessionManager.getSessionId() || frame.expiresAt <= Date.now() || ctx.mode !== 'tui' || !ctx.isIdle() || ctx.hasPendingMessages() || typeof ctx.newSession !== 'function') return false;
  before();
  const result = await ctx.newSession();
  return !result.cancelled;
}
