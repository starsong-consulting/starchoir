import { randomUUID } from 'node:crypto';
import { MAX_FRAME, MAX_QUESTION_HEADER, questionRequest, type QuestionRequest, type QuestionResponse } from '../protocol/src/index.ts';
import { formRequest } from '../protocol/src/form-request.ts';
import type { FormField, FormValues } from '../protocol/src/forms.ts';
import type { SecretField } from '../protocol/src/files.ts';

type Question = { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] };

const clip = (value: string, max: number) => value.length <= max ? value : `${value.slice(0, max - 1)}…`;

// Long questions are clipped until the request fits a control frame; the complete
// text then travels as the request body so nothing is dropped.
/** notes: the harness can carry per-question notes and a general note back to the agent. */
export function questionForm(kind: 'form', questions: Question[], notes = false) {
  const id = randomUUID(), since = Date.now();
  let max = 2048, clipped = false;
  for (;;) {
    const shown = questions.map(q => ({ ...q, header: clip(q.header, MAX_QUESTION_HEADER), question: clip(q.question, max), options: q.options.map(o => ({ label: clip(o.label, 60), description: clip(o.description, max) })) }));
    clipped ||= shown.some((q, i) => q.question !== questions[i].question || q.options.some((o, j) => o.description !== questions[i].options[j].description));
    const parsed = questionRequest.safeParse({ id, native: { kind, since, ...(notes ? { notes: true as const } : {}) }, questions: shown });
    if (!parsed.success) return;
    if (Buffer.byteLength(JSON.stringify({ v: 1, type: 'question', request: parsed.data })) + 512 <= MAX_FRAME || max <= 16) {
      return { request: parsed.data, ...(clipped ? { full: questions.map((q, i) => [`Question ${i + 1}: ${q.question}`, ...q.options.map((o, j) => `  ${j + 1}. ${o.label}${o.description && o.description !== o.label ? `: ${o.description}` : ''}`)].join('\n')).join('\n\n') } : {}) };
    }
    max = Math.floor(max / 2); clipped = true;
  }
}

// Claude Code's AskUserQuestion: answers go back as updatedInput.answers, keyed by
// question text, with multiple selections joined by ", ".
export function claudeQuestion(input: Record<string, any>) {
  const raw = input.questions;
  if (!Array.isArray(raw) || !raw.length || raw.length > 4) return;
  const questions: Question[] = [];
  for (const q of raw) {
    if (!q || typeof q.question !== 'string' || !q.question || !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4) return;
    if (q.options.some((o: any) => !o || typeof o.label !== 'string' || !o.label)) return;
    questions.push({ question: q.question, header: typeof q.header === 'string' ? q.header : '', multiSelect: q.multiSelect === true,
      options: q.options.map((o: { label: string; description?: unknown }) => ({ label: o.label, description: typeof o.description === 'string' && o.description ? `${o.label}: ${o.description}` : o.label.length > 60 ? o.label : '' })) });
  }
  if (new Set(questions.map(q => q.question)).size !== questions.length) return;
  const form = questionForm('form', questions, true);
  if (!form) return;
  function encode(response: QuestionResponse): Record<string, any> | 'declined' | undefined {
    if (response.id !== form!.request.id) return;
    if (response.cancelled) return response.answers.length ? undefined : 'declined';
    if (response.answers.length !== questions.length) return;
    const answers: Record<string, string> = {};
    for (const [i, q] of questions.entries()) {
      const a = response.answers.find(a => a.questionIndex === i), custom = a?.custom?.trim();
      if (!a || new Set(a.selected).size !== a.selected.length || a.selected.some(j => !q.options[j]) ||
          (!a.selected.length && !custom) || (!q.multiSelect && (a.selected.length > 1 || a.selected.length && custom))) return;
      answers[q.question] = [...a.selected.map(j => raw[i].options[j].label as string), ...(custom ? [custom] : [])].join(', ');
    }
    // AskUserQuestion takes notes as annotations keyed by question text; it has no general note, so that joins the first question's.
    const general = response.globalNote?.trim();
    const annotations: Record<string, { notes: string }> = {};
    for (const [i, q] of questions.entries()) {
      const notes = [i === 0 && general ? `General note: ${general}` : '', response.answers.find(a => a.questionIndex === i)?.notes?.trim() ?? ''].filter(Boolean).join('\n');
      if (notes) annotations[q.question] = { notes };
    }
    return { ...input, answers, ...(Object.keys(annotations).length ? { annotations } : {}) };
  }
  return { request: form.request as QuestionRequest, full: form.full, encode };
}

// Codex request_user_input: answers go back keyed by question id. Questions without
// options are free-text and use the form's own-answer field.
export function codexQuestion(raw: any) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 4) return;
  const ids: string[] = [], questions: Question[] = [];
  for (const q of raw) {
    const options = q?.options ?? [];
    if (!q || typeof q.id !== 'string' || typeof q.question !== 'string' || !q.question || q.isSecret || !Array.isArray(options) || options.length > 4 || options.length === 1 || options.some((o: any) => !o || typeof o.label !== 'string' || !o.label)) return;
    ids.push(q.id);
    questions.push({ question: q.question, header: typeof q.header === 'string' ? q.header : '', multiSelect: false,
      options: options.map((o: { label: string; description?: unknown }) => ({ label: o.label, description: typeof o.description === 'string' && o.description ? `${o.label}: ${o.description}` : o.label.length > 60 ? o.label : '' })) });
  }
  if (new Set(ids).size !== ids.length) return;
  const form = questionForm('form', questions);
  if (!form) return;
  function encode(response: QuestionResponse) {
    if (response.id !== form!.request.id || response.globalNote) return;
    if (response.cancelled) return response.answers.length ? undefined : { answers: {} };
    if (response.answers.length !== questions.length) return;
    const answers: Record<string, { answers: string[] }> = {};
    for (const [i, q] of questions.entries()) {
      const a = response.answers.find(a => a.questionIndex === i), custom = a?.custom?.trim();
      if (!a || a.notes || a.selected.length > 1 || a.selected.some(j => !q.options[j]) || (!a.selected.length && !custom) || (a.selected.length && custom)) return;
      answers[ids[i]] = { answers: custom ? [a.custom!] : [raw[i].options[a.selected[0]].label] };
    }
    return { answers };
  }
  return { request: form.request as QuestionRequest, full: form.full, encode };
}

type CodexAnswers = Record<string, { answers: string[] }>;
// Codex requests the compact form cannot show (secret input, more than four questions or
// options) become an ask_form form; secret questions go to the masked secret form instead.
export function codexForm(raw: any) {
  if (!Array.isArray(raw) || !raw.length || new Set(raw.map(q => q?.id)).size !== raw.length) return;
  for (const q of raw) if (!q || typeof q.id !== 'string' || typeof q.question !== 'string' || !q.question || (q.options != null && (!Array.isArray(q.options) || q.options.some((o: any) => !o || typeof o.label !== 'string' || !o.label)))) return;
  const open: any[] = raw.filter(q => !q.isSecret);
  const secrets = raw.filter(q => q.isSecret).map((q, i) => ({ id: q.id as string, field: { name: `codex-input-${i + 1}`, label: clip(q.header || q.question, 120), ...(q.header ? { description: clip(q.question, 2048) } : {}) } satisfies SecretField }));
  const fields: FormField[] = open.flatMap((q, i): FormField[] => {
    const options: { label: string; description?: unknown }[] = q.options ?? [];
    const head: FormField[] = q.header ? [{ type: 'section', label: q.header }] : [];
    if (!options.length) return [...head, { type: 'textarea', name: `q${i}`, label: q.question, required: true }];
    return [...head, { type: 'radio', name: `q${i}`, label: q.question, required: !q.isOther, options: options.map((o, j) => ({ value: String(j), label: o.label, ...(typeof o.description === 'string' && o.description ? { description: o.description } : {}) })) },
      ...(q.isOther ? [{ type: 'text', name: `q${i}-other`, label: 'Other answer' } satisfies FormField] : [])];
  });
  const answers = (values: FormValues): CodexAnswers => Object.fromEntries(open.map((q, i) => {
    const other = String(values[`q${i}-other`] ?? '').trim(), value = values[`q${i}`];
    return [q.id, { answers: other ? [other] : typeof value !== 'string' || !value ? [] : q.options?.length ? [q.options[Number(value)].label] : [value] }];
  }));
  if (!fields.length) return { secrets };
  const f = formRequest({ title: open.length === 1 ? 'Codex has a question' : 'Codex has questions', fields });
  if ('error' in f) return;
  const check = f.encode;
  function encode(response: QuestionResponse): { answers: CodexAnswers; cancelled?: true } | undefined {
    const value = check(response);
    return !value ? undefined : 'cancelled' in value ? { answers: {}, cancelled: true } : { answers: answers(value.values) };
  }
  return { form: { request: f.request as QuestionRequest, full: undefined, encode }, secrets };
}

// Starchoir's own ask_question tool for harnesses without a usable native form. Questions
// without options are free text. Each answer lists the chosen labels, then any own answer.
export function toolQuestion(raw: unknown) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 4) return;
  const questions: Question[] = [];
  for (const q of raw) {
    const options = q?.options ?? [];
    if (!q || typeof q.question !== 'string' || !q.question.trim() || !Array.isArray(options) || options.length === 1 || options.length > 4 || options.some((o: any) => !o || typeof o.label !== 'string' || !o.label)) return;
    questions.push({ question: q.question, header: typeof q.header === 'string' ? q.header : '', multiSelect: q.multiSelect === true && options.length > 0,
      options: options.map((o: { label: string; description?: unknown }) => ({ label: o.label, description: typeof o.description === 'string' && o.description ? `${o.label}: ${o.description}` : o.label.length > 60 ? o.label : '' })) });
  }
  const form = questionForm('form', questions, true);
  if (!form) return;
  function encode(response: QuestionResponse) {
    if (response.id !== form!.request.id) return;
    if (response.cancelled) return response.answers.length ? undefined : { cancelled: true };
    if (response.answers.length !== questions.length) return;
    const answers = [];
    for (const [i, q] of questions.entries()) {
      const a = response.answers.find(a => a.questionIndex === i), custom = a?.custom?.trim();
      if (!a || new Set(a.selected).size !== a.selected.length || a.selected.some(j => !q.options[j]) || (!a.selected.length && !custom) || (!q.multiSelect && a.selected.length + (custom ? 1 : 0) > 1)) return;
      answers.push({ question: q.question, answers: [...a.selected.map(j => (raw as any[])[i].options[j].label as string), ...(custom ? [custom] : [])], ...(a.notes?.trim() ? { notes: a.notes.trim() } : {}) });
    }
    return { answers, ...(response.globalNote?.trim() ? { note: response.globalNote.trim() } : {}) };
  }
  return { request: form.request as QuestionRequest, full: form.full, encode };
}
