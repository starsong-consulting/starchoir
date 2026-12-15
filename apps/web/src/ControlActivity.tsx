import React from 'react';
import { useHarnessName } from './SessionHarness.ts';
import { CopyIdentifier } from './CopyIdentifier.tsx';
import { Outcome, RecordRow, Section } from './DesignSystem.tsx';

interface Command { id: string; session: string; kind: string; status: string; created: number; }
const names: Record<string, string> = {
  approval_mode: 'Approval mode change', thinking: 'Thinking level change', model: 'Model change', rename: 'Rename session',
  navigate: 'History jump', fork: 'Fork conversation', slash: 'Slash command', new_session: 'New conversation',
  clear_context: 'Clear conversation context', prompt: 'Message', redirect: 'Interrupt & redirect', steer: 'Steering message', follow_up: 'Follow-up message'
};

export function ControlActivity({ session, commands }: { session: string; commands: Command[] }) {
  const name = useHarnessName();
  const history = commands.filter(command => command.session === session).sort((a, b) => b.created - a.created);
  if (!history.length) return null;
  return <Section className="sheet-section command-history" title="Control activity" count={history.length}>
    <p className="ui-meta">Dashboard actions for this session. Receipts confirm delivery, not completion.</p>
    <div className="ui-records">{history.map(({ id, status, kind, created }) => {
      const tone = status === 'invoked' ? 'success' : status === 'accepted' ? 'info' : status === 'uncertain' ? 'warn' : 'danger';
      const result = status === 'invoked' ? kind === 'approval_mode' ? 'Policy confirmed by session bridge' : `Received by ${name}`
        : status === 'accepted' ? `Waiting for ${name}` : status === 'uncertain' ? `Delivery unknown. Check ${name} before retrying.`
        : status === 'rejected_unsupported' ? `${name} does not support this action.` : status.replaceAll('_', ' ');
      return <RecordRow key={id} title={names[kind] ?? kind.replaceAll('_', ' ')}
        meta={<time className="ui-time" dateTime={new Date(created).toISOString()}>{new Date(created).toLocaleString()}</time>}
        status={<Outcome tone={tone}>{result}</Outcome>}>
        <small className="command-receipt-detail"><CopyIdentifier label="Command ID" value={id} display={id.slice(0, 8)} /> · {status}</small>
      </RecordRow>;
    })}</div>
  </Section>;
}
