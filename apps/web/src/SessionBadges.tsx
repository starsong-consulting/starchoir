import React from 'react';
import { Chip } from './CommandControls.tsx';
import { RemoteMark } from './LinkedSessions.tsx';

/** The marks after a session name, shared by sidebar rows and pane headers. */
export function SessionBadges({ remote, attention, fresh, providerIssue }: { remote?: string; attention?: boolean; fresh?: boolean; providerIssue?: string }) {
  return <>
    {remote && <RemoteMark host={remote} />}
    {attention && <span className="session-badge" role="img" aria-label="Needs attention" title="Needs attention"><Chip tone="danger">!</Chip></span>}
    {fresh && <span className="session-badge" role="img" aria-label="New session" title="New session"><Chip tone="accent">New</Chip></span>}
    {providerIssue && <span className="session-badge" role="img" aria-label="Provider request needs attention" title={`Last request: ${providerIssue.replaceAll('_', ' ')}`}><Chip tone="danger">!</Chip></span>}
  </>;
}
