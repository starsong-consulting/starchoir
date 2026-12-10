import { readFileSync } from 'node:fs';
import { enroll } from '../../pi-extension/src/enroll.ts';
import { relayFetch, type Relay } from './transport.ts';
const [origin, tokenFile, stateDir, relayFile] = process.argv.slice(2);
try { const relay = JSON.parse(readFileSync(relayFile, 'utf8')) as Relay; const machine = await enroll(origin, tokenFile, 'Agent Mail broker', stateDir, relayFetch(relay)); console.log(JSON.stringify({ machine })); }
catch { console.error('Mail broker enrollment failed; private details suppressed.'); process.exitCode = 1; }
