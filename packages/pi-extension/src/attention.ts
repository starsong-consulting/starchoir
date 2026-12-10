import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { isCustomType } from '../../protocol/src/messages.ts';

export const ATTENTION_DESCRIPTION = 'Flag this conversation as needing the user’s attention in Starchoir. This does not ask a question, interrupt work, or send a notification. The flag clears when the user replies or dismisses it.';

export function attentionTool(pi: ExtensionAPI, changed: () => void, connected: () => boolean) {
  let active = false; let session = '';
  function restore(ctx: ExtensionContext) {
    session = ctx.sessionManager.getSessionId(); active = false;
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type !== 'custom' || !isCustomType(entry.customType, 'starchoir-attention')) continue;
      const data = entry.data as { session?: unknown; active?: unknown } | undefined;
      if (data?.session === session && typeof data.active === 'boolean') active = data.active;
    }
  }
  function set(value: boolean) {
    if (active === value) return;
    pi.appendEntry('starchoir-attention', { session, active: value }); active = value; changed();
  }
  pi.on('session_start', (_event, ctx) => restore(ctx));
  pi.on('session_tree', (_event, ctx) => restore(ctx));
  pi.on('message_start', event => { if (event.message.role === 'user' && active) set(false); });
  if (typeof pi.registerTool === 'function') pi.registerTool({
    name: 'needs_attention', label: 'Needs attention',
    description: ATTENTION_DESCRIPTION,
    parameters: Type.Object({}),
    async execute(_id, _params, signal, _update, ctx) {
      if (signal?.aborted || !session || ctx.sessionManager.getSessionId() !== session) throw new Error('Attention flag unavailable for this session.');
      set(true);
      return { content: [{ type: 'text', text: connected() ? 'Session marked as needing attention.' : 'Session marked locally; the flag will sync when a compatible coordinator connects.' }], details: { active: true } };
    },
  });
  return { get active() { return active; }, clear: () => set(false) };
}
