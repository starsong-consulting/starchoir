import React, { useEffect, useState } from 'react';
import { recordResult, type ConversationRecord } from '../../../packages/protocol/src/conversation-records.ts';

export function ConversationCards({ session, load }: { session: string; load: (session: string, signal: AbortSignal) => Promise<unknown> }) {
  const [cards, setCards] = useState<ConversationRecord[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void load(session, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      const result = recordResult.parse(data);
      if (result.kind === 'records') setCards(result.records);
      else setFailed(true);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [session, load]);
  if (failed) return <p>Linked cards unavailable.</p>;
  if (!cards?.length) return null;
  return <section aria-label="Linked Bretto cards"><h3>Linked Bretto cards</h3><ul>{cards.map(({ key, value }) =>
    <li key={key}><a href={`https://bretto.org/${value.workspaceId}/boards/${value.boardId}/card/${value.cardId}`} target="_blank" rel="noopener noreferrer">{value.label ?? `Card ${value.cardId}`}</a></li>)}</ul></section>;
}
