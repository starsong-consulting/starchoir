#!/usr/bin/env node
import '../../protocol/src/legacy-env.ts';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, realpathSync, unlinkSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { agentStateDir, privateDir, readPrivate, secureUrl, writePrivate } from '../../protocol/src/local.ts';
import { machineConfig, uuid } from '../../protocol/src/index.ts';
import { voiceCode, voiceLifetime, voicePayload, voiceRequest } from '../../protocol/src/voice.ts';

export function prepareVoice(dashboard: string, agent: string, label: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const request = voiceRequest.parse({ dashboard: secureUrl(dashboard).origin, agent: secureUrl(agent).origin,
    label, key: publicKey.export({ format: 'jwk' }).x, nonce: randomUUID(), expires: Date.now() + voiceLifetime });
  const payload = voicePayload(request);
  return {
    request, code: voiceCode(createHash('sha256').update(payload).digest()),
    link: `${request.dashboard}/#voice=${encodeURIComponent(JSON.stringify(request))}`,
    async claim(dir: string, post: typeof fetch = fetch) {
      const response = await post(new URL('/api/voice/claim', request.agent), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request, signature: sign(null, Buffer.from(payload), privateKey).toString('base64url') }) });
      if (response.status === 202) { await response.body?.cancel(); return false; }
      if (response.status !== 201) throw Error('Pairing rejected');
      const { machine } = await response.json() as { machine: unknown };
      const config = machineConfig.parse({ machine: uuid.parse(machine), url: request.agent, privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() });
      writePrivate(join(dir, 'machine.json'), JSON.stringify(config), true);
      return true;
    },
  };
}

async function confirm(question: string) {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(`${question} [y/N] `)).trim().toLowerCase() === 'y'; } finally { rl.close(); }
}
async function main(entry: string) {
  const [command, dashboard, agent = dashboard, label = hostname()] = process.argv.slice(2);
  const dir = agentStateDir(), file = join(dir, 'machine.json');
  if (command === 'pair' && dashboard) {
    privateDir(dir);
    if (existsSync(file)) { console.error('This account already has an enrollment. Run starchoir-voice status.'); process.exitCode = 1; return; }
    const pair = prepareVoice(dashboard, agent, label);
    if (!await confirm(`Allow ${pair.request.dashboard} to control local sessions and run commands as your user through ${pair.request.agent}?`)) return;
    console.log(`Compare this code in Starchoir: ${pair.code}\nOpen this link if the browser does not open:\n${pair.link}`);
    const open = spawn(process.platform === 'darwin' ? 'open' : process.env.WSL_DISTRO_NAME ? 'wslview' : 'xdg-open', [pair.link], { stdio: 'ignore' });
    open.on('error', () => {}); open.unref();
    while (Date.now() < pair.request.expires) {
      if (await pair.claim(dir)) { console.log('Paired. Run starchoir-voice start to offer local sessions.'); return; }
      await delay(3000);
    }
    console.error('Pairing expired. Run the pairing command again.'); process.exitCode = 1; return;
  }
  if (command === 'start') {
    const launcher = spawn(process.execPath, [join(dirname(entry), 'launcher.js')], { stdio: 'inherit' });
    const stop = () => launcher.kill('SIGTERM');
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
    launcher.once('exit', code => { process.exitCode = code ?? 1; }); return;
  }
  if (command === 'status' || command === 'forget') {
    if (!existsSync(file)) { console.log('Not paired.'); return; }
    const config = machineConfig.parse(JSON.parse(readPrivate(file)));
    console.log(`Paired with ${config.url} as ${config.machine}`);
    if (command === 'forget' && await confirm('Remove this account’s machine key for all Starchoir agents? Stop them and revoke the machine in the dashboard first.')) unlinkSync(file);
    return;
  }
  console.log('starchoir-voice pair <dashboard> [agent-origin] [computer-name]\nstarchoir-voice start | status | forget');
}
const entry = (() => { try { return realpathSync(process.argv[1] ?? ''); } catch { return ''; } })();
if (entry.endsWith('/voice.js') || entry.endsWith('/voice.ts')) void main(entry).catch(() => { console.error('Voice could not connect. Check the addresses, local permissions and pairing approval.'); process.exitCode = 1; });
