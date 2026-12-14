import { useHarnessName } from './SessionHarness.ts';
import { ActionIcon, type ActionIconName } from './ActionIcon.tsx';
import React from 'react';
import { unpackComposer } from './composer-content.ts';
import { parseMessageReply } from './message-reply.ts';
import { SafeMarkdown } from './SafeMarkdown.tsx';
import type { QueuedSteering } from './steering.ts';
import type { ContentEntry } from '../../../packages/protocol/src/index.ts';
export interface SubmittedMessage { id: string; session: string; text: string; mode: string; delivery: 'accepted' | 'invoked'; seenPending: boolean; createdAt: number; receivedAt?: number; echoId?: string; }

// Pi assigns its own transcript IDs. Match each echo once, using coordinator dispatch time,
// never the time a browser woke up and discovered the receipt.
export function transcriptEchoes(rows: ContentEntry[], submitted: SubmittedMessage[]) {
  const users = rows.flatMap(({ row, at }) => row.kind === 'message' && row.role === 'user' ? [{ id: row.id, at: at ?? 0, text: row.text.trim() }] : []);
  const matches = new Map<string, string>();
  const ids = new Set(users.map(row => row.id));
  for (const item of submitted) {
    if (item.echoId) matches.set(item.id, item.echoId);
    else if (ids.has(item.id)) matches.set(item.id, item.id);
  }
  const used = new Set(matches.values());
  for (const item of [...submitted].sort((a, b) => a.createdAt - b.createdAt)) {
    if (matches.has(item.id)) continue;
    const text = item.text.trim();
    const echo = users.find(row => !used.has(row.id) && row.at >= item.createdAt && row.text === text);
    if (echo) { matches.set(item.id, echo.id); used.add(echo.id); }
  }
  return matches;
}
const modeLabel = (mode?: string) => mode === 'redirect' ? 'Interrupt & redirect' : mode === 'follow_up' ? 'Follow-up' : mode === 'prompt' ? 'Prompt' : 'Steer';
function QueueContent({ text, uploads, edit, label }: { text: string; uploads?: QueuedSteering['uploads']; edit?: (text: string) => void; label?: string }) {
  const content = React.useMemo(() => unpackComposer(text, uploads), [text, uploads]);
  const reply = content.reply && parseMessageReply(content.reply);
  const [editing, setEditing] = React.useState(false);
  // Messages read as formatted Markdown; a message that can still change becomes a text field on click or tap.
  if (!reply && !content.attachments.length) {
    if (edit && editing) return <textarea rows={Math.min(8, Math.max(2, text.split('\n').length))} aria-label={label} value={text} autoFocus onChange={event => edit(event.target.value)} onBlur={() => setEditing(false)} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); setEditing(false); } }} />;
    return <div className={`queue-text${edit ? ' editable' : ''}`} aria-label={edit ? `${label}, click to edit` : label} {...(edit ? { role: 'button', tabIndex: 0, title: 'Click to edit', onClick: (event: React.MouseEvent) => { if (!(event.target as HTMLElement).closest('a')) setEditing(true); }, onKeyDown: (event: React.KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setEditing(true); } } } : {})}><SafeMarkdown text={text} /></div>;
  }
  return <div className="queue-content">{content.text && <div className="queue-text"><SafeMarkdown text={content.text} /></div>}<div className="queue-context">{reply && <span>Reply to {reply.sender}</span>}{content.attachments.map(item => <span key={item.id} title={item.name}>{item.name}</span>)}</div></div>;
}
function Meta({ icon, mode, status, title }: { icon: ActionIconName; mode: string; status: string; title?: string }) {
  return <span className="queue-meta" title={title}><ActionIcon name={icon} /><span>{modeLabel(mode)} · {status}</span></span>;
}
export function MessageQueue({ local, submitted, edit, recall, resend, remove }: { local: QueuedSteering[]; submitted: SubmittedMessage[]; edit: (id: string, text: string) => void; recall: (id: string) => void; resend: (id: string) => void; remove: (id: string) => void }) {
  const name = useHarnessName(); const [confirming, setConfirming] = React.useState<string>();
  // A long queue scrolls inside a capped box that starts at the newest message; older ones fade out at the top.
  const list = React.useRef<HTMLOListElement>(null); const [clipped, setClipped] = React.useState(false);
  // A coordinator preview can arrive before the send response or its local receipt.
  const seen = new Set(local.map(row => row.id));
  submitted = submitted.filter(row => {
    if (seen.has(row.id)) return false;
    seen.add(row.id); return true;
  });
  const count = local.length + submitted.length;
  React.useLayoutEffect(() => { const node = list.current; if (!node) return; node.scrollTop = node.scrollHeight; setClipped(node.scrollTop > 0); }, [count]);
  if (!count) return null;
  // A header appears only where mode or status changes, so a run of plain queued messages stays compact.
  let previous = '';
  const header = (key: string) => { const show = key !== previous; previous = key; return show; };
  return <section className="message-queue" aria-label="Message queue"><p className="queue-separator"><span>{count} queued · not yet in the conversation</span></p><ol ref={list} className={clipped ? 'clipped' : undefined} onScroll={event => setClipped(event.currentTarget.scrollTop > 0)}>
    {submitted.map(item => { const show = header(`${item.mode}|${item.delivery}`); return <li key={item.id} data-delivery={item.delivery} className={show ? undefined : 'continued'}>
      {show && <Meta icon={item.delivery === 'accepted' ? 'send' : 'check'} mode={item.mode} status={item.delivery === 'accepted' ? 'Sending' : `In ${name}`} title={item.delivery === 'accepted' ? `Awaiting acknowledgement from ${name}` : `Received by ${name}; it cannot be edited or recalled here`} />}
      <QueueContent text={item.text} />
    </li>; })}
    {local.map((item, index) => {
      const uploading = !!item.uploads?.length, attention = uploading && item.uploadStatus === 'attention', uncertain = item.state === 'uncertain';
      const status = uploading ? attention ? 'Needs attention' : 'Uploading' : item.state === 'queued' ? 'Queued' : item.state === 'sending' ? 'Sending' : 'Unconfirmed';
      const icon: ActionIconName = attention || uncertain ? 'warning' : uploading ? 'attach' : item.state === 'sending' ? 'send' : 'task-pending';
      const hint = attention ? 'Upload needs attention. Recall this message, resume or replace its attachments, then send it again.'
        : uploading ? 'Waiting for attachments to upload. Later messages for this session are held.'
        : uncertain ? `Delivery unconfirmed, and later messages wait for it. It clears by itself once it shows up in the conversation. Otherwise send it again, recall it to edit, or dismiss it. If ${name} already has it, sending again delivers it twice.` : '';
      const mode = item.mode === 'prompt' && item.expectedTurnId ? 'redirect' : item.mode ?? 'steer';
      const show = header(`${mode}|${status}`) || !!hint;
      return <li key={item.id} data-delivery={item.state} data-tone={attention || uncertain ? 'warn' : undefined} className={show ? undefined : 'continued'}>
        {show && <Meta icon={icon} mode={mode} status={status} />}
        {confirming === item.id && uncertain ? <span className="queue-actions queue-confirm" role="group" aria-label="Confirm"><small>Dismiss without sending?</small><button type="button" onClick={() => { setConfirming(undefined); remove(item.id); }}>Dismiss</button><button type="button" onClick={() => setConfirming(undefined)}>Cancel</button></span>
          : <span className="queue-actions">
            {uncertain && <button type="button" aria-label="Send again" title="Send this message again" onClick={() => resend(item.id)}><ActionIcon name="resend" /></button>}
            {(item.state === 'queued' || uncertain) && <button type="button" aria-label="Recall" title="Return this message to the composer to edit it" onClick={() => recall(item.id)}><ActionIcon name="recall" /></button>}
            <button type="button" aria-label={uncertain ? 'Dismiss' : 'Remove from queue'} title={uncertain ? 'Dismiss without sending' : 'Remove from queue'} disabled={item.state === 'sending'} onClick={() => uncertain ? setConfirming(item.id) : remove(item.id)}><ActionIcon name="delete" /></button>
          </span>}
        <QueueContent text={item.text} uploads={item.uploads} label={`Queued message ${index + 1}`} edit={item.state === 'queued' && !uploading ? text => edit(item.id, text) : undefined} />
        {hint && <small>{hint}</small>}
      </li>;
    })}
  </ol></section>;
}
