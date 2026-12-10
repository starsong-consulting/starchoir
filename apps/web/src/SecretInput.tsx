import React, { useEffect, useRef, useState } from 'react';
import { fileApi } from './files.ts';
import { MAX_SECRET_CHARS, type SecretField } from '../../../packages/protocol/src/files.ts';
import type { QuestionRequest, QuestionResponse } from '../../../packages/protocol/src/index.ts';
import { useHarnessName } from './SessionHarness.ts';
import { SafeMarkdown } from './SafeMarkdown.tsx';

function duration(ttlMs: number) {
  const minutes = Math.max(1, Math.round(ttlMs / 60_000));
  return minutes >= 1440 && minutes % 1440 === 0 ? `${minutes / 1440} day${minutes === 1440 ? '' : 's'}` : minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}` : `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

export function SecretDialog({ session, request, available, questionRef, cancel }: { session: string; request: QuestionRequest; available: boolean; questionRef: React.RefObject<HTMLElement | null>; cancel: (response: QuestionResponse) => Promise<unknown> }) {
  // Values are keyed by field name; the single-secret form uses the empty key.
  const [values, setValues] = useState<Record<string, string>>({});
  const [replacing, setReplacing] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState('');
  const controller = useRef<AbortController | undefined>(undefined);
  const secret = request.secret === true ? undefined : request.secret;
  const fields = secret?.fields; const name = secret?.name; const harness = useHarnessName();
  useEffect(() => () => controller.current?.abort(), []);
  const locked = sending || submitted;
  const reused = (field: SecretField) => !!field.stored && !replacing.has(field.name);
  const ready = fields ? fields.every(field => values[field.name] || field.optional || reused(field)) : !!values[''];
  const control = (key: string, id: string, kind: SecretField['input']) => {
    const common = { id, name: id, autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, maxLength: MAX_SECRET_CHARS, value: values[key] ?? '', disabled: locked, onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValues(current => ({ ...current, [key]: event.target.value })) };
    // Password managers can ignore "off" on password fields.
    const ignore = { 'data-1p-ignore': 'true', 'data-lpignore': 'true', 'data-bwignore': 'true' };
    if (kind === 'multiline') return <textarea {...common} {...ignore} rows={6} autoComplete="off" />;
    return <input {...common} {...ignore} type={kind === 'text' ? 'text' : 'password'} autoComplete={kind === 'text' ? 'off' : 'new-password'} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />;
  };
  const singleId = `private-secret-${request.id}`;
  return <section className="questionnaire secret-dialog" ref={questionRef} aria-label="Private secret request">
    <h2>{fields ? 'Secrets requested' : 'Secret requested'}</h2>{secret?.prompt ? <SafeMarkdown text={secret.prompt} /> : <p>{request.questions[0].question}</p>}
    {fields
      ? <p className="muted">Values stay out of chat and input recovery. {harness} receives only private file paths. Each value is stored under its name and reused for later requests in this conversation.</p>
      : <p className="muted">The value stays out of chat and input recovery. {harness} receives only a private file path.{name ? ` Stored as “${name}” and reused for later requests in this conversation.` : ''} The file is removed after {duration(secret?.ttlMs ?? 3_600_000)}.</p>}
    {fields ? fields.map(field => {
      const id = `${singleId}-${field.name}`;
      return <div className="secret-field" key={field.name}>
        <label htmlFor={id}>{field.label}{field.optional ? ' (optional)' : ''}</label>
        {field.description && <SafeMarkdown text={field.description} />}
        {reused(field)
          ? <p className="muted">Already stored as “{field.name}”. It will be reused. <button type="button" disabled={locked} onClick={() => setReplacing(current => new Set(current).add(field.name))}>Replace</button></p>
          : <>{control(field.name, id, field.input)}
            <p className="muted">Stored as “{field.name}”, removed after {duration(field.ttlMs ?? 3_600_000)}.{field.stored && <> <button type="button" disabled={locked} onClick={() => { setReplacing(current => { const next = new Set(current); next.delete(field.name); return next; }); setValues(({ [field.name]: _dropped, ...rest }) => rest); }}>Keep stored value</button></>}</p></>}
      </div>;
    }) : <><label htmlFor={singleId}>Secret value</label>{control('', singleId, undefined)}</>}
    <button type="button" disabled={!available || locked || !ready} onClick={async () => {
      const active = new AbortController(); controller.current = active; setSending(true); setNotice('');
      try {
        const result = await fileApi(session, fields
          ? { kind: 'secrets', requestId: request.id, values: fields.filter(field => values[field.name] && !reused(field)).map(field => ({ name: field.name, value: values[field.name] })) }
          : { kind: 'secret', requestId: request.id, value: values[''] }, active.signal);
        if (!result.complete || !fields && !result.path) throw new Error('Unconfirmed');
        if (active.signal.aborted) return;
        setValues({}); setSubmitted(true); setNotice(fields ? 'Secrets provided privately.' : 'Secret provided privately.');
      } catch { if (!active.signal.aborted) setNotice('Secret storage was not confirmed. Check the session before retrying.'); }
      finally { if (!active.signal.aborted) setSending(false); }
    }}>{sending ? 'Storing…' : fields ? 'Provide secrets' : 'Provide secret'}</button>
    <button type="button" disabled={!available || locked} onClick={async () => {
      setValues({}); setSending(true);
      try { await cancel({ id: request.id, cancelled: true, answers: [] }); setSubmitted(true); setNotice('Secret request declined.'); }
      catch { setNotice('Cancellation was not confirmed. Check the session before retrying.'); }
      finally { setSending(false); }
    }}>Decline</button>
    <p role="status">{notice}</p>
  </section>;
}
