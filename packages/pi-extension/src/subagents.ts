import { randomUUID } from 'node:crypto';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { subagentEntry, subagentSnapshot, type SubagentSnapshot } from '../../protocol/src/subagents.ts';
const unavailable: SubagentSnapshot = { status: 'unavailable', entries: [], totalActive: 0, omitted: 0 };
export function fleetSnapshot(value: unknown): SubagentSnapshot {
  const fleet = value as { version?: number; entries?: unknown[]; totalActive?: number; omitted?: number } | undefined;
  if (fleet?.version !== 1 || !Array.isArray(fleet.entries) || !Number.isSafeInteger(fleet.totalActive) || fleet.totalActive! < 0 || fleet.totalActive! > 1_000_000 || fleet.entries.length > fleet.totalActive!) return unavailable;
  const entries: SubagentSnapshot['entries'] = []; let bytes = 200;
  const text = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, max) : undefined;
  for (const raw of fleet.entries.slice(0, 40)) {
    if (!raw || typeof raw !== 'object') continue; const entry = raw as Record<string, unknown>;
    const parsed = subagentEntry.safeParse({ key: text(entry.key, 128), agent: text(entry.agent, 64), role: text(entry.role, 32), model: text(entry.model, 128), effort: text(entry.effort, 16), goal: text(entry.goal, 160), startedAt: entry.startedAt, tokens: entry.tokens && typeof entry.tokens === 'object' ? { input: (entry.tokens as Record<string, unknown>).input, output: (entry.tokens as Record<string, unknown>).output, total: (entry.tokens as Record<string, unknown>).total } : undefined });
    if (!parsed.success || entries.some(row => row.key === parsed.data.key)) continue;
    const size = Buffer.byteLength(JSON.stringify(parsed.data)); if (bytes + size > 8000) break;
    bytes += size; entries.push(parsed.data);
  }
  if (entries.length > fleet.totalActive!) return unavailable;
  const omitted = Math.max(fleet.totalActive! - entries.length, Number.isSafeInteger(fleet.omitted) && fleet.omitted! >= 0 ? fleet.omitted! : 0);
  const result = subagentSnapshot.safeParse({ status: 'live', entries, totalActive: fleet.totalActive, omitted }); return result.success ? result.data : unavailable;
}
export class SubagentMonitor {
  private stopped = true; private interval?: ReturnType<typeof setInterval>; private ready?: () => void;
  private pending?: { unsubscribe: () => void; timer: ReturnType<typeof setTimeout> };
  constructor(private pi: ExtensionAPI, private publish: (snapshot: SubagentSnapshot) => void) {}
  start() { if (!this.stopped) return; this.stopped = false; this.ready = this.pi.events.on('subagents:rpc:v1:ready', () => { this.finish(); this.poll(); }); this.interval = setInterval(() => this.poll(), 5000); this.poll(); }
  stop() { this.stopped = true; clearInterval(this.interval); this.ready?.(); this.ready = undefined; this.finish(); }
  private finish() { if (!this.pending) return; clearTimeout(this.pending.timer); this.pending.unsubscribe(); this.pending = undefined; }
  private poll() {
    if (this.stopped || this.pending) return;
    const id = randomUUID();
    const unsubscribe = this.pi.events.on(`subagents:rpc:v1:reply:${id}`, raw => {
      const reply = raw as { version?: number; requestId?: string; success?: boolean; data?: { fleet?: unknown } };
      if (this.stopped || reply?.version !== 1 || reply.requestId !== id) return;
      this.finish(); this.publish(reply.success ? fleetSnapshot(reply.data?.fleet) : unavailable);
    });
    // A timeout cannot cancel provider work; retain the pending request to prevent overlapping polls.
    this.pending = { unsubscribe, timer: setTimeout(() => { if (!this.stopped) this.publish(unavailable); }, 3000) };
    try { this.pi.events.emit('subagents:rpc:v1:request', { version: 1, requestId: id, method: 'status', params: {} }); }
    catch { this.finish(); this.publish(unavailable); }
  }
}
