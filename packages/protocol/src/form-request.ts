import { randomUUID } from 'node:crypto';
import { checkFormAnswer, MAX_FORM_FRAME, type FormAnswer, type FormSpec } from './forms.ts';

const clip = (value: string, max: number) => value.length <= max ? value : `${value.slice(0, max - 1)}…`;

/**
 * The question request for a form and the encoder for its answer. questions[0] carries
 * the title for notifications and older dashboards; the form itself is in request.form.
 */
export function formRequest(spec: FormSpec) {
  const request = { id: randomUUID(), questions: [{ question: clip(spec.title, 2048), header: 'Form', multiSelect: false, options: [] }], form: spec };
  const bytes = Buffer.byteLength(JSON.stringify({ v: 1, type: 'question', request }));
  if (bytes + 512 > MAX_FORM_FRAME) return { error: `The form is ${Math.ceil(bytes / 1024)} KiB, more than one ${MAX_FORM_FRAME / 1024} KiB frame. Split it into several forms.` };
  function encode(response: { id: string; cancelled: boolean; form?: FormAnswer }) {
    if (response.id !== request.id) return;
    if (response.cancelled) return { cancelled: true };
    if (!response.form) return;
    const checked = checkFormAnswer(spec, response.form);
    return typeof checked === 'string' ? undefined : checked;
  }
  return { request, encode };
}
