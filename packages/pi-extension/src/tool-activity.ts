import { createHmac, randomBytes } from 'node:crypto';
import type { ToolExecutionStartEvent, ToolExecutionEndEvent } from '@earendil-works/pi-coding-agent';
import { MAX_ACTIVITY, MAX_TOOL_DURATION_MS, toolName, type ToolMetadata } from '../../protocol/src/index.ts';

/** One instance per runtime. Raw Pi call IDs never leave this process or enter the retained map. */
export class ToolActivityTracker {
  private key = randomBytes(32);
  private calls = new Map<string, { name: string; started?: number; ended: boolean }>();
  constructor(private clock = () => performance.now()) {}
  private identity(raw: string) { return typeof raw === 'string' && raw.length > 0 && raw.length <= 1024 ? createHmac('sha256', this.key).update(raw).digest('hex') : undefined; }
  private remember(id: string, call: { name: string; started?: number; ended: boolean }) {
    this.calls.set(id, call);
    if (this.calls.size > MAX_ACTIVITY) this.calls.delete(this.calls.keys().next().value!);
  }
  start(event: Pick<ToolExecutionStartEvent, 'toolCallId' | 'toolName'>): ToolMetadata | undefined {
    const id = this.identity(event.toolCallId);
    if (!id || this.calls.has(id)) return;
    const name = toolName.safeParse(event.toolName).success ? event.toolName : 'tool';
    this.remember(id, { name, started: this.clock(), ended: false });
    return { id, name, phase: 'started' };
  }
  end(event: Pick<ToolExecutionEndEvent, 'toolCallId' | 'toolName' | 'isError'>): ToolMetadata | undefined {
    const id = this.identity(event.toolCallId);
    if (!id || typeof event.isError !== 'boolean') return;
    const call = this.calls.get(id);
    if (call?.ended) return;
    const name = call?.name ?? (toolName.safeParse(event.toolName).success ? event.toolName : 'tool');
    const durationMs = call?.started === undefined ? undefined : Math.min(MAX_TOOL_DURATION_MS, Math.max(0, Math.floor(this.clock() - call.started)));
    this.remember(id, { ...call, name, ended: true });
    return { id, name, phase: 'ended', outcome: event.isError ? 'error' : 'success', ...(durationMs === undefined ? {} : { durationMs }) };
  }
  id(raw: string) { return this.identity(raw); }
}
