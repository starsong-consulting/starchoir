import React, { useEffect, useState } from 'react';
import type { SessionMailConfig } from '../../../packages/protocol/src/agent-mail.ts';
import { Callout, CommandButton, CommandInput, Select } from './CommandControls.tsx';

type Config = SessionMailConfig & { connected: boolean };
const durations = { once: 'One send attempt', hour: 'One hour', run: 'Until session reload', forever: 'Until revoked' };

export function SessionMail({ session, api }: { session: string; api: (path: string, body: unknown) => Promise<Config> }) {
  const [config, setConfig] = useState<Config>();
  const [account, setAccount] = useState(''), [recipient, setRecipient] = useState('');
  const [all, setAll] = useState(false), [duration, setDuration] = useState('once');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true;
    setError(''); setConfig(undefined);
    void api('agent-mail/session', { session, operation: { action: 'list' } }).then(data => {
      if (current) { setConfig(data); setAccount(data.accounts[0]?.alias ?? ''); }
    }).catch(() => { if (current) setError('Could not load Agent Mail permissions.'); });
    return () => { current = false; };
  }, [session, api, reload]);
  async function change(operation: object) {
    setBusy(true); setError('');
    try {
      setConfig(await api('agent-mail/session', { session, operation }));
      setAll(false); setRecipient(''); setDuration('once');
    } catch { setError('Could not confirm the change. Refresh to check the current permissions.'); }
    finally { setBusy(false); }
  }
  return <section className="sheet-section session-mail" aria-label="Agent Mail">
    <h3>Agent Mail</h3>
    <p>Direct sending skips review for this session only. Deny rules still apply.</p>
    {error && <Callout tone="warn">{error}</Callout>}
    {!config && !error && <p role="status">Loading permissions...</p>}
    {config && <>
      {!config.connected && <Callout tone="warn">Reload this session to load its mail tools.</Callout>}
      {config.disabled && <Callout tone="warn">This session is disabled in Agent Mail.</Callout>}
      <div aria-live="polite">{!config.grants.length ? <p>No direct send permissions.</p> : config.grants.map(g =>
        <div className="session-mail-grant" key={JSON.stringify([g.account, g.recipient])}>
          <span><bdi>{g.account}</bdi> to <bdi>{g.recipient || 'all recipients'}</bdi><br />
            {g.expires ? `Until ${new Date(g.expires).toLocaleString()}` : durations[g.duration]}</span>
          <CommandButton disabled={busy} size="sm" onClick={() => void change({ action: 'revoke', account: g.account, recipient: g.recipient })}>Revoke</CommandButton>
        </div>)}</div>
      {!config.accounts.length ? <p>Add an account in Agent Mail first.</p> : !config.disabled &&
        <form className="sheet-fields" onSubmit={event => {
          event.preventDefault();
          if (!busy && account && (all || recipient.trim())) void change({ action: 'grant', account, recipient: all ? '' : recipient.trim(), duration });
        }}>
          <Select aria-label="Sending account" disabled={busy} value={account} onChange={event => setAccount(event.target.value)}>
            {config.accounts.map(a => <option key={a.alias} value={a.alias}>{a.alias} ({a.email})</option>)}
          </Select>
          <CommandInput type="email" aria-label="Exact recipient" placeholder="Recipient email" value={recipient} disabled={all || busy} required={!all} onChange={event => setRecipient(event.target.value)} />
          <label><input type="checkbox" checked={all} disabled={busy} onChange={event => setAll(event.target.checked)} /> All recipients on this account</label>
          <Select aria-label="Permission duration" disabled={busy} value={duration} onChange={event => setDuration(event.target.value)}>
            {Object.entries(durations).map(([id, title]) => <option key={id} value={id} disabled={id === 'run' && !config.connected}>{title}</option>)}
          </Select>
          <CommandButton type="submit" disabled={busy || (!all && !recipient.trim()) || (duration === 'run' && !config.connected)}>{all ? 'Allow direct send to anyone' : 'Allow direct send'}</CommandButton>
        </form>}
    </>}
    <CommandButton size="sm" variant="ghost" disabled={busy} onClick={() => setReload(n => n + 1)}>Refresh permissions</CommandButton>
  </section>;
}
