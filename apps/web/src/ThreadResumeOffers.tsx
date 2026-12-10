import React from 'react';
import { CommandButton, NotificationCard } from './CommandControls.tsx';

export interface ThreadResumeOffer { id: string; session: string; name: string; from: string; excerpt: string; dueAt: number }

/** An ended thread got a message: the coordinator resumes it when the countdown ends unless the operator declines. */
export function ThreadResumeOffers({ offers, serverOffset = 0, call }: { offers: ThreadResumeOffer[]; serverOffset?: number; call: (path: string, body: unknown) => Promise<unknown> }) {
  const [now, setNow] = React.useState(() => Date.now());
  const [decided, setDecided] = React.useState<Set<string>>(() => new Set());
  React.useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const shown = offers.filter(offer => !decided.has(offer.id));
  if (!shown.length) return null;
  const decide = (id: string, resume: boolean) => { setDecided(previous => new Set(previous).add(id)); void call('thread-resume-offers', { id, resume }).catch(() => {}); };
  return <div className="thread-resume-offers" role="region" aria-label="Thread resume offers">
    {shown.map(offer => {
      const seconds = Math.max(0, Math.ceil((offer.dueAt - (now + serverOffset)) / 1000));
      return <NotificationCard key={offer.id} urgent tone="waiting" title={`${offer.name} has ended`}>
          <span>{offer.from} sent it a message: {offer.excerpt}</span>
          <span>{seconds ? `Resuming it to deliver the message in ${seconds} s.` : 'Resuming it to deliver the message.'}</span>
          <div className="thread-resume-actions">
            <CommandButton size="sm" onClick={() => decide(offer.id, false)}>Don't resume</CommandButton>
            <CommandButton size="sm" variant="primary" onClick={() => decide(offer.id, true)}>Resume now</CommandButton>
          </div>
      </NotificationCard>;
    })}
  </div>;
}
