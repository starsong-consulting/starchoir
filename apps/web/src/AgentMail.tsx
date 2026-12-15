import React, { useEffect, useRef, useState } from 'react';
import { Callout, CommandButton, CommandDialog, IconButton, toast } from './CommandControls.tsx';
import { Facts, Outcome, RecordRow, Section } from './DesignSystem.tsx';
import { IMPORTANT_OUTCOMES, MailActivity, MailTime, operationName, resultName, type Activity } from './MailActivity.tsx';
import { ActionIcon } from './ActionIcon.tsx';
import type { MailReview as Review } from '../../../packages/protocol/src/agent-mail.ts';

type Kind = Review['kind'];
type Item = { kind: Kind; id: number };
type Pending = Item & { created_at: string; agent: string; account: string | null; session?: string | null; subject?: string; recipient?: string; reason?: string };
type Inbox = { pending: Pending[]; activity: Activity[] };
type Call = (path: string, body?: unknown, signal?: AbortSignal) => Promise<any>;
const label = { held: 'Held message', access: 'Draft access', agent: 'New agent', permission: 'Direct send request' };
const sections = { held: 'Held messages', access: 'Access requests', agent: 'Agents awaiting approval', permission: 'Direct send requests' };
const identity = (item: Item) => `${item.kind}-${item.id}`;
const choices = { held: ['discard', 'send'], access: ['deny', 'hour'], agent: ['reject', 'approve'], permission: ['deny', 'once', 'hour', 'run', 'forever'] } as const;
const actions = { once: 'Allow once', run: 'Until session reload', forever: 'Allow until revoked', discard: 'Discard message', send: 'Send message', deny: 'Deny', hour: 'Allow for one hour', reject: 'Reject agent', approve: 'Approve with defaults' };
const completed = { once: 'Allowed one send attempt.', run: 'Allowed until this session reloads.', forever: 'Allowed until revoked.', discard: 'Message discarded.', send: 'Message sent.', deny: 'Access denied.', hour: 'Access granted for one hour.', reject: 'Agent rejected.', approve: 'Agent approved with default permissions.' };
type Choice = keyof typeof actions;

export function useAgentMail(version: number | undefined, api: Call) {
  const [inbox, setInbox] = useState<Inbox>();
  const [open, setOpen] = useState(false), [item, setItem] = useState<Item>();
  const [offline, setOffline] = useState(false), [reload, setReload] = useState(0);
  const last = useRef<Inbox | undefined>(undefined);
  const [link] = useState(() => new URLSearchParams(window.location.search).get('mail'));
  const handled = useRef(false);
  const show = (row?: Item) => { setItem(row); setOpen(true); };
  const queueOpen = open && !item;
  useEffect(() => {
    if (version === undefined) { last.current = undefined; setInbox(undefined); setOpen(false); return; }
    if (!handled.current && link) {
      handled.current = true;
      const match = /^(held|access|agent|permission)-([1-9]\d{0,15})$/.exec(link);
      if (match) show({ kind: match[1] as Kind, id: Number(match[2]) });
    }
    const controller = new AbortController();
    void api(queueOpen ? 'agent-mail/queue' : 'agent-mail', undefined, controller.signal).then((next: Inbox) => {
      if (controller.signal.aborted) return;
      setOffline(false); setInbox(next);
      const prev = last.current; last.current = next;
      if (!prev || queueOpen || !document.hasFocus()) return;
      const requests = next.pending.filter(row => !prev.pending.some(old => identity(old) === identity(row) && old.created_at === row.created_at));
      // Only approvals and refusals or failures interrupt; what a rule allows shows in the session's timeline and the activity list.
      const events = next.activity.filter(row => row.id > (prev.activity[0]?.id ?? 0) && IMPORTANT_OUTCOMES.has(row.outcome));
      const first = requests[0], event = events[0];
      if (first || event) toast(first ? `Agent Mail: ${requests.length === 1 ? label[first.kind] : `${requests.length} requests`} awaiting approval` :
        `Agent Mail: ${event.agent ?? 'Agent'} · ${operationName(event.operation)} · ${resultName(event.outcome)[0]}${events.length > 1 ? ` (+${events.length - 1})` : ''}`,
        { timeout: first ? 15000 : 6000, action: { label: first ? 'Review' : 'Activity', run: () => { if (!document.querySelector('.mail-dialog[open]')) show(requests.length === 1 ? first : undefined); } } });
    }).catch(() => { if (!controller.signal.aborted) setOffline(true); });
    return () => controller.abort();
  }, [version, api, reload, link, queueOpen]);
  const count = inbox?.pending.length;
  const refresh = () => setReload(x => x + 1);
  return {
    inbox, show,
    trigger: version !== undefined && <IconButton icon="mail" label={count ? `Agent Mail, ${count} pending` : 'Agent Mail'} count={count || undefined} onClick={() => show()} />,
    dialog: version !== undefined && open && (item ? <MailReview key={identity(item)} item={item} api={api} offline={offline} refresh={refresh} back={() => setItem(undefined)} close={() => setOpen(false)} /> :
      <CommandDialog title="Agent Mail" size="lg" className="mail-dialog" onClose={() => setOpen(false)} headerActions={<IconButton icon="reload" label="Refresh Agent Mail" onClick={refresh} />}>
        {offline ? <Callout tone="warn" title="Agent Mail is unavailable">The queue may be out of date.</Callout> : !inbox && <p role="status">Loading Agent Mail...</p>}
        {inbox && <>
          {!inbox.pending.length && !offline && <Outcome tone="success">No pending approvals</Outcome>}
          {(['held', 'permission', 'access', 'agent'] as const).map(kind => {
            const rows = inbox.pending.filter(row => row.kind === kind);
            return rows.length ? <Section key={kind} title={sections[kind]} count={rows.length}>
              <div className="ui-records">{rows.map(row => {
                const title = kind === 'held' ? row.subject ?? `Message from ${row.agent}` : row.agent;
                return <RecordRow key={identity(row)} title={<bdi>{title || '(no subject)'}</bdi>}
                  meta={<>{kind === 'held' && <><bdi>{row.agent}</bdi> · </>}{row.account && <><bdi>{row.account}</bdi> · </>}<MailTime value={row.created_at} />
                    {row.recipient && <> · To <bdi>{row.recipient}</bdi></>}{kind === 'access' && ' · Read your drafts'}{kind === 'permission' && ' · Send without review'}</>}
                  status={kind === 'held' && <Outcome tone="warn">{row.reason || 'Held'}</Outcome>}
                  action={<CommandButton disabled={offline} aria-label={`Review ${title || 'message'}`} onClick={() => setItem({ kind, id: row.id })}>Review <ActionIcon name="chevron-right" /></CommandButton>} />;
              })}</div>
            </Section> : null;
          })}
          <MailActivity rows={inbox.activity} />
        </>}
      </CommandDialog>)
  };
}

function MailReview({ api, item, offline, refresh, back, close }: { api: Call; item: Item; offline: boolean; refresh: () => void; back: () => void; close: () => void }) {
  const [review, setReview] = useState<Review>(), [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<Choice>(), [result, setResult] = useState<{ tone: 'success' | 'warn' | 'danger'; text: string }>();
  useEffect(() => {
    const controller = new AbortController();
    void api('agent-mail/preview', { kind: item.kind, id: item.id }, controller.signal).then(setReview).catch(error => {
      if (!controller.signal.aborted) setResult({ tone: 'warn', text: error.status === 409 ? 'No longer pending. Return to the queue.' : 'Could not load this review.' });
    });
    return () => controller.abort();
  }, [api, item]);
  async function decide() {
    if (!choice || !review || busy || offline || result) return;
    setBusy(true);
    try {
      const response = await api('agent-mail/decide', { ticket: review.ticket, choice });
      if (response.status === 'failed') setResult({ tone: 'danger', text: 'Delivery failed or is uncertain. Check the Agent Mail outbox before retrying.' });
      else if (response.refused?.length) setResult({ tone: 'warn', text: `Sent with rejected recipients: ${response.refused.join(', ')}` });
      else setResult({ tone: 'success', text: completed[choice] });
    } catch (error) {
      setResult({ tone: 'danger', text: (error as {status?: number}).status === 409 ? 'Review expired, changed or already handled. Reopen from the queue.' : 'Outcome unknown. Check Agent Mail before retrying.' });
    } finally { setBusy(false); refresh(); }
  }
  const confirming = choice && !result;
  return <CommandDialog key={confirming ? 'confirm' : result ? 'result' : 'review'} title={confirming ? `${actions[choice]}?` : label[item.kind]} size="lg" className="mail-dialog"
    onClose={() => { if (!busy) { if (confirming) setChoice(undefined); else close(); } }}
    footer={<div className="ui-actions">
      {confirming ? <>
        <CommandButton data-initial-focus disabled={busy} onClick={() => setChoice(undefined)}>Cancel</CommandButton>
        <CommandButton variant={['reject','discard','deny'].includes(choice) ? 'danger' : 'primary'} disabled={busy || offline} onClick={() => void decide()}>{busy ? 'Submitting...' : `Confirm: ${actions[choice]}`}</CommandButton>
      </> : <>
        <CommandButton variant="ghost" onClick={back}><ActionIcon name="back" />Back to queue</CommandButton>
        {review && !result && choices[review.kind].filter(action => action !== 'run' || (review.kind === 'permission' && review.runtime)).map((action, index) => <CommandButton key={action} disabled={offline} variant={index === 1 ? 'primary' : 'ghost'} onClick={() => setChoice(action)}>{actions[action]}</CommandButton>)}
      </>}
    </div>}>
    {result ? <Callout tone={result.tone}>{result.text}</Callout> : <>
      {offline && <Callout tone="warn">Agent Mail is unavailable. Decisions are paused.</Callout>}
      {!review ? <p role="status">Loading review...</p> : confirming && review.kind === 'held' ? <Facts entries={[
        ['Subject', review.subject || '(no subject)'], ['From', review.sender], ['All recipients', review.envelope.join(', ')], ['Attachments', review.attachments.length]
      ]} /> : <MailPreview review={review} />}
    </>}
  </CommandDialog>;
}

function MailPreview({ review: r }: { review: Review }) {
  if (r.kind === 'permission') return <Section title={r.agent}>
    <Callout tone="warn">Send immediately without manual or timed review. Explicit deny rules still apply.</Callout>
    <Facts entries={[
      ['Account', r.account], ['Recipient', r.recipient || 'All recipients'],
      ['Scope', r.session ? `This session only: ${r.session}` : 'Everyone using this agent token'],
      ['Reason', r.reason || 'No reason given']
    ]} />
  </Section>;
  if (r.kind !== 'held') return <Section title={r.agent}>
    {r.kind === 'agent' ? <p>Default permissions allow reads and drafts. Outgoing mail is held for review.</p> :
      <p>Allow access to your own drafts on <strong>{r.account}</strong> for one hour.</p>}
    {r.reason && <Facts entries={[[r.kind === 'agent' ? 'Description' : 'Reason', r.reason]]} />}
  </Section>;
  return <article className="mail-letter">
    <header><Outcome tone="warn">{r.reason || 'Held for review'}</Outcome><span className="ui-meta"><bdi>{r.agent}</bdi> · <bdi>{r.account}</bdi></span></header>
    <h3><bdi>{r.subject || '(no subject)'}</bdi></h3>
    <Facts entries={[
      ['From', r.sender], ['To', r.to.join(', ')], ['Cc', r.cc.join(', ')], ['Bcc', r.bcc.join(', ')], ['Delivery recipients', r.envelope.join(', ')]
    ]} />
    <div className="mail-letter-text" dir="auto">{r.text || '(no message text)'}</div>
    {r.html && <details><summary>Inspect HTML source</summary><pre>{r.html}</pre></details>}
    {!!r.attachments.length && <Section title="Attachments" count={r.attachments.length}>
      <div className="ui-records">{r.attachments.map(a => <RecordRow key={a.index} title={<bdi>{a.filename || 'Unnamed'}</bdi>} meta={`${a.content_type} · ${a.size.toLocaleString()} bytes`} />)}</div>
    </Section>}
  </article>;
}
