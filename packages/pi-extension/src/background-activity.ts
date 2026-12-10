import type { ExtensionAPI, ToolExecutionStartEvent } from '@earendil-works/pi-coding-agent';
import type { Summary } from '../../protocol/src/index.ts';

// Providers answer synchronously on Pi's local event bus. Ask for fresh counts rather
// than inferring ownership or completion from notifications, logs, or tool results.
export const backgroundSnapshotEvent = 'starchoir:background-snapshot:v1';
// Providers patched before the renames answer these names.
const legacyBackgroundSnapshotEvents = ['conning:background-snapshot:v1', 'pi-remote:background-snapshot:v1'];
const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000 ? n : 0;

export class BackgroundActivity {
  private calls = new Map<string, boolean>();
  constructor(private sessionId: string, private events: ExtensionAPI['events']) {}

  start(sessionId: string, event: Pick<ToolExecutionStartEvent, 'toolCallId' | 'toolName' | 'args'>) {
    if (sessionId !== this.sessionId) return;
    this.calls.set(event.toolCallId, event.toolName === 'background' && event.args?.action === 'wait'
      || event.toolName === 'bg_wait' && event.args?.nonBlocking !== true);
  }
  end(sessionId: string, callId: string) { if (sessionId === this.sessionId) this.calls.delete(callId); }
  settled(sessionId: string) { if (sessionId === this.sessionId) this.calls.clear(); }

  snapshot(sessionId: string): Summary['background'] {
    if (sessionId !== this.sessionId) return;
    const request = { sessionId, shellJobs: 0, asyncRuns: 0, subscriptions: 0 };
    this.events.emit(backgroundSnapshotEvent, request);
    for (const name of legacyBackgroundSnapshotEvents) this.events.emit(name, request);
    const jobs = Math.min(1_000_000, count(request.shellJobs) + count(request.asyncRuns));
    const subscriptions = count(request.subscriptions);
    // A parallel ordinary tool keeps the parent's foreground indication.
    const blocking = this.calls.size > 0 && [...this.calls.values()].every(wait => wait);
    if (jobs || subscriptions || blocking) return { jobs, subscriptions, blocking };
  }
}
