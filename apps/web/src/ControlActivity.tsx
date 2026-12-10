import { useHarnessName } from './SessionHarness.ts';
import React from 'react';
import { CopyIdentifier } from './CopyIdentifier.tsx';
interface Command { id: string; session: string; kind: string; status: string; created: number; }
const names: Record<string, string> = { approval_mode: 'Approval mode change', thinking: 'Thinking level change', model: 'Model change', rename: 'Rename session', navigate: 'History jump', fork: 'Fork conversation', slash: 'Slash command', new_session: 'New conversation', prompt: 'Message', redirect: 'Interrupt & redirect', steer: 'Steering message', follow_up: 'Follow-up message' };
export function ControlActivity({ session, commands }: { session: string; commands: Command[] }) {
  const name = useHarnessName();
  const history = commands.filter(command => command.session === session).sort((a, b) => b.created - a.created);
  if (!history.length) return null;
  return <section className="sheet-section command-history" aria-labelledby="control-activity-heading"><h3 id="control-activity-heading">Control activity · {history.length}</h3><p>Dashboard actions for this session, not conversation messages. Model and thinking selections appear here too. Receipts confirm delivery, not completion.</p><ul>{history.map(command => <li key={command.id}><div><strong>{names[command.kind] ?? command.kind.replaceAll('_', ' ')}</strong><time dateTime={new Date(command.created).toISOString()}>{new Date(command.created).toLocaleString()}</time></div><span>{command.status === 'invoked' ? command.kind === 'approval_mode' ? 'Policy confirmed by session bridge' : `Received by ${name}` : command.status === 'accepted' ? `Waiting for ${name}` : command.status === 'uncertain' ? `Delivery unknown. Check ${name} before retrying.` : command.status === 'rejected_unsupported' ? `${name} does not support this action.` : command.status.replaceAll('_', ' ')}</span><small className="command-receipt-detail"><CopyIdentifier label="Command ID" value={command.id} display={command.id.slice(0, 8)} /> · {command.status}</small></li>)}</ul></section>;
}
