import React from 'react';
import { SessionMentionLink } from './SafeMarkdown.tsx';
import { sessionForAddress, sessionIdentity } from './session-link.ts';
import { SessionMentionSource } from './SessionMentionInput.tsx';

/** The sender's current session name: messages keep the name it had when it sent them. `id` is machine/localId or machine/runtime/localId. */
export function currentSenderName(id: string, fallback: string, sessions: readonly { id: string; machine: string; localId: string }[], name: (id: string) => string) {
  const parts = id.split('/'); if (parts.length < 2) return fallback;
  const machine = parts[0], localId = parts.at(-1);
  const row = sessions.find(item => item.machine === machine && item.localId === localId);
  return row ? name(row.id) || fallback : fallback;
}

export function SenderName({ sender, link, title }: { sender: { id: string; name: string }; link?: boolean; title?: string }) {
  const source = React.useContext(SessionMentionSource);
  if (source && link) {
    const [machine, localId] = sender.id.split('/');
    const address = sessionIdentity(sender.id) ?? { machine, localId };
    const session = sessionForAddress(address, source.sessions);
    if (session) return <SessionMentionLink address={address}>{source.name(session.id) || title || sender.name}</SessionMentionLink>;
  }
  return <>{title ?? (source ? currentSenderName(sender.id, sender.name, source.sessions, source.name) : sender.name)}</>;
}
