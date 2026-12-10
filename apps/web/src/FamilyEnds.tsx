import React from 'react';
import { CommandButton, NotificationCard } from './CommandControls.tsx';

export interface FamilyEnd { id: string; session: string; name: string; busy: { session: string; localId: string; name: string; state: string; pending: boolean; question: boolean }[] }

const activity = (thread: FamilyEnd['busy'][number]) => thread.question || thread.state === 'waiting_for_user' ? 'waiting for input' : thread.state !== 'idle' ? thread.state : 'queued messages';

/** A session was asked to end while some of its threads are busy: it ends with them once they are idle. */
export function FamilyEnds({ ends, call }: { ends: FamilyEnd[]; call: (path: string, body: unknown) => Promise<unknown> }) {
  const [decided, setDecided] = React.useState<Set<string>>(() => new Set());
  const shown = ends.filter(end => !decided.has(end.id));
  if (!shown.length) return null;
  const decide = (id: string, action: 'force' | 'keep') => { setDecided(previous => new Set(previous).add(id)); void call('family-ends', { id, action }).catch(() => {}); };
  return <div className="family-ends" role="region" aria-label="Pending session ends">
    {shown.map(end => <NotificationCard key={end.id} urgent tone="waiting" title={`${end.name} ends when its threads are idle`}>
        <span>Still busy:</span>
        <ul>{end.busy.map(thread => <li key={thread.session}>{thread.name} ({activity(thread)})</li>)}</ul>
        <div className="thread-resume-actions">
          <CommandButton size="sm" onClick={() => decide(end.id, 'keep')}>Keep running</CommandButton>
          <CommandButton size="sm" variant="danger" onClick={() => decide(end.id, 'force')}>End now anyway</CommandButton>
        </div>
    </NotificationCard>)}
  </div>;
}
