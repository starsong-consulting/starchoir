#!/usr/bin/env node
import '../../../packages/protocol/src/legacy-env.ts';
import { existsSync, readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.ts';
import { createCoordinator } from './server.ts';
import { serverLockHeld } from './server-lock.ts';
import { uuid } from '../../../packages/protocol/src/index.ts';
import { Channels } from './channels.ts';
import { Workspaces } from './workspaces.ts';
import { migrateStateDirectory, stateDirectory, writePrivate } from '../../../packages/protocol/src/local.ts';
import { DEFAULT_WORKSPACE } from '../../../packages/protocol/src/workspaces.ts';

const [command, value, ...rest] = process.argv.slice(2);
// The npm package ships the web build next to cli.js; a source checkout serves apps/web/dist.
const packagedWeb = () => { const dir = join(dirname(fileURLToPath(import.meta.url)), 'web'); return existsSync(dir) ? dir : undefined; };
// Conning moved pi-remote-coordinator there and left a symlink, so the Conning directory is the one to move.
const stateDir = join(homedir(), '.local', 'state', 'starchoir'), conningStateDir = join(homedir(), '.local', 'state', 'conning');
const legacyStateDir = existsSync(conningStateDir) ? conningStateDir : join(homedir(), '.local', 'state', 'pi-remote-coordinator');
// Only a starting server moves the old directory, and only while no server holds its lock.
const migrate = (command === 'serve' || command === 'start') && !serverLockHeld(join(legacyStateDir, 'server.lock'));
const dir = process.env.STARCHOIR_STATE_DIR ?? (migrate ? migrateStateDirectory : stateDirectory)(stateDir, legacyStateDir);
const USAGE = `Usage: starchoir <command>
  start                                   Run the coordinator, show the admin token on first start and open the dashboard
  serve                                   Run the coordinator (for services)
      --host <ip> --dangerously-expose-to-network
                                          Listen on <ip> instead of 127.0.0.1 (start and serve; see docs/threat-model.md)
  enroll-token <output-file>              Write a one-time machine enrollment token (valid 10 minutes)
  machines                                List enrolled machines
  revoke <machine-id>                     Revoke an enrolled machine
  channels                                List channels
  channel-save <json>                     Create or update a channel
  channel-delete <channel>                Delete a channel with its events and sources
  channel-token <channel> <source> <alertmanager|generic> <output-file>
                                          Create a webhook source and write its token
State: ${dir}`;
const COMMANDS = new Set(['start', 'serve', 'enroll-token', 'machines', 'revoke', 'channels', 'channel-save', 'channel-delete', 'channel-token']);
if (!COMMANDS.has(command ?? '')) {
  if (command && !['help', '--help', '-h'].includes(command)) { console.error(USAGE); process.exit(2); }
  console.log(USAGE); process.exit(0);
}
try {
  if (command === 'serve' || command === 'start') {
    const listen = listenAddress(process.argv.slice(3));
    const adminPath = join(dir, 'admin-token'), firstStart = !existsSync(adminPath);
    // ccrider's index of this host's harness logs, when present, extends search to full session history.
    const ccriderDb = process.env.STARCHOIR_CCRIDER_DB ?? join(homedir(), '.config', 'ccrider', 'sessions.db');
    const ccrider = ccriderDb && existsSync(ccriderDb) ? { db: ccriderDb, bin: process.env.STARCHOIR_CCRIDER_BIN ?? 'ccrider' } : undefined;
    const origin = process.env.STARCHOIR_ORIGIN ?? `http://localhost:${process.env.STARCHOIR_PORT ?? 8787}`;
    const agentMail = process.env.STARCHOIR_AGENT_MAIL_KEY_FILE ? { keyFile: process.env.STARCHOIR_AGENT_MAIL_KEY_FILE, port: Number(process.env.STARCHOIR_AGENT_MAIL_PORT ?? 8025) } : undefined;
    const app = createCoordinator({ agentMail, ccrider, dir, origin, host: listen.host, localAgentOrigin: process.env.STARCHOIR_LOCAL_AGENT_ORIGIN, voiceOrigin: process.env.STARCHOIR_VOICE_ORIGIN, port: Number(process.env.STARCHOIR_PORT ?? 8787), webDir: process.env.STARCHOIR_WEB_DIR ?? packagedWeb(), launchSessions: process.env.STARCHOIR_LAUNCH_SESSIONS === 'on', localLaunchSessions: process.env.STARCHOIR_LOCAL_LAUNCH_SESSIONS !== 'off', piExecutable: process.env.STARCHOIR_PI_EXECUTABLE, tmuxExecutable: process.env.STARCHOIR_TMUX_EXECUTABLE });
    const port = await app.listen();
    if (listen.exposed) console.warn(`WARNING: Starchoir is listening on ${listen.host}:${port}, beyond loopback. Anything that can reach this address can try to sign in, redeem leaked enrollment tokens and reach agent endpoints, and traffic to this port is plain HTTP. Firewall the port and terminate HTTPS in a proxy on a trusted network. Tailscale Serve in front of a loopback listener is the recommended setup.`);
    else console.log('Starchoir listening on loopback.');
    if (command === 'start') welcome(origin, adminPath, firstStart);
    else console.log('Admin credential is in the protected state directory.');
    let closing = false;
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {
      if (closing) return;
      closing = true;
      void app.close().then(() => console.log('Starchoir stopped cleanly.'), () => {
        console.error('Coordinator shutdown failed. Inspect the stopped service before recovering its lock.');
        process.exitCode = 1;
      });
    });
  } else {
    const store = new Store(dir);
    try {
      if (command === 'enroll-token' && value) { store.enrollmentToken(value); console.log('One-time token written to protected file (expires in 10 minutes).'); }
      else if (command === 'revoke' && value) {
        uuid.parse(value);
        const result = store.db.prepare('UPDATE machines SET revoked=1 WHERE id=?').run(value);
        if (result.changes !== 1) throw new Error('Unknown machine');
        console.log('Machine revoked. Active coordinator enforces revocation within one second.');
      } else if (command === 'machines') console.log(JSON.stringify(store.db.prepare('SELECT id,label,revoked FROM machines').all(), null, 2));
      else if ((command === 'channel-save' || command === 'channel-token' || command === 'channel-delete' || command === 'channels') && (command === 'channels' || value)) {
        // Works next to a running coordinator: both write the same SQLite database.
        const channels = new Channels(store, new Workspaces(store), { conversation: () => undefined, send: () => ({ status: 'rejected_offline', id: '' }), resume: () => ({ status: 'rejected_offline' }), dispatcher: () => undefined, escalate: () => {} });
        const overview = channels.overview();
        if (command === 'channels') console.log(JSON.stringify(overview.channels, null, 2));
        else if (command === 'channel-save') {
          const input = JSON.parse(value) as Record<string, unknown>;
          const existing = overview.channels.find(channel => channel.name === input.name);
          const saved = channels.mutate({ action: 'save_channel', workspaceId: existing?.workspaceId ?? DEFAULT_WORKSPACE, mode: existing?.mode ?? 'notify', leaseMinutes: existing?.leaseMinutes ?? 30, escalateMinutes: existing?.escalateMinutes ?? 10, defaultRoles: existing?.defaultRoles ?? [], rules: existing?.rules ?? [], ...(existing?.workflow ? { workflow: existing.workflow } : {}), ...input, ...(existing ? { id: existing.id } : {}) });
          console.log(JSON.stringify(saved.channel, null, 2));
        } else if (command === 'channel-delete') {
          const channel = overview.channels.find(item => item.name === value);
          if (!channel) throw new Error('Unknown channel');
          channels.mutate({ action: 'delete_channel', id: channel.id });
          console.log('Channel deleted with its events and sources.');
        } else {
          const [source, adapter, output] = rest;
          const channel = overview.channels.find(item => item.name === value);
          if (!channel || !source || !output) throw new Error('Usage');
          const { source: created } = channels.mutate({ action: 'create_source', channelId: channel.id, name: source, adapter });
          // A token that cannot be saved is lost; take its source back out.
          try { writePrivate(output, created!.token + '\n', true); } catch (error) { channels.mutate({ action: 'delete_source', id: created!.id }); throw error; }
          console.log(`Source token written to protected file. Webhook path: ${created!.path}`);
        }
      }
      else { console.error(USAGE); process.exitCode = 2; }
    } finally { store.close(); }
  }
} catch { console.error('Operation failed. Check command, configuration, permissions and capacity. No secret details logged.'); process.exitCode = 1; }

function listenAddress(args: string[]) {
  const at = args.indexOf('--host'), host = at < 0 ? '127.0.0.1' : args[at + 1] ?? '';
  if (!isIP(host)) { console.error('--host takes an IP address.'); process.exit(2); }
  const exposed = !(host === '::1' || host.startsWith('127.'));
  if (exposed && !args.includes('--dangerously-expose-to-network')) { console.error(`Refusing to listen on ${host} without --dangerously-expose-to-network. Starchoir controls agents that run commands as their users; keep it on loopback behind Tailscale Serve unless you have a reason not to.`); process.exit(2); }
  return { host, exposed };
}

// The token appears in the terminal once, on the start that created it; later starts point to the file.
function welcome(origin: string, adminPath: string, firstStart: boolean) {
  if (firstStart && process.stdout.isTTY) console.log(`\nAdmin token, shown only this once. Sign in with it, then keep it in a password manager:\n\n  ${readFileSync(adminPath, 'utf8').trim()}\n\nIt stays in ${adminPath}; delete that file and restart to rotate it.`);
  else console.log(`Sign in with the admin token in ${adminPath}. Open it in a local editor, never through an agent.`);
  console.log(`Dashboard: ${origin}`);
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  spawn(opener, [origin], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
