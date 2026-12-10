import React from 'react';
import { CommandButton, CommandInput, DialogCopy } from './CommandControls.tsx';
import { claudeLoginOperation, claudeLoginResult, type ClaudeLoginOperation, type ClaudeLoginResult } from '../../../packages/protocol/src/claude-login-schema.ts';

type Target = {id:string; label:string; harnesses?:readonly string[]};
const messages = {
  loading:'Checking Claude Code authentication…', 'signed-in':'The launcher reports that Claude Code is signed in.',
  'signed-out':'Claude Code is signed out on this launcher.', starting:'Requesting a Claude sign-in link…',
  waiting:'Continue on Claude’s website, then paste the full one-time response below.', verifying:'Waiting for the CLI to finish and checking its status…',
  failed:'The CLI could not complete this sign-in. Check status before retrying.', terminal:'The CLI did not emit its hosted manual sign-in link and response prompt.',
  expired:'The sign-in attempt expired.', busy:'Another administrator has a sign-in in progress.', unknown:'Claude Code authentication status is unknown.',
  unavailable:'This launcher is unavailable. Check status before starting another sign-in.', disabled:'Claude Code login is unavailable on this launcher.',
  forbidden:'Administrator and launcher permissions are required.',
};
export function ClaudeHostLogin({machine,bound}:{machine:Target;bound?:string}) {
  const [result,setResult] = React.useState<ClaudeLoginResult|{state:'loading'|'forbidden'}>({state:'loading'});
  const [busy,setBusy] = React.useState(false), [invalid,setInvalid] = React.useState(false);
  const launcher = React.useRef<string>(bound), epoch = React.useRef(0), input = React.useRef<HTMLInputElement>(null);
  const request = React.useCallback(async (operation:ClaudeLoginOperation) => {
    const id = ++epoch.current; setBusy(true);
    try {
      const r = await fetch('/api/claude-login',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({machine:machine.id, launcher:launcher.current, operation})});
      if (!r.ok) { if (id === epoch.current) setResult({state:r.status === 401 || r.status === 403 ? 'forbidden' : 'unavailable'}); return; }
      const data = await r.json(), next = claudeLoginResult.parse(data.result);
      if (id !== epoch.current) return;
      launcher.current = bound ?? data.launcher;
      setResult(next);
    } catch { if (id === epoch.current) setResult({state:'unavailable'}); }
    finally { if (id === epoch.current) setBusy(false); }
  },[machine.id,bound]);
  React.useEffect(() => { void request({action:'status'}); return () => { ++epoch.current; }; },[request]);
  React.useEffect(() => {
    if (busy || !('job' in result)) return;
    const timer = setTimeout(() => void request({action:'status'}), 2000); return () => clearTimeout(timer);
  },[busy,result,request]);
  function submit() {
    if (!input.current || result.state !== 'waiting') return;
    const response = input.current.value.trim(); input.current.value = '';
    const op = claudeLoginOperation.safeParse({action:'submit',job:result.job,response});
    if (!op.success || response.split('#')[1] !== new URL(result.url).searchParams.get('state')) { setInvalid(true); return; }
    setInvalid(false); void request(op.data);
  }
  return <><p role="status">{messages[result.state]}</p>
    {result.state === 'waiting' && <><a href={result.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Open official Claude sign-in</a>
      <DialogCopy>Review the requested permissions on Claude's website. Approve only a login you started for {machine.label}. Never paste a URL, password, cookie or token here.</DialogCopy>
      <label>One-time Claude response <CommandInput type="password" ref={input} autoComplete="off" spellCheck={false} maxLength={2048} /></label>
      {invalid && <p role="alert">Use the full response from this sign-in attempt.</p>}
      <CommandButton disabled={busy} onClick={submit}>Submit response</CommandButton></>}
    {'job' in result ? <CommandButton disabled={busy} onClick={() => void request({action:'cancel',job:result.job})}>Cancel Claude login</CommandButton> : <>
      {['signed-in','signed-out','failed','expired','unknown'].includes(result.state) && <CommandButton disabled={busy} onClick={() => { setInvalid(false); void request({action:'start'}); }}>Sign in to Claude Code</CommandButton>}
      <CommandButton disabled={busy} onClick={() => { void request({action:'status'}); }}>Check Claude status</CommandButton></>}

  </>;
}
