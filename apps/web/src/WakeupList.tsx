import React from 'react';
import { ActionIcon } from './ActionIcon.tsx';
import type { Wakeup } from '../../../packages/protocol/src/wakeups.ts';

function remaining(ms: number) {
  if (ms <= 0) return 'due now';
  const parts: string[] = [];
  for (const [unit, span] of [['w', 604_800_000], ['d', 86_400_000], ['h', 3_600_000], ['m', 60_000]] as const) { const count = Math.floor(ms / span); if (count) { parts.push(`${count}${unit}`); ms -= count * span; } }
  return parts.slice(0, 2).join(' ') || 'under a minute';
}
const cancellable = (status: Wakeup['status']) => status === 'ending' || status === 'waiting' || status === 'resuming';
/** Wake-ups the coordinator will resume this conversation for. */
export function WakeupList({ wakeups, available, cancel }: { wakeups: Wakeup[]; available: boolean; cancel: (ids: string[]) => Promise<void> }) {
  const [flight, setFlight] = React.useState<string[]>([]); const [notice, setNotice] = React.useState('');
  const now = Date.now();
  if (!wakeups.length) return null;
  return <div className="sheet-action-group wakeups" role="group" aria-labelledby="session-actions-wakeups">
    <h3 className="sr-only" id="session-actions-wakeups">Scheduled wake-ups</h3>
    <ul>{wakeups.map(row => <li key={row.id}>
      <span className="wakeup-when" title={new Date(row.dueAt).toLocaleString()}>{new Date(row.dueAt).toLocaleString()} <span className="wakeup-remaining">in {remaining(row.dueAt - now)}</span></span>
      <span className="wakeup-state">{row.status}{row.end ? '' : ' · stays running'}{row.repeat ? ` · repeats every ${remaining(row.repeat.everyMs)}${row.repeat.left ? `, ${row.repeat.left} left` : ''}${row.repeat.until ? `, until ${new Date(row.repeat.until).toLocaleString()}` : ''}` : ''}{row.reason ? ` · ${row.reason}` : ''}</span>
      {row.note && <span className="wakeup-note">{row.note}</span>}
      {cancellable(row.status) && <button type="button" className="sheet-action" aria-label={`Cancel wake-up for ${new Date(row.dueAt).toLocaleString()}`} disabled={!available || flight.includes(row.id)} onClick={async () => {
        setFlight(value => [...value, row.id]); setNotice('');
        try { await cancel([row.id]); } catch { setNotice('Cancellation not confirmed. Check the wake-up list before retrying.'); }
        finally { setFlight(value => value.filter(id => id !== row.id)); }
      }}><ActionIcon name="close" /><span>Cancel</span></button>}
    </li>)}</ul>
    {notice && <p role="alert">{notice}</p>}
  </div>;
}
