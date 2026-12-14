import React from 'react';
import { voiceCode, voicePayload, voiceRequest, type VoiceRequest } from '../../../packages/protocol/src/voice.ts';
import { CommandButton, CommandDialog, DialogCopy } from './CommandControls.tsx';
import { FooterSection } from './FooterSection.tsx';

type Api = (path: string, body?: unknown) => Promise<unknown>;
type Devices = { agent: string; machines: { id: string; label: string }[] };
export function readVoiceLink() {
  const hash = window.location.hash;
  if (!hash.startsWith('#voice=')) return;
  try { return voiceRequest.parse(JSON.parse(decodeURIComponent(hash.slice(7)))); } catch { return; }
}
export function VoiceApproval({ request, api, close }: { request: VoiceRequest; api: Api; close: () => void }) {
  const [code, setCode] = React.useState('');
  const [error, setError] = React.useState('');
  const [state, setState] = React.useState<'ready' | 'busy' | 'approved'>('ready');
  React.useEffect(() => {
    let live = true;
    void crypto.subtle.digest('SHA-256', new TextEncoder().encode(voicePayload(request))).then(bytes => { if (live) setCode(voiceCode(new Uint8Array(bytes))); });
    return () => { live = false; };
  }, [request]);
  async function approve() {
    setState('busy');
    try { await api('voice/approve', request); setState('approved'); }
    catch { setError('Could not approve this request. Check the instance address and start pairing again.'); setState('ready'); }
  }
  return <CommandDialog title="Pair Starchoir Voice" onClose={close}>
    {state === 'approved' ? <><DialogCopy>Approved. Check Voice on your computer for confirmation, then run <code>starchoir-voice start</code>.</DialogCopy><CommandButton onClick={close}>Done</CommandButton></> : <>
      <DialogCopy>Pair <strong>{request.label}</strong> with {window.location.host}? Only approve if you started pairing on this computer and the code matches its terminal.</DialogCopy>
      <p><strong><code>{code}</code></strong></p>
      <DialogCopy>The dashboard can read shared conversations and files, start sessions and run commands as the local user. Cross-machine messaging stays off.</DialogCopy>
      {error && <p role="alert">{error}</p>}
      <CommandButton onClick={close}>Cancel</CommandButton> <CommandButton disabled={!code || state === 'busy' || request.dashboard !== window.location.origin} onClick={() => void approve()}>Codes match, pair computer</CommandButton>
    </>}
  </CommandDialog>;
}
export function VoiceSettings({ api }: { api: Api }) {
  const [data, setData] = React.useState<Devices>();
  const [error, setError] = React.useState('');
  React.useEffect(() => { void api('voice').then(value => setData(value as Devices), () => setError('Cannot load Voice settings.')); }, [api]);
  async function revoke(id: string, label: string) {
    if (!window.confirm(`Disconnect ${label} and revoke its machine key? Local processes will keep running.`)) return;
    try { await api('voice/revoke', { id }); setData(old => old && ({ ...old, machines: old.machines.filter(m => m.id !== id) })); }
    catch { setError('Could not confirm revocation. Reopen Machines to check.'); }
  }
  return <FooterSection><summary>Starchoir Voice</summary>
    <DialogCopy>Connect a computer running macOS, Linux or WSL. Install the agent package and tmux there, then run this command and compare the pairing codes.</DialogCopy>
    {data && <><code>starchoir-voice pair {window.location.origin}{data.agent !== window.location.origin ? ` ${data.agent}` : ''}</code>
      {data.machines.map(m => <p key={m.id}>{m.label} <small>{m.id.slice(0, 8)}</small> <CommandButton onClick={() => void revoke(m.id, m.label)}>Revoke</CommandButton></p>)}
    </>}
    {error && <p role="alert">{error}</p>}
  </FooterSection>;
}
