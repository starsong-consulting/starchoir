import React, { useRef, useState } from 'react';
import { RichTextarea } from './RichTextarea.tsx';
import { InlineMarkdown } from './SafeMarkdown.tsx';
import type { QuestionRequest, QuestionResponse } from '../../../packages/protocol/src/index.ts';
import { RequestReader } from './NativeDialog.tsx';
import { useHarnessName } from './SessionHarness.ts';
import { QuestionFieldToggle } from './QuestionFieldToggle.tsx';

export function AgyQuestion({ session, request, available, questionRef, answer }: {
  session?: string; request: QuestionRequest; available: boolean; questionRef: React.RefObject<HTMLElement | null>;
  answer: (response: QuestionResponse) => Promise<unknown>;
}) {
  const [values, setValues] = useState(() => request.questions.map(() => ({ selected: [] as number[], custom: '', notes: '' })));
  const [note, setNote] = useState(''); const notes = request.native?.notes === true;
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const toggle = (field: string) => setExpanded(prev => ({ ...prev, [field]: !prev[field] }));
  const sent = useRef(false), [status, setStatus] = useState(''), name = useHarnessName();
  const locked = !available || sent.current || !!request.native?.delivery;
  function change(i: number, value: typeof values[number]) {
    setValues(prev => prev.map((v, j) => i === j ? value : v));
  }
  async function send(cancelled: boolean) {
    if (locked || sent.current) return;
    sent.current = true; setStatus(`Submitting to ${name}…`);
    const answers = cancelled ? [] : values.map(({ selected, custom, notes: text }, questionIndex) => ({ questionIndex, selected, ...(custom.trim() ? { custom } : {}), ...(notes && text.trim() ? { notes: text.trim() } : {}) }));
    try { await answer({ id: request.id, answers, cancelled, ...(!cancelled && notes && note.trim() ? { globalNote: note.trim() } : {}) }); setStatus(`Submitted. Waiting for ${name}.`); }
    catch { setStatus('Delivery is uncertain. Check the session before taking further action.'); }
  }
  return <section className="questionnaire" ref={questionRef} aria-label={`${name} question`}><h2>{name} is asking you</h2>
    <p>Answer this request here. Do not enter credentials. The message composer sends a separate turn.</p>
    {session && request.native?.inputBody && <RequestReader session={session} id={request.id} label="Read the complete question" {...request.native.inputBody} />}
    {request.questions.map((q, i) => <fieldset disabled={locked} key={i}><legend><div className="question-heading"><span className="question-text"><InlineMarkdown text={q.question} /></span><span className="question-answer-tools">
      <QuestionFieldToggle kind="answer" index={i} open={!!expanded[`answer/${i}`]} value={values[i].custom} toggle={() => toggle(`answer/${i}`)} />
      {notes && <QuestionFieldToggle kind="note" index={i} open={!!expanded[`note/${i}`]} value={values[i].notes} toggle={() => toggle(`note/${i}`)} />}
    </span></div></legend>
      {q.options.map((o, j) => <label className="question-option" key={j}><input type={q.multiSelect ? 'checkbox' : 'radio'} name={`${request.id}/${i}`} checked={values[i].selected.includes(j)} onChange={e => change(i, {
        selected: !q.multiSelect ? [j] : e.target.checked ? [...values[i].selected, j] : values[i].selected.filter(v => v !== j),
        custom: q.multiSelect ? values[i].custom : '', notes: values[i].notes,
      })} /><span>{o.description && o.description !== o.label ? <><strong><InlineMarkdown text={o.label} /></strong><small><InlineMarkdown text={o.description} /></small></> : <InlineMarkdown text={o.label} />}</span></label>)}
      {expanded[`answer/${i}`] && <label className="question-custom">Your own answer{q.options.length && !q.multiSelect ? ' (instead of a choice)' : ''}<RichTextarea disabled={locked} value={values[i].custom} onChange={text => change(i, { custom: text, selected: q.multiSelect || !text.trim() ? values[i].selected : [], notes: values[i].notes })}/></label>}
      {notes && expanded[`note/${i}`] && <label className="question-custom">Note for this question (optional)<RichTextarea disabled={locked} value={values[i].notes} onChange={text => change(i, { ...values[i], notes: text })}/></label>}
    </fieldset>)}
    {notes && expanded.global && <label className="question-custom">Global note (optional)<RichTextarea disabled={locked} value={note} onChange={text => setNote(text)}/></label>}
    <div className="question-actions"><button type="button" disabled={locked || values.some(v => !v.selected.length && !v.custom.trim())} onClick={() => void send(false)}>Submit answers</button>
      <button type="button" disabled={locked} onClick={() => void send(true)}>Decline</button>
      {notes && <QuestionFieldToggle kind="note" open={!!expanded.global} value={note} toggle={() => toggle('global')} />}</div>
    <p role="status">{status || (request.native?.delivery ? `Already submitted. Waiting for ${name}.` : !available ? 'Disconnected. Reconnect to answer this request.' : '')}</p>
  </section>;
}
