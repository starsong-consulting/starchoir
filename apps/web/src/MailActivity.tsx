import React, { useState } from 'react';
import { CommandButton, CommandInput, CommandSelect, EmptyState } from './CommandControls.tsx';
import { DataTable, Outcome, Section, type Tone } from './DesignSystem.tsx';

export type Activity = { id: number; ts: string; agent: string | null; operation: string; account: string | null; outcome: string; session?: string | null };
/** Outcomes worth interrupting for: a refusal or a failure. Allowed and held actions are not; a hold shows as a pending approval. */
export const IMPORTANT_OUTCOMES = new Set(['deny', 'forbidden', 'failed', 'error']);
const operations: Record<string, string> = {
  list: 'List messages', read: 'Read message', search: 'Search', folders: 'List folders', attachment: 'Read attachment',
  send: 'Send message', reply: 'Reply', forward: 'Forward', release: 'Release message', discard: 'Discard message',
  draft_list: 'List drafts', draft_read: 'Read draft', draft_create: 'Create draft', draft_edit: 'Edit draft',
  draft_delete: 'Delete draft', draft_send: 'Send draft', save_as_draft: 'Save as draft'
};
const results: Record<string, [string, Tone]> = {
  allow: ['Allowed', 'success'], sent: ['Sent', 'success'], hold: ['Held', 'warn'], approval_pending: ['Pending', 'warn'],
  deny: ['Denied', 'danger'], forbidden: ['Blocked', 'danger'], failed: ['Failed', 'danger'], error: ['Error', 'danger']
};
const humanize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ');
export const operationName = (value: string) => operations[value] ?? humanize(value);
export const resultName = (value: string): [string, Tone] => results[value] ?? [humanize(value), 'neutral'];
export function MailTime({ value }: { value: string }) {
  const date = new Date(value), today = date.toDateString() === new Date().toDateString();
  return <time className="ui-time" dateTime={value} title={date.toLocaleString()}>{date.toLocaleString(undefined, {
    ...(today ? {} : { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  })}</time>;
}

type Group = Activity & { entries: Activity[] };
// Collapse adjacent bursts of successful reads only. Never obscure distinct decisions or writes.
export function groupActivity(rows: Activity[]) {
  const groups: Group[] = [];
  for (const row of rows) {
    const group = groups.at(-1);
    if (group && row.outcome === 'allow' && ['list', 'read', 'search', 'folders', 'draft_read', 'draft_list'].includes(row.operation)
      && group.agent === row.agent && group.account === row.account && group.operation === row.operation && group.outcome === row.outcome
      && Math.abs(Date.parse(group.ts) - Date.parse(row.ts)) <= 60_000) group.entries.push(row);
    else groups.push({ ...row, entries: [row] });
  }
  return groups;
}

export function MailActivity({ rows }: { rows: Activity[] }) {
  const [query, setQuery] = useState(''), [filter, setFilter] = useState(''), [expanded, setExpanded] = useState(false);
  const groups = groupActivity(rows).filter(row => {
    const [label, tone] = resultName(row.outcome);
    if (filter === 'attention' && !['danger', 'warn'].includes(tone)) return false;
    if (filter === 'sent' && row.outcome !== 'sent' && !(['send', 'forward', 'reply', 'draft_send'].includes(row.operation) && row.outcome === 'allow')) return false;
    return [row.agent, row.account, operationName(row.operation), label].join(' ').toLowerCase().includes(query.trim().toLowerCase());
  });
  const count = groups.reduce((total, group) => total + group.entries.length, 0);
  return <Section title="Recent activity" count={count} tools={rows.length > 0 && <>
    <CommandInput type="search" aria-label="Filter mail activity" placeholder="Agent, account or action" value={query} onChange={event => setQuery(event.target.value)} />
    <CommandSelect aria-label="Activity type" value={filter} onChange={event => setFilter(event.target.value)}>
      <option value="">All activity</option><option value="attention">Holds and problems</option><option value="sent">Sent mail</option>
    </CommandSelect>
  </>}>
    {!groups.length ? <EmptyState title={rows.length ? 'No matching activity' : 'No activity yet'} actions={!!rows.length &&
      <CommandButton onClick={() => { setQuery(''); setFilter(''); }}>Clear filters</CommandButton>} /> : <>
      <DataTable label="Agent Mail activity" rows={expanded ? groups : groups.slice(0, 10)} rowKey={row => row.id} columns={[
        { title: 'When', width: '16%', cell: row => <MailTime value={row.ts} /> },
        { title: 'Agent', cell: row => <strong><bdi>{row.agent || 'Unknown'}</bdi></strong> },
        { title: 'Action', width: '24%', cell: row => row.entries.length === 1 ? operationName(row.operation) :
          <details className="mail-burst"><summary>{operationName(row.operation)} <span>×{row.entries.length}</span></summary>
            <ol>{row.entries.map(entry => <li key={entry.id}><MailTime value={entry.ts} /></li>)}</ol>
          </details> },
        { title: 'Account', cell: row => <bdi>{row.account || 'None'}</bdi> },
        { title: 'Result', width: '17%', cell: row => { const [label, tone] = resultName(row.outcome); return <Outcome tone={tone}>{label}</Outcome>; } }
      ]} />
      {groups.length > 10 && <CommandButton variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : `Show ${groups.length - 10} more rows`}</CommandButton>}
    </>}
  </Section>;
}
