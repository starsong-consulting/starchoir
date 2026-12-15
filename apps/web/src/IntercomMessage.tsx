import React from 'react';
import type { ContentEntry } from '../../../packages/protocol/src/index.ts';
import { intercomBody } from './intercom.ts';
import { SafeMarkdown } from './SafeMarkdown.tsx';
import { MessageCopy } from './MessageCopy.tsx';
import { MessageHistory } from './SessionTree.tsx';
import { CopyIdentifier } from './CopyIdentifier.tsx';
import { SenderName } from './SenderName.tsx';
import { ThreadActionsContext, threadRelation, threadRowLabel } from './thread-actions.tsx';

export function IntercomMessage({ entry, state, showThread, replyAction, partial }: { partial?: boolean; entry: ContentEntry; state?: string; replyAction?: React.ReactNode; showThread: (id: string) => void }) {
  const article = React.useRef<HTMLElement>(null); const [open, setOpen] = React.useState(false); const [details, setDetails] = React.useState(false);
  const threads = React.useContext(ThreadActionsContext);
  const { row } = entry;
  const thread = row.kind === 'message' ? threadRelation(row.provenance) : undefined;
  if (row.kind !== 'message' || !row.provenance || row.provenance.source !== 'intercom' && !thread) return null;
  const p = row.provenance; const body = intercomBody(row);
  const { label, name } = thread ? threadRowLabel(thread, p.sender.name) : { label: 'Intercom', name: p.sender.name };
  const singleLine = body.replace(/\s+/g, ' ').trim();
  const preview = singleLine.length > 160 ? `${singleLine.slice(0, 159)}…` : singleLine;
  return <article ref={article} className={`message-row custom intercom-row${entry.history ? ' history' : ''}`}>
    <details className="intercom-message" onToggle={event => { setOpen(event.currentTarget.open); if (!event.currentTarget.open) setDetails(false); }}>
      <summary><span className="intercom-label">{label}</span><strong title={p.sender.id}><SenderName sender={p.sender} title={name === p.sender.name ? undefined : name} link={p.source === 'coordinator' && p.trust === 'authenticated'} /></strong><span className="intercom-preview">{!open && (preview || '(empty message)')}</span>{state && <span>{state}</span>}<time dateTime={new Date(entry.at).toISOString()} title={new Date(entry.at).toLocaleString()}>{new Date(entry.at).toLocaleTimeString()}</time></summary>
      {open && <div className="intercom-expanded"><div className="intercom-actions">
        {!thread && (p.threadId || p.id) && <button type="button" onClick={() => showThread(`${p.source}:${p.threadId ?? p.id}`)}>View thread</button>}
        {thread && threads && <button type="button" onClick={() => threads.open(p.sender.id)}>{thread.relation === 'parent' ? 'Open parent' : 'Open thread'}</button>}
        <span className="message-actions">{replyAction}<MessageCopy disabled={partial} text={body} article={article} /><MessageHistory row={row} /></span>
      </div><SafeMarkdown text={body} />{row.truncated && <p className="preview-warning">Shortened here. The terminal has the full text.</p>}
        <details className="intercom-details" onToggle={event => setDetails(event.currentTarget.open)}><summary>Message details</summary>{details && <><dl>
          <dt>Sender</dt><dd><CopyIdentifier label="Sender ID" value={p.sender.id} /></dd><dt>Provenance</dt><dd>{p.trust}</dd>
          {p.id && <><dt>Message</dt><dd><CopyIdentifier label="Message ID" value={p.id} /></dd></>}{p.recipient && <><dt>Recipient</dt><dd><CopyIdentifier label="Recipient ID" value={p.recipient} /></dd></>}
          {p.threadId && <><dt>Thread</dt><dd><CopyIdentifier label="Thread ID" value={p.threadId} /></dd></>}{p.replyTo && <><dt>In reply to</dt><dd><CopyIdentifier label="Reply message ID" value={p.replyTo} /></dd></>}
        </dl><h5>Original message</h5><pre>{row.text}</pre></>}</details>
      </div>}
    </details>
    {(p.trust === 'unverified' || p.expectsReply || entry.history || row.truncated) && <div className="intercom-flags">
      {p.trust === 'unverified' && <strong>Unverified relay</strong>}{p.expectsReply && <span>Reply requested</span>}{entry.history && <span>earlier</span>}{row.truncated && <span>Shortened capture</span>}
    </div>}
  </article>;
}
