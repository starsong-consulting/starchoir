import React from 'react';
import { nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';
import { CommandDialog } from './CommandControls.tsx';
import { HarnessMark } from './HarnessMark.tsx';
import { openWork, type OpenWorkSession } from './open-work.ts';

const age = (ms: number) => ms < 3_600_000 ? `${Math.max(1, Math.round(ms / 60_000))}m` : ms < 86_400_000 ? `${Math.round(ms / 3_600_000)}h` : `${Math.round(ms / 86_400_000)}d`;
const stamp = (at: number) => new Date(at).toLocaleString(undefined, { hourCycle: 'h23', dateStyle: 'medium', timeStyle: 'short' });

export function OpenWorkDialog<T extends OpenWorkSession>({ sessions, name, open, done, close }: { sessions: T[]; name: (session: T) => string; open: (session: T) => void; done: (session: T) => Promise<void>; close: () => void }) {
  const now = Date.now(); const { groups, idle } = openWork(sessions, now);
  const [busy, setBusy] = React.useState<string>(); const [error, setError] = React.useState('');
  async function finish(session: T) {
    setBusy(session.id); setError('');
    try { await done(session); } catch { setError(`Could not mark ${name(session)} as done. Try again.`); } finally { setBusy(undefined); }
  }
  return <CommandDialog title="Open items" onClose={close} className="open-work-dialog" size="lg" footer={<small>{idle.length ? `${idle.length} ${idle.length === 1 ? 'session reports' : 'sessions report'} nothing open. ` : ''}Agents set these entries; Done hides one until the agent sets a new one.</small>}>
    {error && <p role="alert" className="open-work-error">{error}</p>}
    {!groups.length && <p className="open-work-empty">No session has open work.</p>}
    {groups.map(group => <section key={group.state} className="open-work-group" aria-label={group.title}>
      <h3>{group.title} <span className="open-work-count">{group.entries.length}</span></h3>
      <ul>{group.entries.map(({ session, focus, stale }) => <li key={session.id} className={stale ? 'is-stale' : undefined}>
        <div className="open-work-head">
          <button type="button" className="open-work-session" onClick={() => open(session)}><HarnessMark harness={nativeIdentity(session.localId)?.harness} /><span>{name(session)}</span></button>
          <time dateTime={new Date(focus.at).toISOString()} title={stamp(focus.at)}>{stale && <span className="open-work-stale">Stale · </span>}{age(now - focus.at)}</time>
          <button type="button" className="open-work-done" disabled={!!busy} aria-label={`Mark ${name(session)} done`} onClick={() => void finish(session)}>Done</button>
        </div>
        <p className="open-work-item">{focus.item}</p>
        {focus.later?.length ? <details className="open-work-later"><summary>Later ({focus.later.length})</summary><ol>{focus.later.map((entry, index) => <li key={index}>{entry}</li>)}</ol></details> : null}
      </li>)}</ul>
    </section>)}
  </CommandDialog>;
}
