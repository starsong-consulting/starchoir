import { SessionHarness } from './SessionHarness.ts';
import { harnessLabel } from '../../../packages/protocol/src/native-harness.ts';
import React, { useEffect, useRef, useState } from 'react';
import type { QuestionRequest, QuestionResponse, Summary } from '../../../packages/protocol/src/index.ts';
import { bodyPage, type BodyCursor } from '../../../packages/protocol/src/message-body.ts';
import { fetchJsonResponse } from './network.ts';

export function RequestReader({ session, id, version, length, label = 'Inspect complete request' }: { session: string; id: string; version: string; length: number; label?: string }) {
  const [page, setPage] = useState<{offset: number; text: string}>(), [error, setError] = useState(false), [loading, setLoading] = useState(false);
  const offsets = useRef<number[]>([]), controller = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => controller.current?.abort(), []);
  async function read(offset: number, back = false) {
    controller.current?.abort(); const active = new AbortController(); controller.current = active;
    setLoading(true); setError(false);
    try {
      const cursor: BodyCursor = {rowId: id, version, offset};
      const query = new URLSearchParams({ ...cursor, session, offset: String(offset) });
      const { response, value } = await fetchJsonResponse(`/api/message-body?${query}`, { credentials: 'same-origin' }, active.signal);
      const p = bodyPage.parse(value);
      if (!response.ok || p.rowId !== id || p.version !== version || p.offset !== offset || offset + p.text.length > length) throw Error();
      if (!active.signal.aborted) { if (back) offsets.current.pop(); else if (page) offsets.current.push(page.offset); setPage(p); }
    } catch { if (!active.signal.aborted) setError(true); }
    finally { if (!active.signal.aborted) setLoading(false); }
  }
  return <details onToggle={e => { if (e.currentTarget.open && !page && !loading) void read(0); }}><summary>{label}</summary>
    {page && <><p>Characters {page.offset + 1} to {page.offset + page.text.length} of {length} (UTF-16)</p><pre style={{whiteSpace:'pre-wrap', overflowWrap:'anywhere'}}>{page.text}</pre></>}
    {error && <p role="alert">Page unavailable. Check the connection before approving.</p>}
    {!page && error && <button type="button" onClick={() => void read(0)}>Retry</button>}
    {!!offsets.current.length && <button type="button" disabled={loading} onClick={() => void read(offsets.current.at(-1)!, true)}>Previous page</button>}
    {page && page.offset + page.text.length < length && <button type="button" disabled={loading} onClick={() => void read(page.offset + page.text.length)}>Next page</button>}
  </details>;
}
export function NativeDialog({ session, request, available, questionRef, answer }: { session?: string; request: QuestionRequest; available: boolean; questionRef: React.RefObject<HTMLElement | null>; answer: (response: QuestionResponse) => Promise<unknown> }) {
  const [now, setNow] = useState(Date.now()); const [status, setStatus] = useState(''); const submitted = useRef(false); const alive = useRef(true);
  useEffect(() => { alive.current = true; const timer = setInterval(() => setNow(Date.now()), 30000); return () => { alive.current = false; clearInterval(timer); }; }, []);
  const minutes = Math.max(0, Math.floor((now - request.native!.since) / 60000));
  const kind = React.useContext(SessionHarness);
  const name = harnessLabel(kind);
  const check = kind ? `Check the ${name} session on its host` : 'Check the terminal';
  const send = async (index: number) => {
    if (submitted.current || request.native?.delivery || !available) return;
    submitted.current = true; setStatus('Sending choice…');
    try { await answer({ id: request.id, answers: [{ questionIndex: 0, selected: [index] }], cancelled: false }); if (alive.current) setStatus(`Choice sent. Waiting for ${name} to close the request.`); }
    catch { if (alive.current) setStatus(`Choice delivery is not confirmed. ${check} before answering again.`); }
  };
  return <section className="native-dialog" ref={questionRef} role="region" aria-label={kind ? `Pending ${name} approval` : 'Pending terminal dialog'}><header><strong>{request.native!.kind === 'confirm' ? 'Confirmation required' : 'Terminal choice required'}</strong><span>Waiting {minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`}</span></header><p className="native-dialog-prompt">{request.questions[0].question}</p>{session && request.native?.inputBody && <RequestReader session={session} id={request.id} {...request.native.inputBody} />}<p>{kind ? `Choose how ${name} should handle this request. If the bridge disconnects or the turn ends, permission is denied.` : 'The terminal and dashboard answer the same request. These choices use the native dialog’s exact meaning.'}{kind === 'agy' && request.questions[0].options.length > 2 && ' The persistent choice also allows future actions covered by that rule.'}{request.native?.blocked?.length ? ' Persistent approvals are terminal-only.' : ''}</p><div className="native-dialog-choices">{request.questions[0].options.map((option, index) => <button type="button" key={index} disabled={!available || submitted.current || !!request.native?.delivery || !!request.native?.blocked?.includes(index)} title={request.native?.blocked?.includes(index) ? 'Persistent approvals are terminal-only' : undefined} onClick={() => void send(index)}>{option.label}</button>)}</div>{(status || request.native?.delivery) && <p role="status">{status || `A choice was submitted. Waiting for ${name} to close the request. ${check} before repeating.`}</p>}{!available && <p role="status">This runtime is not available. {check}.</p>}</section>;
}
export function TerminalUiNotice({ prompt, available = true }: { prompt: NonNullable<Summary['terminalUi']>; available?: boolean }) {
  const [now, setNow] = useState(Date.now()); useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(timer); }, []);
  const minutes = Math.max(0, Math.floor((now - prompt.since) / 60000));
  return <aside className="native-dialog" role="status"><strong>{!available ? 'Last known terminal UI' : prompt.kind === 'custom' ? 'Terminal UI open' : 'Terminal input required'}</strong> · {minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`}<p>{!available ? 'This runtime is not connected. Whether its dialog remains open is unknown; check the terminal.' : prompt.kind === 'custom' ? 'This may be a progress view or a custom approval dialog. If progress has stopped, check the terminal.' : 'This dialog cannot be answered here. Check the terminal. Supported confirmations and choices require the current extension, a validated Pi version and content sharing.'}</p></aside>;
}
