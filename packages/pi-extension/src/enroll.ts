#!/usr/bin/env node
import '../../protocol/src/legacy-env.ts';
import { generateKeyPairSync } from 'node:crypto';
import { join } from 'node:path';
import { existsSync, realpathSync, unlinkSync } from 'node:fs';
import { readPrivate, writePrivate, secureUrl, privateDir, agentStateDir } from '../../protocol/src/local.ts';
import { machineConfig, uuid, label } from '../../protocol/src/index.ts';

export async function enroll(urlValue: string, tokenFile: string, machineLabel: string, dir: string, request: typeof fetch = fetch) {
  const url = secureUrl(urlValue);
  label.parse(machineLabel); privateDir(dir);
  const configPath = join(dir, 'machine.json');
  if (existsSync(configPath)) throw new Error('Machine config exists; revoke and remove before re-enrollment');
  const token = readPrivate(tokenFile).trim();
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid token file');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  // Persist the key before consuming the one-time token. A failed enrollment needs a fresh token.
  writePrivate(join(dir, 'pending-key.pem'), privateKey.export({ format: 'pem', type: 'pkcs8' }).toString());
  const response = await request(new URL('/api/enroll', url), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, label: machineLabel, publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() }), signal: AbortSignal.timeout(10_000), redirect: 'error' });
  if (!response.ok) throw new Error('Enrollment denied');
  const result = await response.json() as { machine: unknown };
  const config = machineConfig.parse({ url: url.origin, machine: uuid.parse(result.machine), privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() });
  writePrivate(configPath, JSON.stringify(config), true);
  unlinkSync(join(dir, 'pending-key.pem'));
  return config.machine;
}
// The npm bin is a symlink (starchoir-enroll) to dist/enroll.js; bundles that import enroll() have other entry names.
const entry = (() => { try { return realpathSync(process.argv[1] ?? ''); } catch { return ''; } })();
if (entry.endsWith('/enroll.js') || entry.endsWith('/enroll.ts')) {
  const [url, tokenFile, machineLabel] = process.argv.slice(2);
  if (!url || !tokenFile || !machineLabel) { console.error('Usage: starchoir-enroll <origin> <protected-token-file> <machine-label>'); process.exitCode = 1; }
  else enroll(url, tokenFile, machineLabel, agentStateDir()).then(id => console.log(`Enrolled machine ${id}. Delete the consumed token file, then reload Pi or start starchoir-launcher.`)).catch(() => { console.error('Enrollment failed. Check local configuration/permissions; no secret details logged.'); process.exitCode = 1; });
}
