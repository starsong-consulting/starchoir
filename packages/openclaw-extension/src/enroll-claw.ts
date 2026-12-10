#!/usr/bin/env node
import { homedir } from 'node:os';
import { join } from 'node:path';
import { enroll } from '../../pi-extension/src/enroll.ts';
import { stateDirectory } from '../../protocol/src/local.ts';
import { tailscaleFetch } from './transport.ts';
const [origin, tokenFile, stateDir = stateDirectory(join(homedir(), '.openclaw', 'starchoir'), join(homedir(), '.openclaw', 'conning'), join(homedir(), '.openclaw', 'pi-remote')), socket, host] = process.argv.slice(2);
if (!origin || !tokenFile) { console.error('Usage: enroll-claw <origin> <protected-token-file> [state-dir] [tailscale-socket] [tailscale-host]'); process.exitCode = 1; }
else enroll(origin, tokenFile, 'Claw', stateDir, socket ? tailscaleFetch({ socket, host }) : fetch).then(machine => console.log(JSON.stringify({ machine }))).catch(() => { console.error('Claw enrollment failed; inspect private configuration and connectivity. No secret details logged.'); process.exitCode = 1; });
