import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { loginBinary } from './login-discovery.ts';
import { manualClaudeUrl, type ClaudeLoginOperation, type ClaudeLoginResult } from './claude-login-schema.ts';

export function claudeLoginBinary() {
  return process.platform !== 'win32' ? loginBinary('claude') : undefined;
}
function readStatus(bin: string): Promise<ClaudeLoginResult> {
  return new Promise(resolve => execFile(bin, ['auth','status','--json'], {cwd:homedir(), timeout:8000, killSignal:'SIGKILL', maxBuffer:32_768}, (error, stdout) => {
    try {
      const { loggedIn } = JSON.parse(stdout);
      if (!error && loggedIn === true) return resolve({state:'signed-in'});
      if ((!error || error.code === 1) && loggedIn === false) return resolve({state:'signed-out'});
    } catch { /* No raw output leaves the host. */ }
    resolve({state:'unknown'});
  }));
}
interface Attempt { id:string; owner:string; bin:string; result:ClaudeLoginResult; child?:ChildProcessWithoutNullStreams; timer?:NodeJS.Timeout }
export class ClaudeLogin {
  private job?: Attempt;
  private checking?: { bin: string; result: Promise<ClaudeLoginResult> };
  constructor(private binary = claudeLoginBinary, private ttl = 600_000) {}
  private finish(job:Attempt, result:ClaudeLoginResult) {
    clearTimeout(job.timer);
    job.result = result;
    if (job.child) { job.child.kill('SIGKILL'); job.child = undefined; }
  }
  close() { if (this.job) this.finish(this.job,{state:'unavailable'}); this.job = undefined; }
  async request(owner:string, op:ClaudeLoginOperation): Promise<ClaudeLoginResult> {
    const bin = this.binary();
    if (!bin || this.job && bin !== this.job.bin) this.close();
    if (!bin) return {state:'disabled'};
    const job = this.job;
    if (job?.child) {
      if (owner !== job.owner) return {state:'busy'};
      if ('job' in op && op.job !== job.id) return {state:'unavailable'};
      if (op.action === 'cancel') this.close();
      else if (op.action === 'submit') {
        if (job.result.state !== 'waiting' || op.response.split('#')[1] !== new URL(job.result.url).searchParams.get('state')) return job.result;
        job.result = {state:'verifying', job:job.id};
        job.child.stdin.write(op.response+'\n');
      }
      if (this.job) return job.result;
    } else if ('job' in op) return {state:'unavailable'};
    if (op.action === 'start') return this.start(owner, bin);
    // Report a terminal outcome once. A subsequent status always re-reads CLI auth.
    if (job && job === this.job && job.owner === owner) { this.job = undefined; if (job.result.state !== 'verifying') return job.result; }
    if (this.checking?.bin === bin) return this.checking.result;
    const result = readStatus(bin).finally(() => { if (this.checking?.result === result) this.checking = undefined; });
    this.checking = {bin, result};
    return result;
  }
  private start(owner:string, bin:string): ClaudeLoginResult {
    this.checking = undefined; // Completion must not reuse a pre-login status probe.
    const id = randomUUID();
    const job: Attempt = {id,owner,bin,result:{state:'starting',job:id}};
    this.job = job;
    const env = {...process.env, BROWSER:'/bin/false', DISPLAY:'', WAYLAND_DISPLAY:'', FORCE_HYPERLINK:'0', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1'};
    delete (env as NodeJS.ProcessEnv).CLAUDE_CODE_OAUTH_REFRESH_TOKEN;
    const child = spawn(bin,['auth','login','--claudeai'],{cwd:homedir(),env,stdio:'pipe'});
    job.child = child;
    let output = '';
    const stop = (result:ClaudeLoginResult) => { output = ''; if (job.child === child) this.finish(job,result); };
    job.timer = setTimeout(() => stop({state:'expired'}),this.ttl); job.timer.unref();
    const promptTimer = setTimeout(() => { if (job.result.state === 'starting') stop({state:'terminal'}); }, 15_000); promptTimer.unref();
    child.stdin.on('error', () => stop({state:'failed'}));
    child.once('error', () => stop({state:'failed'}));
    child.stderr.resume();
    child.stdout.setEncoding('utf8').on('data', chunk => {
      if (job.result.state !== 'starting') return;
      output += chunk;
      if (output.length > 8192) return stop({state:'terminal'});
      if (!output.includes('Paste code here if prompted >')) return;
      const url = /^If the browser didn't open, visit: (\S+)\r?$/m.exec(output)?.[1]; output = '';
      if (!url || !manualClaudeUrl(url)) return stop({state:'terminal'});
      job.result = {state:'waiting',job:id,url};
    });
    child.once('close', code => {
      clearTimeout(promptTimer);
      if (job.child !== child) return;
      stop(code === 0 && job.result.state === 'verifying' ? job.result : {state:'failed'});
    });
    return job.result;
  }
}
