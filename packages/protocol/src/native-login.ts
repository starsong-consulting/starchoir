import { execFile, spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { stripVTControlCharacters } from 'node:util';
import { loginBinary } from './login-discovery.ts';
import { rpc } from '../../harness-host/rpc.ts';
import { clearGeminiCredential, geminiCredentialInput, writeGeminiCredential, type GeminiCredential } from './gemini-credentials.ts';
import type { Interaction } from './pi-login.ts';

export class NativePromptError extends Error {
  constructor(readonly issue:'method'|'device'|'google') { super(); }
}
export const nativeNames = ['claude','codex','agy','gemini','vibe'] as const;

// Only the sign-in link and optional user code leave the host. Vibe owns the
// attempt, exchanges the credentials and saves them in its own store.
const delegated = 'browser-auth-delegated';
function vibeAuthPipe(bin: string) {
  // The dashboard browser can be on another machine even when the host has a display.
  return rpc(bin, [], homedir(), () => {}, () => {}, { VIBE_CLI_OIDC_FLOW: 'device' });
}
const vibeInit = { protocolVersion: 1, clientCapabilities: { _meta: { [delegated]: true } } };
export async function nativeVibeStatus(): Promise<'unknown' | 'signed-in' | 'signed-out'> {
  const bin = loginBinary('vibe');
  if (!bin) return 'unknown';
  const pipe = vibeAuthPipe(bin), signal = AbortSignal.timeout(8000);
  try {
    await pipe.call('initialize', vibeInit, signal);
    const { authenticated } = await pipe.call('_auth/status', {}, signal);
    return typeof authenticated === 'boolean' ? authenticated ? 'signed-in' : 'signed-out' : 'unknown';
  } catch { return 'unknown'; }
  finally { pipe.close(); }
}
async function vibeLogin(bin: string, i: Interaction) {
  const pipe = vibeAuthPipe(bin);
  try {
    const init = await pipe.call('initialize', vibeInit, i.signal);
    if (!init.authMethods?.some((m: { id: string }) => m.id === delegated)) throw new NativePromptError('method');
    const start = await pipe.call('authenticate', { methodId: delegated, _meta: { action: 'start', signInTarget: 'mistral' } }, i.signal);
    const attempt = start._meta?.[delegated];
    if (typeof attempt?.attemptId !== 'string' || !attempt.attemptId || typeof attempt.signInUrl !== 'string') throw Error();
    if (attempt.userCode) i.notify({ type: 'device_code', verificationUri: attempt.verificationUri ?? attempt.signInUrl, userCode: attempt.userCode });
    else i.notify({ type: 'auth_url', url: attempt.signInUrl });
    const done = await pipe.call('authenticate', { methodId: delegated, _meta: { action: 'complete', attemptId: attempt.attemptId } }, i.signal);
    const result = done._meta?.[delegated];
    if (result?.status !== 'completed' || result.attemptId !== attempt.attemptId) throw Error();
  } finally { pipe.close(); }
}

export function nativeCodexStatus():Promise<'unknown'|'signed-in'|'signed-out'> {
  const bin = loginBinary('codex');
  if (!bin) return Promise.resolve('unknown');
  return new Promise(resolve => execFile(bin, ['login','status'], {cwd:homedir(),timeout:5000,maxBuffer:8192}, (err,out,stderr) => {
    const text = out + stderr;
    resolve(!err && /Logged in/i.test(text) ? 'signed-in' : err?.code === 1 && /not logged in/i.test(text) ? 'signed-out' : 'unknown');
  }));
}
// Gemini CLI keys stay in Starchoir's private state; the bridge hands them to each Gemini process.
async function geminiKeyLogin(method:string, i:Interaction, stateDir?:string) {
  const ask = async (message:string, valid:{safeParse(v:string):{success:boolean}}, optional = false) => {
    const value = (await i.prompt({type:'manual_code',message})).trim();
    if (optional && !value) return undefined;
    if (!valid.safeParse(value).success) throw Error();
    return value;
  };
  let value:GeminiCredential;
  if (method === 'gemini-api-key') value = {method, apiKey:(await ask('Enter a Gemini API key from Google AI Studio.', geminiCredentialInput.key))!};
  else {
    const apiKey = await ask('Enter a Vertex AI express mode API key, or leave empty to use Google Cloud application default credentials on this host.', geminiCredentialInput.key, true);
    value = apiKey ? {method:'vertex-ai',apiKey} : {method:'vertex-ai',
      project:(await ask('Enter the Google Cloud project ID.', geminiCredentialInput.project))!,
      location:(await ask('Enter the Vertex AI location, for example us-central1.', geminiCredentialInput.location))!};
  }
  i.signal.throwIfAborted();
  writeGeminiCredential(value, stateDir);
}
export async function nativeLogin(provider:string, i:Interaction, stateDir?:string):Promise<void> {
  const kind = nativeNames.find(n => provider === `native:${n}`);
  const bin = kind && loginBinary(kind);
  if (!bin || !kind || kind === 'claude' || process.platform === 'win32') throw Error();
  i.signal.throwIfAborted();
  if (kind === 'vibe') return vibeLogin(bin, i);
  const gemini = kind === 'gemini';
  if (gemini) {
    const method = await i.prompt({type:'select',message:'Choose how Gemini CLI authenticates on this host.',options:[{id:'gemini-api-key',label:'Gemini API key'},{id:'vertex-ai',label:'Vertex AI'},{id:'oauth-personal',label:'Google account'}]});
    if (method !== 'oauth-personal') return geminiKeyLogin(method, i, stateDir);
  }
  await googleLogin(kind, bin, i);
  if (gemini) clearGeminiCredential(stateDir);
}
function googleLogin(kind:'codex'|'agy'|'gemini', bin:string, i:Interaction):Promise<void> {
  const gemini = kind === 'gemini';
  const child = spawn(bin, kind === 'codex' ? ['login','--device-auth'] : gemini ? ['--acp'] : ['acp','--login','--disable-telemetry'], {
    cwd:homedir(), env:{...process.env,NO_BROWSER:'true',BROWSER:'/bin/false', DISPLAY:'',WAYLAND_DISPLAY:''},stdio:'pipe',detached:true,
  });
  return new Promise((resolve,reject) => {
    let done = false, prompted = false, submitted = false, asked = false;
    const buffers = {stdout:'',stderr:''};
    const end = (success:boolean, issue?:NativePromptError['issue']) => {
      if (done) return;
      done = true; buffers.stdout = buffers.stderr = '';
      clearTimeout(timeout); i.signal.removeEventListener('abort',abort);
      // npm shims can spawn a second process which owns the pending login.
      try { if (child.pid) process.kill(-child.pid,'SIGKILL'); } catch { /* Already exited. */ }
      if (success) resolve(); else reject(issue ? new NativePromptError(issue) : Error());
    };
    const abort = () => end(false);
    const missing = () => end(false, kind === 'codex' ? 'device' : gemini && !asked ? 'method' : 'google');
    const timeout = setTimeout(missing,30_000); timeout.unref();
    child.once('error',abort); child.stdin.on('error',abort);
    child.once('close',code => { if (!prompted && code !== 0) missing(); else end(!gemini && code === 0); });
    i.signal.addEventListener('abort',abort,{once:true});
    const rpc = (id:number,method:string,params:unknown) => child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
    if (gemini) rpc(1,'initialize',{protocolVersion:1,clientCapabilities:{}});
    for (const stream of ['stdout','stderr'] as const) child[stream].setEncoding('utf8').on('data',chunk => {
      if (done) return;
      // No output, including echoed input, logs or RPC errors, is relayed.
      try {
        let s = buffers[stream] += chunk;
        if (s.length > 32_768) return end(false);
        s = stripVTControlCharacters(s);
        if (gemini && stream === 'stdout') {
          for (const line of s.split('\n')) {
            const start = line.indexOf('{"jsonrpc"');
            if (start < 0) continue;
            let msg; try { msg = JSON.parse(line.slice(start)); } catch { continue; }
            if (msg.error) return end(false);
            if (msg.id === 1 && !asked) {
              if (!msg.result?.authMethods?.some((m:{id:string})=>m.id === 'oauth-personal')) return end(false,'method');
              asked = true; rpc(2,'authenticate',{methodId:'oauth-personal'});
            } else if (msg.id === 2 && asked && 'result' in msg) return end(true);
          }
        }
        if (prompted && !(gemini && submitted && s.includes('Enter the authorization code:'))) return;
        if (kind === 'codex') {
          const m = /https:\/\/auth\.openai\.com\/codex\/device\s+2\. Enter this one-time code[^\n]*\n\s*([A-Z0-9-]{4,24})\s*\n/i.exec(s);
          if (!m) return;
          i.notify({type:'device_code',verificationUri:'https://auth.openai.com/codex/device',userCode:m[1]});
        } else {
          if (!(gemini ? asked && s.includes('Enter the authorization code:') : s.includes('Then paste the authorization code, or the full URL of the page you land on, and press Enter:'))) return;
          const url = s.match(/https:\/\/accounts\.google\.com\/[^\s\x1b]+/)?.[0];
          if (!url) return end(false,'google');
          const u = new URL(url);
          if (u.searchParams.get('redirect_uri') !== (gemini ? 'https://codeassist.google.com/authcode' : 'https://antigravity.google/oauth-callback')) return end(false,'google');
          submitted = false;
          i.notify({type:'auth_url',url});
          void i.prompt({type:'manual_code',message:'Enter the authorization code shown by Google.'}).then(value => {
            if (done || submitted) return;
            // ACP shares stdin with readline. A code can never form an RPC message.
            if (!/^[\w./~-]{1,2048}$/.test(value)) return end(false);
            submitted = true; child.stdin.write(value+'\n');
          },abort);
        }
        prompted = true; clearTimeout(timeout); buffers.stdout = buffers.stderr = '';
      } catch { end(false); }
    });
  });
}
