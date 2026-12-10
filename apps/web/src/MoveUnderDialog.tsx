import React from 'react';
import { toast } from './CommandControls.tsx';
import { JumpDialog } from './JumpDialog.tsx';
import { canMoveUnder } from './thread-sidebar.ts';
import { threadFamilies, threadTitle, type ThreadSession } from './threads.ts';

type JumpProps = React.ComponentProps<typeof JumpDialog>;
type Row = JumpProps['sessions'][number] & ThreadSession;

/** The keyboard and touch way to reparent: pick the session that `session` moves under. */
export function MoveUnderDialog({ session, sessions, choose, ...props }: Omit<JumpProps, 'sessions' | 'current' | 'title' | 'choose'> & { session: Row; sessions: Row[]; choose: (parent: string) => void }) {
  const targets = React.useMemo(() => { const families = threadFamilies(sessions); return sessions.filter(row => canMoveUnder(families, session, row)); }, [sessions, session]);
  return <JumpDialog {...props} title={`Move "${threadTitle(session)}" under`} sessions={targets} current="" choose={choose} />;
}

/**
 * Move a session under a parent, or detach it with `parent` null, then offer to undo.
 * `move` performs the mutation and rejects when it fails.
 */
export async function moveThread<T extends ThreadSession>(sessions: T[], child: string, parent: string | null, move: (child: string, parent: string | null) => Promise<unknown>) {
  const row = sessions.find(item => item.id === child); if (!row) return;
  const previous = threadFamilies(sessions).parentOf(row); const target = parent === null ? undefined : sessions.find(item => item.id === parent);
  if (parent === null ? !previous : !target) return;
  try { await move(child, parent); } catch (reason) { toast((reason as Error).message || 'Could not move the thread.', { tone: 'danger' }); return; }
  toast(target ? `Moved "${threadTitle(row)}" under "${threadTitle(target)}".` : `Detached "${threadTitle(row)}" from "${threadTitle(previous!)}".`, {
    timeout: 8000, action: { label: 'Undo', run: () => void move(child, previous?.id ?? null).catch(reason => toast((reason as Error).message || 'Could not undo the move.', { tone: 'danger' })) },
  });
}
