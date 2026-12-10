#!/usr/bin/env node
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { machineConfig } from '../../protocol/src/index.ts';
import { privateDir, readPrivate, stateDirectory } from '../../protocol/src/local.ts';
import { CoordinatorLink } from './bridge.ts';

const name = z.string().min(1).max(40).regex(/^[^\x00-\x1f\x7f]+$/);
const configSchema = z.object({ names: z.tuple([name, name]), sides: z.tuple([machineConfig, machineConfig]), addresses: z.tuple([z.string().nullable(), z.string().nullable()]).optional(), dashboardOrigins: z.tuple([z.string().url(), z.string().url()]).optional() }).strict();
try {
  const dir = process.env.STARCHOIR_LINK_DIR ?? process.env.PI_COORDINATOR_LINK_DIR ?? stateDirectory(join(homedir(), '.local', 'state', 'starchoir-link'), join(homedir(), '.local', 'state', 'conning-link'), join(homedir(), '.local', 'state', 'pi-coordinator-link')); privateDir(dir);
  const config = configSchema.parse(JSON.parse(readPrivate(join(dir, 'link.json'))));
  if (config.sides[0].url === config.sides[1].url || config.sides[0].machine === config.sides[1].machine) throw new Error('A link requires two distinct coordinators and identities');
  const bridge = new CoordinatorLink(config.sides, config.names, dir, undefined, config.addresses, config.dashboardOrigins); bridge.start();
  let stopped = false; const stop = () => { if (stopped) return; stopped = true; bridge.stop(); }; process.on('SIGINT', stop); process.on('SIGTERM', stop);
} catch { console.error('Coordinator link failed. Check its private configuration and coordinator enrollments.'); process.exitCode = 1; }
