import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { piRuntimePath } from './login-discovery.ts';

export type Interaction = {
  signal:AbortSignal;
  prompt:(p:{type:string; message:string; options?:{id:string;label:string}[]; signal?:AbortSignal})=>Promise<string>;
  notify:(e:{type:string;url?:string;userCode?:string;verificationUri?:string})=>void;
};
export type Login = (provider:string, interaction:Interaction)=>Promise<void>;
type Runtime = { getProviders():{id:string;auth:{oauth?:unknown;apiKey?:{login?:unknown}}}[]; listCredentials():Promise<readonly {providerId:string;type:string}[]>; checkAuth(id:string):Promise<{source?:string;type:string}|undefined>; login(id:string,type:'api_key'|'oauth',interaction:unknown,options?:unknown):Promise<unknown>; logout(id:string):Promise<void>; settleCredentialWrites?():Promise<void> };
export class InstalledPi {
  private loaded?: {path:string; ids:Promise<string[]>};
  private keyed?: {path:string; ids:Promise<string[]>};
  private async runtime(): Promise<Runtime> {
    const path = piRuntimePath(); if (!path) throw Error('Pi unavailable');
    const {ModelRuntime} = await import(pathToFileURL(path).href);
    return ModelRuntime.create({modelsPath:null,refreshOnCreate:false,allowModelNetwork:false});
  }
  /** Providers that take an API key through Pi's own login. */
  async keyProviders() {
    const path = piRuntimePath();
    if (!path) return [];
    if (this.keyed?.path !== path) {
      const ids = (async () => {
        const {ModelRuntime} = await import(pathToFileURL(path).href);
        const runtime = await ModelRuntime.create({credentials:{}, modelsPath:null, refreshOnCreate:false, allowModelNetwork:false}) as Runtime;
        return runtime.getProviders().filter(p => !!p.auth.apiKey?.login).map(p => `pi:${p.id}`);
      })().catch(() => []);
      this.keyed = {path, ids};
    }
    return this.keyed.ids;
  }
  /** Whether a key is stored, never the key itself. */
  async keyStatus(provider:string) {
    const id = provider.slice(3), runtime = await this.runtime();
    const stored = (await runtime.listCredentials()).find(c => c.providerId === id);
    const other = stored ? undefined : await runtime.checkAuth(id).catch(() => undefined);
    return {state:'key' as const, stored:stored?.type === 'api_key', oauth:stored?.type === 'oauth', ...(other?.type === 'api_key' && other.source ? {source:other.source.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,120)} : {})};
  }
  /**
   * Store a key through Pi's API-key login. An OAuth login is never replaced, and a provider whose login asks for more
   * than one secret (account IDs, profiles) is left to Pi's own /login.
   */
  async setKey(provider:string, key:string, signal:AbortSignal):Promise<'stored'|'oauth'|'prompt'> {
    const id = provider.slice(3), runtime = await this.runtime();
    if ((await runtime.listCredentials()).some(c => c.providerId === id && c.type === 'oauth')) return 'oauth';
    let answered = false, other = false;
    try {
      await runtime.login(id, 'api_key', {signal, notify:() => {}, prompt:async (p:{type:string}) => {
        if (answered || p.type !== 'secret') { other = true; throw Error('Unsupported prompt'); }
        answered = true; return key;
      }});
    } catch (error) { if (other) return 'prompt'; throw error; }
    await runtime.settleCredentialWrites?.();
    return 'stored';
  }
  /** Remove a stored key; an OAuth login stays. */
  async removeKey(provider:string) {
    const id = provider.slice(3), runtime = await this.runtime();
    if (!(await runtime.listCredentials()).some(c => c.providerId === id && c.type === 'api_key')) return false;
    await runtime.logout(id); await runtime.settleCredentialWrites?.();
    return true;
  }
  async providers() {
    const path = piRuntimePath();
    if (!path) return [];
    if (this.loaded?.path !== path) {
      const ids = (async () => {
        const {ModelRuntime} = await import(pathToFileURL(path).href);
        // Enumerate built-in descriptors without opening a real credential store.
        const runtime = await ModelRuntime.create({credentials:{}, modelsPath:null, refreshOnCreate:false, allowModelNetwork:false});
        return runtime.getProviders().filter((p:{auth:{oauth?:unknown}}) => !!p.auth.oauth).map((p:{id:string}) => `pi:${p.id}`) as string[];
      })().catch(() => []);
      this.loaded = {path, ids};
    }
    return this.loaded.ids;
  }
  async status(provider:string):Promise<'signed-in'|'signed-out'|'unknown'> {
    try {
      const path = piRuntimePath(); if (!path) return 'unknown';
      const {ModelRuntime} = await import(pathToFileURL(path).href);
      const runtime = await ModelRuntime.create({modelsPath:null,refreshOnCreate:false,allowModelNetwork:false});
      return (await runtime.listCredentials()).some((c:{providerId:string;type:string}) => c.providerId === provider.slice(3) && c.type === 'oauth') ? 'signed-in' : 'signed-out';
    } catch { return 'unknown'; }
  }
  async login(provider:string, interaction:Interaction) {
    const path = piRuntimePath();
    if (!path) throw Error();
    const module = pathToFileURL(path);
    const {ModelRuntime} = await import(module.href);
    const runtime = await ModelRuntime.create({modelsPath:null, refreshOnCreate:false, allowModelNetwork:false});
    const id = provider.slice(3);
    let options;
    if (id === 'openai') {
      const {SettingsManager} = await import(new URL('settings-manager.js', module).href);
      const settings = SettingsManager.create(homedir());
      options = {getDeviceId:() => settings.getOrCreateDeviceId()};
    }
    interaction.signal.throwIfAborted();
    await runtime.login(id, 'oauth', interaction, options);
  }
}
