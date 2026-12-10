import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { starchoirCapabilities } from '../../protocol/src/tool-catalog.ts';
import { starchoirToolkit, registerPiTools } from '../../protocol/src/tool-runtime.ts';
import { formRequest } from '../../protocol/src/form-request.ts';
import type { FormSpec } from '../../protocol/src/forms.ts';
import type { QuestionRequest, QuestionResponse } from '../../protocol/src/index.ts';

/**
 * The open ask_form request of a Pi session. publish shows a request on the dashboard
 * (or clears it with null) and returns false when the dashboard cannot take it now.
 */
export class FormRequests {
  private active?: { request: QuestionRequest; answer(response: QuestionResponse): void; cancel(): void };
  constructor(private publish: (request: QuestionRequest | null) => boolean) {}
  ask(spec: FormSpec, signal?: AbortSignal): Promise<unknown> {
    const f = formRequest(spec);
    if ('error' in f) return Promise.resolve({ kind: 'error', error: f.error });
    if (signal?.aborted) return Promise.resolve({ cancelled: true });
    if (this.active || !this.publish(f.request)) return Promise.resolve({ kind: 'error', error: 'The Starchoir dashboard cannot show a form now: it is not connected, does not support forms yet, or another question is open.' });
    return new Promise(resolve => {
      const finish = (value: unknown) => {
        if (this.active !== entry) return;
        this.active = undefined; signal?.removeEventListener('abort', abort); this.publish(null); resolve(value);
      };
      const abort = () => finish({ cancelled: true });
      // An answer that fails the agent-side check shows the form again.
      const entry = { request: f.request, answer: (response: QuestionResponse) => { const value = f.encode(response); if (value) finish(value); else this.publish(f.request); }, cancel: abort };
      this.active = entry;
      signal?.addEventListener('abort', abort, { once: true });
    });
  }
  answer(response: QuestionResponse) { if (this.active?.request.id === response.id) this.active.answer(response); }
  cancel() { this.active?.cancel(); }
}

export function registerForms(pi: Pick<ExtensionAPI, 'registerTool'>, forms: FormRequests) {
  registerPiTools(pi, starchoirToolkit(starchoirCapabilities({ form: (spec, signal) => forms.ask(spec, signal) }), { harness: 'pi' }));
}
