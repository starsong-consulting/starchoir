import { z } from 'zod/v4';
import type { QuestionResponse } from '../protocol/src/index.ts';
import { questionForm } from './question-form.ts';

// Only agy's ask_question form. Do not submit defaults, credentials or arbitrary
// elicitation schemas through the nonsecret question UI.
const title = z.string().min(1);
const choices = z.array(z.strictObject({ const: z.string().min(1), title })).min(2).max(4);
const field = z.union([
  z.strictObject({ type: z.literal('string'), title, oneOf: choices }),
  z.strictObject({ type: z.literal('array'), title, items: z.strictObject({ anyOf: choices }) }),
]);
const other = z.strictObject({ type: z.literal('string'), title, description: z.string() });
const schema = z.strictObject({ type: z.literal('object'), properties: z.record(z.string(), z.unknown()) });

export function agyQuestion(raw: unknown) {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return;
  const props = parsed.data.properties, count = Object.keys(props).length / 2;
  if (!Number.isInteger(count) || count < 1 || count > 4) return;
  const fields: { key: string; multi: boolean; options: z.infer<typeof choices>; question: string }[] = [];
  for (let i = 1; i <= count; i++) {
    const key = `q${i}`, selection = field.safeParse(props[key]);
    if (!selection.success || !other.safeParse(props[`${key}_other`]).success) return;
    const f = selection.data, multi = f.type === 'array', options = multi ? f.items.anyOf : f.oneOf;
    if (new Set(options.map(o => o.const)).size !== options.length) return;
    fields.push({ key, multi, options, question: f.title });
  }
  const form = questionForm('form', fields.map(f => ({
    question: f.question, header: 'Antigravity', multiSelect: f.multi,
    options: f.options.map(o => ({ label: o.title, description: o.title.length > 60 ? o.title : '' })),
  })));
  if (!form) return;
  const { request, full } = form;
  function encode(response: QuestionResponse) {
    if (response.id !== request.id || response.globalNote) return;
    if (response.cancelled) return response.answers.length ? undefined : { action: 'decline' };
    if (response.answers.length !== fields.length) return;
    const content: Record<string, string | string[]> = {};
    for (const [i, f] of fields.entries()) {
      const a = response.answers.find(a => a.questionIndex === i);
      if (!a || a.notes || new Set(a.selected).size !== a.selected.length || a.selected.some(j => !f.options[j]) ||
          (!a.selected.length && !a.custom?.trim()) || (!f.multi && (a.selected.length > 1 || a.selected.length && a.custom))) return;
      const ids = a.selected.map(j => f.options[j].const);
      if (ids.length) content[f.key] = f.multi ? ids : ids[0];
      if (a.custom?.trim()) content[`${f.key}_other`] = a.custom;
    }
    return { action: 'accept', content };
  }
  return { request, full, encode };
}
