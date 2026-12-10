import { randomUUID } from 'node:crypto';
import { CapabilityCatalog } from '@starsong/agentic-toolkit/catalog';
import { PolicyEngine } from '@starsong/agentic-toolkit/policy';
import { ToolkitRuntime } from '@starsong/agentic-toolkit/core';
import { InProcessHostSubstrate } from '@starsong/agentic-toolkit/substrates/host';
import type { CallerIdentity, CapabilityDefinition, HarnessKind, WorkspaceContext } from '@starsong/agentic-toolkit/types';

export interface ToolSpec { name: string; description: string; inputSchema: Record<string, unknown> }

/**
 * Runs Starchoir tool definitions through the toolkit runtime for one session. The session
 * is the owner's own process, so policy gives it yolo autonomy: no grants or approval
 * pauses on this side. Results keep Starchoir's wire values: the tool's JSON value, or
 * {kind:'error', error:'invalid'|'unavailable'} when the call did not run.
 */
export function starchoirToolkit(definitions: CapabilityDefinition[], session: { harness: HarnessKind; sessionId?: string; cwd?: string }) {
  const catalog = new CapabilityCatalog().registerAll(definitions);
  const policy = new PolicyEngine().allowYolo('role:owner');
  const runtime = new ToolkitRuntime({ catalog, policy, substrate: new InProcessHostSubstrate({ id: 'starchoir-session' }) });
  const caller: CallerIdentity = { principalId: 'starchoir:session-owner', role: 'owner', interfaceKind: 'coordinator', sessionId: session.sessionId ?? randomUUID(), harness: session.harness, verifiedBy: 'starchoir-session-host', autonomy: 'yolo' };
  const workspace: WorkspaceContext = { workspaceId: 'starchoir-session', rootPath: session.cwd ?? process.cwd() };
  return {
    runtime,
    specs(): ToolSpec[] {
      return runtime.discover(caller, workspace).map(({ name, description, inputSchema }) => ({ name, description, inputSchema: inputSchema as unknown as Record<string, unknown> }));
    },
    async invoke(name: string, args: unknown, invocationId: string, signal?: AbortSignal): Promise<{ value: unknown; text: string }> {
      const result = await runtime.invoke({ invocationId, capability: name, args: args as Record<string, unknown>, caller, workspace, signal });
      const value = result.ok ? result.data : { kind: 'error', error: result.status === 'invalid_input' ? 'invalid' : 'unavailable' };
      const text = result.ok ? result.content.map(part => part.type === 'text' ? part.text : '').join('') : JSON.stringify(value);
      return { value, text };
    },
  };
}
export type StarchoirToolkit = ReturnType<typeof starchoirToolkit>;

const isError = (value: unknown) => (value as { kind?: unknown } | undefined)?.kind === 'error';

/** Pi/OpenClaw projection. Pi tool call IDs are not UUIDs, so each call gets a fresh message ID. */
export function registerPiTools(pi: { registerTool?: (tool: any) => void }, kit: StarchoirToolkit) {
  if (typeof pi.registerTool !== 'function') return;
  for (const spec of kit.runtime.catalog.specs()) pi.registerTool({
    name: spec.name, label: spec.title, description: spec.description, parameters: spec.inputSchema,
    async execute(_id: string, params: unknown, signal?: AbortSignal) {
      const { value, text } = await kit.invoke(spec.name, params, randomUUID(), signal);
      return { content: [{ type: 'text' as const, text }], details: value, isError: isError(value) };
    },
  });
}

/** Native projection shared by Codex dynamicTools, the Antigravity MCP bridge and Claude Code MCP. */
export function nativeTools(kit: StarchoirToolkit, active: () => boolean) {
  const specs = kit.specs(), names = new Set(specs.map(spec => spec.name));
  return {
    specs,
    async call(name: string, args: unknown, callId: string = randomUUID()): Promise<unknown> {
      if (!active() || !names.has(name)) return { kind: 'error', error: 'unavailable' };
      return (await kit.invoke(name, args, callId)).value;
    },
  };
}
