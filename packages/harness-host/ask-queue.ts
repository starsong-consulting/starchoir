import { randomUUID } from 'node:crypto';
import { MAX_FRAME, questionRequest, type QuestionRequest, type QuestionResponse } from '../protocol/src/index.ts';
import type { toolQuestion } from './question-form.ts';
import type { NativeMessageBody } from './message-body.ts';

type AskPart = { late: boolean };
type QuestionPart = AskPart & { q: NonNullable<ReturnType<typeof toolQuestion>>; request: QuestionRequest; input?: NativeMessageBody; resolve(value: unknown): void };
const dismissed = (value: unknown) => !!value && typeof value === 'object' && 'cancelled' in value;
export type Asked = { request: QuestionRequest; input?: NativeMessageBody; parts?: AskPart[]; answer(response: QuestionResponse): void; cancel(): void };

/**
 * Requests from Starchoir tools (request_secret, ask_question, ask_form), shown one at a time in arrival order.
 * Questions and forms stay open after their turn ends; an answer that arrives then goes to `late` so the
 * agent gets it as a new message; dismissing it sends nothing. Secret requests are cancelled at turn end.
 */
export function askQueue(show: () => void, late: (what: string, value: unknown) => void) {
  const entries: Asked[] = [];
  function add(entry: Asked) { entries.push(entry); show(); }
  function drop(entry: Asked) { const i = entries.indexOf(entry); if (i < 0) return false; entries.splice(i, 1); show(); return true; }
  function questionAsk(parts: QuestionPart[]): Asked | undefined {
    const single = parts.length === 1 ? parts[0] : undefined;
    const request = single?.request ?? questionRequest.safeParse({ id: randomUUID(), native: { kind: 'form', since: Date.now(), notes: true }, questions: parts.flatMap(part => part.request.questions) }).data;
    if (!request || !single && Buffer.byteLength(JSON.stringify({ v: 1, type: 'question', request })) + 512 > MAX_FRAME) return;
    const settle = (values: unknown[]) => {
      if (!drop(entry)) return;
      parts.forEach((part, i) => { part.input?.close(); if (part.late) { if (!dismissed(values[i])) late(`your ask_question "${part.request.questions[0].question.slice(0, 200)}"`, values[i]); } else part.resolve(values[i]); });
    };
    const entry: Asked = { request, input: single?.input, parts,
      answer(response) {
        if (response.cancelled && !response.answers.length) { entry.cancel(); return; }
        let offset = 0;
        const values = parts.map(part => {
          const n = part.request.questions.length, from = offset; offset += n;
          return part.q.encode(single ? response : { ...response, id: part.request.id, answers: response.answers.filter(a => a.questionIndex >= from && a.questionIndex < from + n).map(a => ({ ...a, questionIndex: a.questionIndex - from })) });
        });
        if (values.every(Boolean)) settle(values);
      },
      cancel() { settle(parts.map(() => ({ cancelled: true }))); } };
    return entry;
  }
  return {
    get head(): Asked | undefined { return entries[0]; },
    add, drop,
    find: (test: (entry: Asked) => boolean) => entries.find(test),
    /** An open request that holds a running tool call, as opposed to a question left open after its turn. */
    waiting: () => entries.some(entry => !entry.parts?.every(part => part.late)),
    endTurn() { for (const entry of [...entries]) if (entry.parts) for (const part of entry.parts) part.late = true; else entry.cancel(); },
    cancelAll() { for (const entry of [...entries]) entry.cancel(); },
    /** A question that is not on screen yet takes the new one into its form while the questions fit. */
    question(q: QuestionPart['q'], request: QuestionRequest, input: NativeMessageBody | undefined, resolve: (value: unknown) => void) {
      const part: QuestionPart = { q, request, input, resolve, late: false };
      const last = entries.length > 1 ? entries.at(-1)! : undefined;
      const merged = last?.parts && !last.input && !input && 'q' in last.parts[0] ? questionAsk([...last.parts as QuestionPart[], part]) : undefined;
      if (merged) entries[entries.length - 1] = merged; else add(questionAsk([part])!);
    },
    form(request: QuestionRequest, title: string, encode: (response: QuestionResponse) => unknown, resolve: (value: unknown) => void) {
      const part: AskPart = { late: false };
      const finish = (value: unknown) => { if (!drop(entry)) return; if (!part.late) resolve(value); else if (!dismissed(value)) late(`your ask_form "${title.slice(0, 200)}"`, value); };
      // The coordinator checks answers with the same validator; one that still fails here shows the form again.
      const entry: Asked = { request, parts: [part], answer(response) { const value = encode(response); if (value) finish(value); else show(); }, cancel() { finish({ cancelled: true }); } };
      add(entry);
    },
  };
}
