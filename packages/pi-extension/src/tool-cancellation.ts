import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Outcome } from '../../protocol/src/index.ts';

const activeFlag = Symbol.for('starchoir.cancel-tools.active');
const supportFlag = Symbol.for('starchoir.cancel-tools.supported');
const flags = globalThis as typeof globalThis & { [key: symbol]: unknown };
export const toolCancellationSupported = () => flags[supportFlag] === true;

export class ToolCancellation {
  private active = new Set<string>();
  private pending = false;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private pi: Pick<ExtensionAPI, 'sendMessage'>, private current: () => ExtensionContext | undefined) {}
  start(id: string) { this.active.add(id); }
  end(id: string) { this.active.delete(id); }
  request(id: string, ctx: ExtensionContext): Outcome {
    if (!toolCancellationSupported() || !this.active.has(id)) return 'rejected_scope';
    if (this.pending || ctx.isIdle()) return 'rejected_busy';
    this.pending = true;
    flags[activeFlag] = true;
    try { ctx.abort(); return 'invoked'; }
    catch { this.pending = false; return 'failed'; }
    finally { delete flags[activeFlag]; }
  }
  settled(aborted: boolean, ctx: ExtensionContext) {
    if (!this.pending) return;
    this.pending = false;
    if (!aborted) return;
    const id = ctx.sessionManager.getSessionId();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const current = this.current();
      if (!current || current.sessionManager.getSessionId() !== id || !current.isIdle()) return;
      try { this.pi.sendMessage({ customType: 'starchoir-tool-cancelled', content: 'The user cancelled the running tools. Continue with the interrupted results and any queued instructions.', display: true }, { triggerTurn: true }); }
      catch { current.ui.notify('Could not continue after cancelling tools. Check the terminal.', 'warning'); }
    }, 0);
  }
  dispose() { clearTimeout(this.timer); this.timer = undefined; this.pending = false; this.active.clear(); }
}
