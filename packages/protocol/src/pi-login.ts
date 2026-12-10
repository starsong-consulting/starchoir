import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { piRuntimePath } from './login-discovery.ts';

export type Interaction = {
  signal:AbortSignal;
  prompt:(p:{type:string; message:string; options?:{id:string;label:string}[]; signal?:AbortSignal})=>Promise<string>;
  notify:(e:{type:string;url?:string;userCode?:string;verificationUri?:string})=>void;
};
export type Login = (provider:string, interaction:Interaction)=>Promise<void>;
export class InstalledPi {
  private loaded?: {path:string; ids:Promise<string[]>};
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
