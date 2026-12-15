import { randomUUID } from 'node:crypto';
import { loginBinary } from './login-discovery.ts';
import { readGeminiCredential } from './gemini-credentials.ts';
import { nativeCodexStatus, nativeVibeStatus, nativeLogin, nativeNames, NativePromptError } from './native-login.ts';
import { InstalledPi, type Interaction } from './pi-login.ts';
import { loginResult, officialLoginUrl, supportedProvider, type LoginOperation, type LoginResult, type LoginIssue } from './provider-login-schema.ts';

type Pending = Extract<LoginResult,{state:'pending'}>;
interface Attempt {owner:string; provider:string; controller:AbortController; result:LoginResult; answer?:(value:string)=>void; timer?:NodeJS.Timeout}
export class ProviderLogin {
  private job?:Attempt;
  private generation = 0;
  constructor(private pi:Pick<InstalledPi,'providers'|'status'|'login'> & Partial<Pick<InstalledPi,'keyProviders'|'keyStatus'|'setKey'|'removeKey'>> = new InstalledPi(), private stateDir?:string) {}
  close() {
    this.generation++;
    if (this.job) { clearTimeout(this.job.timer); this.job.controller.abort(); this.job = undefined; }
  }
  /** API keys go only into Pi's credential store; results say whether one is set, never what it is. */
  private async key(op:Extract<LoginOperation,{action:'key_status'|'set_key'|'remove_key'}>):Promise<LoginResult> {
    const pi = this.pi;
    if (!pi.keyProviders || !pi.keyStatus || !pi.setKey || !pi.removeKey || !(await pi.keyProviders()).includes(op.provider)) return {state:'unavailable'};
    try {
      if (op.action === 'set_key') {
        const outcome = await pi.setKey(op.provider, op.key, AbortSignal.timeout(30_000));
        if (outcome !== 'stored') return {state:'unsupported',issue:outcome === 'oauth' ? 'method' : 'prompt'};
      }
      if (op.action === 'remove_key' && !await pi.removeKey(op.provider)) return {state:'unavailable'};
      return await pi.keyStatus(op.provider);
    } catch { return {state:'failed'}; }
  }
  async request(owner:string, op:LoginOperation, piOnly = false):Promise<LoginResult> {
    const generation = this.generation;
    const pi = await this.pi.providers();
    if (generation !== this.generation) return {state:'unavailable'};
    const providers = piOnly || process.platform === 'win32' ? pi : [...pi,...nativeNames.filter(n=>loginBinary(n)).map(n=>`native:${n}`)];
    if (op.action === 'inventory') return {state:'inventory',providers,piAvailable:pi.length > 0, ...(op.keys ? {keyProviders:await this.pi.keyProviders?.() ?? []} : {})};
    if (op.action === 'key_status' || op.action === 'set_key' || op.action === 'remove_key') return this.key(op);
    const provider = op.provider;
    if (!providers.includes(provider)) return {state:'unavailable'};
    if (!supportedProvider(provider)) return {state:'unsupported',issue:'provider'};
    const job = this.job;
    if (job && (job.owner !== owner || job.provider !== provider) && job.result.state === 'pending') return {state:'busy'};
    const mine = job?.owner === owner && job.provider === provider ? job : undefined;
    if ('job' in op && (mine?.result.state !== 'pending' || mine.result.job !== op.job)) return {state:'unavailable'};
    if (op.action === 'cancel') { this.close(); return {state:'idle'}; }
    if (op.action === 'answer') {
      const result = mine!.result as Pending, prompt = result.prompt;
      if (prompt?.step !== op.step || !mine!.answer) return {state:'unavailable'};
      if (prompt.kind === 'select' && !prompt.options?.some(o => o.id === op.value)) return result;
      if (prompt.kind === 'text' && provider === 'pi:github-copilot' && op.value !== '' && !/^(?:[a-z0-9-]+\.)+ghe\.com$/i.test(op.value)) return result;
      mine!.answer(op.value);
      return mine!.result;
    }
    if (mine?.result.state === 'pending') return mine.result;
    if (op.action === 'status') {
      if (mine) { this.close(); return mine.result; }
      if (provider === 'native:vibe') return {state:await nativeVibeStatus()};
      return provider === 'native:codex' ? {state:await nativeCodexStatus()} : provider === 'native:gemini' && readGeminiCredential(this.stateDir) ? {state:'signed-in'} : provider.startsWith('pi:') ? {state:await this.pi.status(provider)} : {state:'idle'};
    }
    this.close();
    const controller = new AbortController(), id = randomUUID();
    const attempt:Attempt = {owner, provider, controller, result:{state:'pending',job:id}};
    this.job = attempt;
    const finish = (result:LoginResult) => {
      if (attempt.result.state !== 'pending') return;
      attempt.result = result; clearTimeout(attempt.timer); controller.abort(); delete attempt.answer;
    };
    attempt.timer = setTimeout(()=>finish({state:'failed'}),600_000); attempt.timer.unref();
    const pending = () => { controller.signal.throwIfAborted(); return attempt.result as Pending; };
    const unsupported = (issue:LoginIssue):never => { finish({state:'unsupported',issue}); throw Error(); };
    const interaction:Interaction = {
      signal:controller.signal,
      prompt:async p => {
        const r = pending(), signal = p.signal ? AbortSignal.any([controller.signal,p.signal]) : controller.signal;
        signal.throwIfAborted();
        if (r.prompt || !['manual_code','text','select'].includes(p.type) || p.type === 'text' && provider !== 'pi:github-copilot') return unsupported('prompt');
        const prompt = {step:randomUUID(),kind:p.type as 'select'|'text'|'manual_code',message:p.message, ...(p.options ? {options:p.options.map(({id,label})=>({id,label}))} : {})};
        if (!loginResult.safeParse({...r,prompt}).success) return unsupported('prompt');
        r.prompt = prompt;
        return new Promise<string>((resolve,reject) => {
          const clean = () => { delete r.prompt; delete attempt.answer; signal.removeEventListener('abort',abort); };
          const abort = () => { clean(); reject(Error()); };
          signal.addEventListener('abort',abort,{once:true}); attempt.answer = value => { clean(); resolve(value); };
        });
      },
      notify:e => {
        const r = pending();
        if (e.type !== 'auth_url' && e.type !== 'device_code') return;
        const url = e.type === 'auth_url' ? e.url : e.verificationUri;
        if (!url || !officialLoginUrl(provider,url)) return unsupported('link');
        r.url = url;
        if (e.type === 'device_code') {
          if (!e.userCode || !/^[\w-]{3,32}$/.test(e.userCode)) return unsupported('device');
          r.code = e.userCode;
        }
      },
    };
    void Promise.resolve().then(()=>provider.startsWith('pi:') ? this.pi.login(provider,interaction) : nativeLogin(provider,interaction,this.stateDir)).then(()=>finish({state:'complete'}),err=>finish(err instanceof NativePromptError ? {state:'unsupported',issue:err.issue} : {state:'failed'}));
    return attempt.result;
  }
}
