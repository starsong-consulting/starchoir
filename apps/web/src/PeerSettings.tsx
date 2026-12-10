import { CommandCheck, DialogCopy } from './CommandControls.tsx';
import { FooterSection } from './FooterSection.tsx';
import React, { useState } from 'react';
export function PeerSettings({ machines, update }: { machines: { id: string; label: string; revoked: number; peers?: number }[]; update: (machine: string, enabled: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState(''); const [error, setError] = useState('');
  return <FooterSection className="peer-settings"><summary>Cross-machine messaging</summary><DialogCopy>Allow Pi sessions on these machines to discover and message each other. Messages can start work or modify files, but cannot read other sessions’ transcripts. Enable only machines you trust.</DialogCopy>{machines.filter(machine => !machine.revoked).map(machine => <label key={machine.id}><CommandCheck checked={!!machine.peers} disabled={!!busy} onChange={async event => { const enabled = event.target.checked; if (enabled && !window.confirm(`Allow ${machine.label} to discover and message sessions on other opted-in machines, and receive their messages?`)) return; setBusy(machine.id); setError(''); try { await update(machine.id, enabled); } catch { setError('Change not confirmed. Reload this page to check the setting before trying again.'); } finally { setBusy(''); } }} />{machine.label}</label>)}{error && <p role="status">{error}</p>}</FooterSection>;
}
