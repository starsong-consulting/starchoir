import { execFile, spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { stripVTControlCharacters } from 'node:util';
import { loginBinary } from './login-discovery.ts';
import { clearGeminiCredential, geminiCredentialInput, writeGeminiCredential, type GeminiCredential } from './gemini-credentials.ts';
import type { Interaction } from './pi-login.ts';

export class NativePromptError extends Error {
  constructor(readonly issue:'method'|'device'|'google') { super(); }
}
export const nativeNames = ['claude','codex','agy','gemini'] as const;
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
