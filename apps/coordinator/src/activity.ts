import { randomUUID } from 'node:crypto';
import { MAX_ACTIVITY, type Activity, type ActivityEntry, type ToolMetadata } from '../../../packages/protocol/src/index.ts';

export class ActivityLog {
  readonly rows: ActivityEntry[] = [];
  interrupt() { for (const row of this.rows) if (row.tool?.phase === 'started') row.incomplete = true; }
  add(event: Activity, tool?: ToolMetadata, at = Date.now()) {
    if (event === 'run_settled') this.interrupt();
    if (tool) {
      const previous = this.rows.find(row => row.tool?.id === tool.id);
      if (previous) {
        // First terminal observation wins; duplicates and late starts cannot reopen a call.
        if (previous.tool?.phase === 'ended' || tool.phase === 'started' || previous.tool?.name !== tool.name) return;
        previous.tool = tool; previous.event = event; previous.incomplete = false;
        return;
      }
    }
    const last = this.rows.at(-1);
    this.rows.push({ id: randomUUID(), at, event, ...(tool ? { tool, startObserved: tool.phase === 'started', toolGroup: last?.tool ? last.toolGroup : randomUUID() } : {}) });
    if (this.rows.length > MAX_ACTIVITY) this.rows.shift();
  }
}
