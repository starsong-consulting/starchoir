import React from 'react';
import type { SessionFocus } from '../../../packages/protocol/src/focus.ts';
import { OPEN_WORK_STALE_MS } from './open-work.ts';

const age = (ms: number) => ms < 3_600_000 ? `${Math.max(1, Math.round(ms / 60_000))}m` : ms < 86_400_000 ? `${Math.round(ms / 3_600_000)}h` : `${Math.round(ms / 86_400_000)}d`;

/** The session's own open-work entry (shown in Session tools), with one-click follow-ups that queue a normal message. */
export function SessionFocusBar({ focus, canSend, queue, reply, done }: { focus: SessionFocus; canSend: boolean; queue: (text: string) => void; reply: () => void; done: () => Promise<void> }) {
  const [busy, setBusy] = React.useState(false); const [error, setError] = React.useState('');
  if (focus.state === 'idle') return null;
  const elapsed = Date.now() - focus.at;
  const action = focus.state === 'next' ? { label: 'Continue', run: () => queue(`Go ahead with: ${focus.item}`) }
    : focus.state === 'waiting_user' ? { label: 'Reply', run: reply }
    : focus.state === 'waiting_external' ? { label: 'Check again', run: () => queue(`Check whether this is unblocked now: ${focus.item}`) } : undefined;
  async function finish() { setBusy(true); setError(''); try { await done(); } catch { setError('Could not mark it done. Try again.'); } finally { setBusy(false); } }
  return <section className="session-focus" data-state={focus.state} aria-label="Open work">
    <div className="session-focus-head">
      <span className="session-focus-item">{focus.item}</span>
      <time title={new Date(focus.at).toLocaleString(undefined, { hourCycle: 'h23' })}>{elapsed > OPEN_WORK_STALE_MS ? 'Stale · ' : ''}{age(elapsed)}</time>
      {action && <button type="button" disabled={!canSend && action.label !== 'Reply'} onClick={action.run}>{action.label}</button>}
      <button type="button" disabled={busy} onClick={() => void finish()} title="Hide this entry until the agent sets a new one">Done</button>
    </div>
    {focus.later?.length ? <details className="session-focus-later"><summary>Later ({focus.later.length})</summary><ol>{focus.later.map((entry, index) => <li key={index}><span>{entry}</span><button type="button" disabled={!canSend} onClick={() => queue(`Next, work on: ${entry}`)}>Do next</button></li>)}</ol></details> : null}
    {error && <small role="alert">{error}</small>}
  </section>;
}
