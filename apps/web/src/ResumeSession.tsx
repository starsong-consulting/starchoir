import { harnessLabel, nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';
import React from 'react';
import { useDisclosureFocus } from './useDisclosureFocus.ts';
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
export function resumeCommand(cwd: string, localId: string, sessionFile?: string) { return `cd -- ${quote(cwd)} && pi --session ${quote(sessionFile || localId)}`; }
export function ResumeSession({ cwd, localId, sessionFile, machine, onResume, onRequest, unavailable }: { cwd: string; localId: string; sessionFile?: string; machine: string; unavailable?: string; onRequest?: (id: string) => void; onResume?: (id: string) => Promise<{ status: string; tmuxSession: string }> }) {
  const harness = nativeIdentity(localId)?.harness;
  const processName = harnessLabel(harness);
  const [notice, setNotice] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [launched, setLaunched] = React.useState(false);
  const request = React.useRef<string | undefined>(undefined);
  const inFlight = React.useRef(false);
  const alive = React.useRef(true);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function resume() {
    if (!onResume || inFlight.current || launched) return;
    inFlight.current = true;
    request.current ??= crypto.randomUUID();
    onRequest?.(request.current);
    setSending(true);
    try {
      let result = await onResume(request.current);
      // Accepted remote requests are queried by the same durable ID, never replayed.
      for (let n = 0; n < 20 && ['accepted', 'launching'].includes(result.status); n++) {
        await new Promise(resolve => setTimeout(resolve, 500));
        if (!alive.current) return;
        result = await onResume(request.current);
      }
      setLaunched(['launched', 'accepted', 'launching'].includes(result.status));
      setNotice(result.status === 'launched' ? `Started. Opening when ${processName} connects. Attach on ${machine} with: tmux attach -t ${result.tmuxSession}` : ['accepted', 'launching'].includes(result.status) ? `Requested. Waiting for ${processName} on ${machine} to connect. Check tmux if it does not appear.` : result.status === 'rejected_existing' ? `A tmux session already exists on ${machine}: ${result.tmuxSession}. Check the original ${processName} process before resuming.` : `Resume ${result.status}. Check the original ${processName} process and tmux on ${machine} before trying again.`);
    } catch { setNotice(`Resume not confirmed. Check the original ${processName} process and tmux. Trying again checks the same request; it does not resend an unconfirmed launch.`); }
    finally { inFlight.current = false; if (alive.current) setSending(false); }
  }
  const command = resumeCommand(cwd, localId, sessionFile);
  const popover = useDisclosureFocus('input', true);
  const more = harness ? <p>Check the {processName} bridge in tmux on <strong>{machine}</strong>. If it is still running, let it reconnect. Resume only after it exits. Session ID: <code>{localId}</code></p>
    : <details {...popover}><summary>More info</summary><div className="resume-panel"><p>On <strong>{machine}</strong>, reconnect an existing Pi terminal with <code>/starchoir connect</code>. If Pi has exited, run:</p><div><input aria-label="Resume command" readOnly value={command} onFocus={event => event.target.select()} /><button type="button" onClick={async () => { try { await navigator.clipboard.writeText(command); setNotice('Resume command copied.'); } catch { setNotice('Select and copy the command above.'); } }}>Copy resume command</button></div></div></details>;
  return <section className="resume-session" aria-label="Resume stopped session">
    <div className="resume-text"><strong>This session is not running.</strong>{onResume ? !harness && <small>Resume on {machine} only if the original {processName} process has exited.</small> : <small>{unavailable ?? 'Automatic resume is unavailable.'}</small>}{harness && more}</div>
    <div className="resume-actions">{!harness && more}{onResume && <button type="button" className="primary" disabled={sending || launched} onClick={() => void resume()}>{sending ? 'Starting…' : launched ? 'Resume requested' : 'Resume now'}</button>}</div>
    {notice && <p role="status">{notice}</p>}
  </section>;
}
