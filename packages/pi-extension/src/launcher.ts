#!/usr/bin/env node
import '../../protocol/src/legacy-env.ts';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ProviderLogin } from '../../protocol/src/provider-login.ts';
import { ClaudeLogin } from '../../protocol/src/claude-login.ts';
import { machineConfig } from '../../protocol/src/index.ts';
import { readPrivate, agentStateDir } from '../../protocol/src/local.ts';
import { configuredHarnesses, LAUNCHER_LOCAL_ID } from '../../protocol/src/launch.ts';
import { inspectLaunchDirectory } from '../../protocol/src/launch-directory.ts';
import { AgentClient } from './client.ts';
import { canResumeSessions, resumeSession } from './resume.ts';

// Starts and resumes sessions on this machine for the coordinator, without a Pi session to host it.
if (!canResumeSessions()) { console.error('Session launching is unavailable on this platform or disabled by STARCHOIR_LAUNCH_SESSIONS=off.'); process.exit(1); }
const stateDir = agentStateDir();
const config = (() => {
  try { return machineConfig.parse(JSON.parse(readPrivate(join(stateDir, 'machine.json')))); }
  catch { console.error(`No valid machine enrollment in ${stateDir}. Enroll with starchoir-enroll first.`); process.exit(1); }
})();
const runtime = randomUUID();
let last = '';
const client = new AgentClient({
  config, runtime, version: 'starchoir-launcher', advancedControls: true,
  resumeSessions: true, namedLaunchSessions: true, descriptiveTmux: true, launchDirectories: inspectLaunchDirectory,
  harnesses: configuredHarnesses(), providerLogin: new ProviderLogin(), claudeLogin: new ClaudeLogin(),
  summary: () => ({ localId: LAUNCHER_LOCAL_ID, cwd: homedir(), name: 'Launcher', state: 'idle', pending: false }),
  execute: frame => frame.control.kind === 'launch_session' || frame.control.kind === 'resume_session' ? resumeSession(frame, { runtime, localId: LAUNCHER_LOCAL_ID, machine: config.machine, stateDir }) : 'rejected_scope',
  status: value => { if (value !== last) { last = value; console.log(`starchoir-launcher: ${value}`); } },
});
const stop = () => client.stop();
process.on('SIGINT', stop); process.on('SIGTERM', stop);
client.start();
