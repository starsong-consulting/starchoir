import { copyFileSync, existsSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const pi = resolve(process.argv[2] ?? '');
const pkg = JSON.parse(readFileSync(join(pi, 'package.json'), 'utf8'));
if (pkg.name !== '@earendil-works/pi-coding-agent' || !/^1\.\d+\.\d+(?:[-+].*)?$/.test(pkg.version)) throw new Error('Expected an Earendil Pi 1.x package');
const dir = join(pi, 'dist/bundle/chunks');
const before = 'abortHandler:()=>{this.restoreQueuedMessagesToEditor({abort:!0})},commandContextActions:';
const after = 'abortHandler:()=>{globalThis[Symbol.for("starchoir.cancel-tools.active")]?void this.session.abort():this.restoreQueuedMessagesToEditor({abort:!0})},commandContextActions:';
const marker = '\n;globalThis[Symbol.for("starchoir.cancel-tools.supported")]=true;\n';

const matches = readdirSync(dir).filter(name => name.endsWith('.js')).map(name => ({ path: join(dir, name), text: readFileSync(join(dir, name), 'utf8') })).filter(item => item.text.includes(before) || item.text.includes(after));
if (matches.length !== 1) throw new Error('Unexpected Pi bundle layout');
const { path, text } = matches[0];
if (text.split(after).length === 2 && text.endsWith(marker)) { console.log('Pi cancellation support already installed.'); process.exit(0); }
if (text.split(before).length !== 2 || text.includes(after) || text.includes(marker)) throw new Error('Pi abort handler does not match the supported runtime shape');
const backup = `${path}.starchoir-cancel-backup`;
if (existsSync(backup)) throw new Error('Pi bundle backup already exists');
copyFileSync(path, backup, 1);
const temporary = `${path}.starchoir-cancel-${process.pid}`;
writeFileSync(temporary, text.replace(before, after) + marker, { mode: statSync(path).mode, flag: 'wx' });
renameSync(temporary, path);
console.log(`Installed queue-preserving cancellation support for Pi ${pkg.version}.`);
