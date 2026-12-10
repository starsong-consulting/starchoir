import { isDeepStrictEqual } from 'node:util';
import { validateInput } from '@starsong/agentic-toolkit/schema';
import type { JsonObjectSchema } from '@starsong/agentic-toolkit/types';
import type { NativeMessaging } from './messaging.ts';

// Only calls to our own scoped MCP server. Its handlers independently enforce
// archive selection, visibility and receipt ownership. No generic ACP read,
// command, export, message, file path or model-authored title grants authority.
const managed = new Set(['read_source_archive', 'recent_source_messages', 'search_source_archive', 'read_source_entry', 'remote_sessions', 'remote_message_status']);
export function hasManagedReads(messaging?: NativeMessaging) {
  return messaging?.specs.some(s => managed.has(s.name)) === true;
}
export function managedRead(request: Record<string, any>, messaging?: NativeMessaging) {
  if (Object.keys(request).some(k => !['sessionId', 'toolCall', 'options'].includes(k))) return;
  if (request.options.some((o: Record<string, unknown>) => !['allow_once', 'reject_once', 'allow_always', 'reject_always'].includes(String(o.kind)))) return;
  const tool = request.toolCall;
  if (Object.keys(tool).some(k => !['sessionUpdate', 'toolCallId', 'name', 'args', 'status', 'kind', 'title', 'rawInput'].includes(k))) return;
  if (tool.sessionUpdate !== 'tool_call' || tool.status !== 'pending' || tool.kind !== 'other' || !isDeepStrictEqual(tool.args, tool.rawInput)) return;
  for (const spec of messaging?.specs ?? []) {
    if (!managed.has(spec.name) || tool.name !== `mcp_starchoir_${spec.name}`) continue;
    const schema = spec.inputSchema as unknown as JsonObjectSchema;
    if (validateInput(tool.rawInput, { ...schema, properties: { ...schema.properties, toolSummary: { type: 'string' } } }).ok) return spec.name;
  }
}
