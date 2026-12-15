import React from 'react';
import { ActionIcon } from './ActionIcon.tsx';
import { operationName, resultName, type Activity } from './MailActivity.tsx';

/** Agent Mail activity and pending approvals of one session, shown in its own timeline like thread cards. */
export interface MailCard { key: string; at: number; title: string; detail?: string; tone: string; open: () => void }
export const MailCardsContext = React.createContext<(conversation: string) => readonly MailCard[]>(() => []);

type PendingItem = { kind: 'held' | 'access' | 'agent' | 'permission'; id: number; created_at: string; account: string | null; session?: string | null };
const waiting = { held: 'Held message waits for your review', access: 'Draft access waits for your approval', agent: 'New agent waits for your approval', permission: 'Direct send request waits for your approval' };

/** Cards by conversation (machine/localId). Agent Mail times are its own clock; activity without a session stays in the Agent Mail dialog. */
export function mailCards(inbox: { pending: PendingItem[]; activity: Activity[] } | undefined, show: (item?: { kind: PendingItem['kind']; id: number }) => void) {
  const cards = new Map<string, MailCard[]>();
  const add = (session: string | null | undefined, card: MailCard) => { if (!session || Number.isNaN(card.at)) return; const list = cards.get(session) ?? []; list.push(card); cards.set(session, list); };
  for (const row of inbox?.pending ?? []) add(row.session, { key: `mail-${row.kind}-${row.id}`, at: Date.parse(row.created_at), title: waiting[row.kind], detail: row.account ?? undefined, tone: 'warn', open: () => show({ kind: row.kind, id: row.id }) });
  for (const row of inbox?.activity ?? []) {
    const [result, tone] = resultName(row.outcome);
    add(row.session, { key: `mail-activity-${row.id}`, at: Date.parse(row.ts), title: `${operationName(row.operation)}: ${result}`, detail: row.account ?? undefined, tone, open: () => show() });
  }
  for (const list of cards.values()) list.sort((a, b) => a.at - b.at);
  return cards;
}

/** Each card goes before the first group that starts after it, like thread starts. */
export function mailSlots(cards: readonly MailCard[], groups: { entries: { at: number }[] }[], since: number) {
  const slots = new Map<number, MailCard[]>();
  let slot = 0;
  for (const card of cards) {
    if (card.at < since) continue;
    while (slot < groups.length && groups[slot].entries[0].at <= card.at) slot++;
    slots.set(slot, [...(slots.get(slot) ?? []), card]);
  }
  return slots;
}

export function MailCardView({ card }: { card: MailCard }) {
  return <button type="button" className="thread-marker mail-card" data-tone={card.tone} aria-label={`Agent Mail: ${card.title}${card.detail ? `, ${card.detail}` : ''}`} onClick={card.open}>
    <ActionIcon name="mail" />
    <span className="thread-marker-body"><span className="thread-marker-title">Agent Mail: {card.title}</span>{card.detail && <small>{card.detail}</small>}</span>
    <span className="thread-marker-open">Open</span>
  </button>;
}
