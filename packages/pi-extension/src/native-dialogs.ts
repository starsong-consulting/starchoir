import { randomUUID } from 'node:crypto';
import { type ExtensionUIContext, type ExtensionUIDialogOptions } from '@earendil-works/pi-coding-agent';
import { questionRequest, type QuestionRequest, type QuestionResponse } from '../../protocol/src/index.ts';

export class NativeDialogs {
  private disposed = false;
  private active?: { id: string; answer: (response: QuestionResponse) => boolean; detach: () => void };
  private restore = () => {};
  constructor(ui: ExtensionUIContext, publish: (request: QuestionRequest) => boolean, clear: (id: string) => void) {
    if (!['confirm', 'select', 'input', 'editor', 'custom'].every(key => { const descriptor = Object.getOwnPropertyDescriptor(ui, key); return typeof (ui as unknown as Record<string, unknown>)[key] === 'function' && (descriptor ? descriptor.writable === true : Object.isExtensible(ui)); })) return;
    const confirm = ui.confirm; const select = ui.select; const input = ui.input; const editor = ui.editor; const custom = ui.custom;
    const run = <T>(kind: 'confirm' | 'select', title: string, message: string, choices: string[], values: T[], fallback: T, opts: ExtensionUIDialogOptions | undefined, native: (options?: ExtensionUIDialogOptions) => Promise<T>): Promise<T> => {
      if (this.disposed) return native(opts);
      if (this.active) { this.active.detach(); return native(opts); }
      if (opts?.signal?.aborted) return native(opts);
      const text = message ? `${title}\n\n${message}` : title;
      // Credential-bearing dialogs and oversized prompts stay in their terminal without truncation.
      if (/\b(?:authorization|api[_ -]?key|password|secret|access[_ -]?token)\b["']?\s*[:=]|\bBearer\s+\S+|https?:\/\/[^\s/]+:[^\s/]+@|\bsk-[\w-]{12,}/i.test([text, ...choices].join('\n'))) return native(opts);
      const persistent = /\balways\b|\bpermanent(?:ly)?\b|\btrust\b|\b(?:this|the|all)\s+sessions?\b/i;
      if (kind === 'confirm' && persistent.test(text)) return native(opts);
      const blocked = choices.flatMap((choice, index) => persistent.test(choice) ? [index] : []);
      if (blocked.length === choices.length) return native(opts);
      const id = randomUUID(); const parsed = questionRequest.safeParse({ id, native: { kind, since: Date.now(), ...(blocked.length ? { blocked } : {}) }, questions: [{ question: text, header: 'Terminal dialog', multiSelect: false, options: choices.map(label => ({ label, description: 'Native terminal choice' })) }] });
      if (!parsed.success) return native(opts);
      const controller = new AbortController(); let settled = false;
      let resolve!: (value: T) => void; const remote = new Promise<T>(done => { resolve = done; });
      const finish = () => { if (settled) return; settled = true; if (this.active?.id === id) this.active = undefined; try { clear(id); } catch { /* Transport failure cannot change the terminal's decision. */ } };
      const pending = { id, detach: finish, answer: (response: QuestionResponse) => {
        if (settled || opts?.signal?.aborted) return false;
        const answer = response.answers[0];
        if (!response.cancelled && (response.answers.length !== 1 || answer.questionIndex !== 0 || answer.selected.length !== 1 || answer.custom || answer.notes || response.globalNote)) return false;
        if (!response.cancelled && blocked.includes(answer.selected[0])) return false;
        const value = response.cancelled ? fallback : values[answer.selected[0]];
        if (value === undefined && !response.cancelled) return false;
        finish(); resolve(value as T); controller.abort(); return true;
      } };
      this.active = pending;
      try { if (!publish(parsed.data)) { this.active = undefined; return native(opts); } }
      catch { finish(); return native(opts); }
      const signal = opts?.signal ? AbortSignal.any([opts.signal, controller.signal]) : controller.signal;
      try { const local = native({ ...opts, signal }).then(value => { finish(); return value; }, error => { finish(); throw error; }); return Promise.race([remote, local]).finally(finish); }
      catch (error) { finish(); throw error; }
    };
    const wrappedConfirm: ExtensionUIContext['confirm'] = (title, message, opts) => run('confirm', title, message, ['Confirm', 'Decline'], [true, false], false, opts, options => confirm.call(ui, title, message, options));
    const wrappedSelect: ExtensionUIContext['select'] = (title, choices, opts) => { const snapshot = [...choices]; return run('select', title, '', snapshot, snapshot, undefined, opts, options => select.call(ui, title, snapshot, options)); };
    const wrappedInput: ExtensionUIContext['input'] = (...args) => { this.active?.detach(); return input.call(ui, ...args); };
    const wrappedEditor: ExtensionUIContext['editor'] = (...args) => { this.active?.detach(); return editor.call(ui, ...args); };
    const wrappedCustom = ((...args: Parameters<ExtensionUIContext['custom']>) => { this.active?.detach(); return custom.call(ui, ...args); }) as ExtensionUIContext['custom'];
    ui.confirm = wrappedConfirm; ui.select = wrappedSelect; ui.input = wrappedInput; ui.editor = wrappedEditor; ui.custom = wrappedCustom;
    this.restore = () => { if (ui.confirm === wrappedConfirm) ui.confirm = confirm; if (ui.select === wrappedSelect) ui.select = select; if (ui.input === wrappedInput) ui.input = input; if (ui.editor === wrappedEditor) ui.editor = editor; if (ui.custom === wrappedCustom) ui.custom = custom; };
  }
  answer(response: QuestionResponse) { return this.active?.id === response.id ? this.active.answer(response) : false; }
  detachActive() { this.active?.detach(); }
  dispose() { this.disposed = true; this.restore(); this.detachActive(); }
}
