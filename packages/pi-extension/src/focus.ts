import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { isCustomType } from '../../protocol/src/messages.ts';
import { FOCUS_DESCRIPTION, FOCUS_STATES, makeFocus, sessionFocus, type SessionFocus } from '../../protocol/src/focus.ts';

export function focusTool(pi: ExtensionAPI, changed: () => void) {
  let focus: SessionFocus | undefined; let session = '';
  function restore(ctx: ExtensionContext) {
    session = ctx.sessionManager.getSessionId(); focus = undefined;
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type !== 'custom' || !isCustomType(entry.customType, 'starchoir-focus')) continue;
      const data = entry.data as { session?: unknown; focus?: unknown } | undefined;
      const parsed = sessionFocus.safeParse(data?.focus);
      if (data?.session === session && parsed.success) focus = parsed.data;
    }
  }
  pi.on('session_start', (_event, ctx) => restore(ctx));
  pi.on('session_tree', (_event, ctx) => restore(ctx));
  if (typeof pi.registerTool === 'function') pi.registerTool({
    name: 'set_focus', label: 'Set open work',
    description: FOCUS_DESCRIPTION,
    parameters: Type.Object({
      state: Type.Union(FOCUS_STATES.map(state => Type.Literal(state))),
      item: Type.Optional(Type.String({ maxLength: 300 })),
      later: Type.Optional(Type.Array(Type.String({ maxLength: 300 }), { description: 'Deferred items, most important first.' })),
    }),
    async execute(_id, params, signal, _update, ctx) {
      if (signal?.aborted || !session || ctx.sessionManager.getSessionId() !== session) throw new Error('Open-work list unavailable for this session.');
      const value = makeFocus(params);
      pi.appendEntry('starchoir-focus', { session, focus: value }); focus = value; changed();
      return { content: [{ type: 'text', text: value.state === 'idle' ? 'Recorded: nothing open.' : 'Recorded in the open-work list.' }], details: { state: value.state } };
    },
  });
  return { get current() { return focus; } };
}
