import React from 'react';
import { ClaudeHostLogin } from './ClaudeLogin.tsx';
import { CommandButton, CommandInput, DialogCopy, Select } from './CommandControls.tsx';
import { FooterSection, FooterDialogContext } from './FooterSection.tsx';
import { loginResult, officialLoginUrl, type LoginOperation, type LoginResult } from '../../../packages/protocol/src/provider-login-schema.ts';

type Target = {id:string;label:string;harnesses?:readonly string[]};
const names:Record<string,string> = {'native:claude':'Claude Code','native:agy':'Antigravity','native:gemini':'Gemini CLI','native:vibe':'Mistral Vibe','native:codex':'Codex CLI','pi:openai-codex':'OpenAI Codex','pi:openai':'OpenAI (ChatGPT subscription)','pi:github-copilot':'GitHub Copilot','pi:kimi-coding':'Kimi Code','pi:meta':'Meta','pi:radius':'Radius','pi:xai':'xAI','pi:anthropic':'Anthropic','pi:openrouter':'OpenRouter'};
async function request(machine:string, launcher:string|undefined, operation:LoginOperation) {
  const r = await fetch('/api/provider-login',{method:'POST',cache:'no-store',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({machine:machine || undefined,launcher,operation})});
  if (!r.ok) throw Error(r.status === 401 || r.status === 403 ? 'Administrator permission required.' : 'Launcher unavailable.');
  const data = await r.json();
  return {result:loginResult.parse(data.result),launcher:data.launcher as string|undefined};
}
export function ProviderLoginPanel({targets = []}:{targets?:readonly Target[]}) {
  const [open,setOpen] = React.useState(React.useContext(FooterDialogContext)), [machine,select] = React.useState('');
  const target = targets.find(t=>t.id === machine);
  return <FooterSection onToggle={e=>setOpen(e.currentTarget.open)}><summary>Provider login</summary>{open && <>
    <div className="command-form-field"><span className="command-form-label" aria-hidden="true">Login host</span><Select aria-label="Login host" value={machine} onChange={e=>select(e.target.value)}><option value="">Coordinator account (Pi only)</option>{targets.map(t=><option key={t.id} value={t.id}>{t.label} ({t.id.slice(0,8)})</option>)}</Select></div>
    {(!machine || target) ? <Host key={machine} machine={machine} target={target}/> : <p>Selected launcher disconnected.</p>}
  </>}</FooterSection>;
}
function Host({machine,target}:{machine:string;target?:Target}) {
  const [ids,setIds] = React.useState<string[]>([]),[launcher,bind] = React.useState<string>(),[selected,select] = React.useState(''),[notice,setNotice] = React.useState('Checking installed providers…');
  const [revision,retry] = React.useReducer(n=>n+1,0);
  React.useEffect(()=>{let active = true;
    void request(machine,undefined,{action:'inventory'}).then(({result,launcher})=>{
      if (!active) return;
      const ids = result.state === 'inventory' ? result.providers : target?.harnesses?.includes('claude') ? ['native:claude'] : [];
      setIds(ids); bind(launcher); select(''); setNotice(result.state !== 'inventory' ? 'Launcher does not report provider inventory.' : result.piAvailable ? '' : 'No compatible Pi OAuth registry found.');
    },err=>{if(active) setNotice(err.message === 'Administrator permission required.' ? err.message : 'Launcher inventory unavailable.');}); return ()=>{active=false;};
  },[machine,revision]);
  return <>{notice && <p role="status">{notice}</p>}{!!ids.length && <div className="command-form-field"><span className="command-form-label" aria-hidden="true">Credential store and provider</span><Select aria-label="Credential store and provider" value={selected} placeholder="Select a provider" onChange={e=>select(e.target.value)}>{ids.map(id=><option key={id} value={id}>{`${id.startsWith('pi:') ? 'Pi' : 'Native CLI'}: ${names[id] ?? id}`}</option>)}</Select></div>}
    {selected && <DialogCopy>{selected.startsWith('pi:') ? 'Pi saves this OAuth login in its own credential store' : 'This signs in the native CLI account, separate from Pi'} on {target?.label ?? 'the coordinator host'}. Approve only sign-ins you started.</DialogCopy>}
    {selected === 'native:claude' && target ? <ClaudeHostLogin machine={target} bound={launcher}/> : selected && <Flow key={`${selected}/${launcher}`} machine={machine} launcher={launcher} provider={selected}/>}
    <div className="dialog-actions-inline"><CommandButton size="sm" onClick={()=>{select('');setIds([]);retry();}}>Refresh provider inventory</CommandButton></div></>;
}
function Flow({machine,launcher,provider}:{machine:string;launcher?:string;provider:string}) {
  const [result,setResult] = React.useState<LoginResult>({state:'idle'}),[busy,setBusy] = React.useState(true),[error,setError]=React.useState('');
  const epoch = React.useRef(0), input = React.useRef<HTMLInputElement>(null);
  const call = React.useCallback(async (op:LoginOperation) => {
    const n = ++epoch.current; setBusy(true);
    try { const {result} = await request(machine,launcher,op); if (n === epoch.current) {setError('');setResult(result);} }
    catch (e) {if (n === epoch.current) {setResult({state:'unavailable'});setError(e instanceof Error && e.message === 'Administrator permission required.' ? e.message : 'Status unavailable.');}}
    finally {if (n === epoch.current) setBusy(false);}
  },[machine,launcher,provider]);
  React.useEffect(()=>{void call({action:'status',provider});return ()=>{epoch.current++;};},[call]);
  React.useEffect(()=>{if (busy || result.state !== 'pending') return; const t=setTimeout(()=>void call({action:'status',provider}),1500);return ()=>clearTimeout(t);},[result,busy,call,provider]);
  const p = result.state === 'pending' ? result : undefined, prompt=p?.prompt;
  const answer = (value:string) => { if (prompt && p) void call({action:'answer',provider,job:p.job,step:prompt.step,value}); };
  return <><p role="status">{error || ({idle:'Ready to start sign-in.',pending:'Sign-in in progress. For a remote host, prefer device code or copy-code when offered.',complete:'Login completed on this host.',failed:'Login failed or expired.',busy:'Another sign-in is in progress on this launcher.',unavailable:'Selected launcher or attempt is unavailable.',unsupported:result.state === 'unsupported' ? {provider:'No web adapter for this installed provider.',prompt:'The runtime requested an unrecognized OAuth input.',link:'The provider returned an unrecognized sign-in website.',device:'No recognized device verification URL and user code were offered.',google:'The CLI did not offer a hosted Google authorization link and code prompt.',method:provider === 'native:vibe' ? 'Update Mistral Vibe to use delegated browser sign-in.' : 'The CLI did not advertise ACP Google authentication.'}[result.issue] : '',unknown:'Account status unknown.', 'signed-in':provider.startsWith('pi:') ? 'Pi has a saved OAuth credential.' : 'The CLI reports signed in.', 'signed-out':provider.startsWith('pi:') ? 'Pi has no saved OAuth credential for this provider.' : 'The CLI reports signed out.',inventory:''})[result.state]}</p>
    {p?.url && officialLoginUrl(provider,p.url) && <p><a href={p.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Open official sign-in</a>{p.code && <> and enter <strong>{p.code}</strong>.</>}</p>}
    {prompt && <div key={prompt.step}>{prompt.kind === 'select' ? <><p>{prompt.message}</p>{prompt.options?.map(o=><CommandButton key={o.id} disabled={busy} onClick={()=>answer(o.id)}>{o.label}</CommandButton>)}</> : <><label>{prompt.message}<CommandInput type="password" autoComplete="off" spellCheck={false} ref={input} maxLength={4096}/></label><CommandButton disabled={busy} onClick={()=>{if(input.current){const value=input.current.value.trim();input.current.value='';answer(value);}}}>Submit response</CommandButton></>}</div>}
    {p ? <CommandButton disabled={busy} onClick={()=>void call({action:'cancel',provider,job:p.job})}>Cancel login</CommandButton> : <>{['idle','signed-in','signed-out','complete','failed','unknown'].includes(result.state) && <CommandButton disabled={busy} onClick={()=>void call({action:'start',provider})}>Sign in to {names[provider] ?? provider}</CommandButton>}<CommandButton disabled={busy} onClick={()=>void call({action:'status',provider})}>Check account status</CommandButton></>}
  </>;
}
