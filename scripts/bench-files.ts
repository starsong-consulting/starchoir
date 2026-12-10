// Run with node_modules/.bin/tsx scripts/bench-files.ts [local|relay] (Python with Pillow required).
// Starts a disposable coordinator and a synthetic host over loopback, then times file
// paths over real HTTP: listing, thumbnail grid (cold, warm, after a coordinator/host
// restart), downloads, PDF preview start and an interactive HTML preview with assets.
// The restart phase runs in a child process so no in-process cache survives.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { createCoordinator } from '../apps/coordinator/src/server.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { SessionFiles } from '../packages/pi-extension/src/files.ts';
import { sleep, temp, until } from '../packages/test-fixtures/fakes.ts';

const modes = process.argv[2] ? [process.argv[2]] : ['local', 'relay'];
const child = process.env.BENCH_STATE;
// BENCH_ONLY=listing,thumb,gallery,pdf,html,download limits the phases.
const want = (phase: string) => !process.env.BENCH_ONLY || process.env.BENCH_ONLY.split(',').includes(phase);
const now = () => performance.now();
const round = (n: number) => Math.round(n);

function fixture(root: string) {
  const cwd = join(root, 'work'), folder = join(root, 'listing');
  mkdirSync(join(cwd, 'grid'), { recursive: true }); mkdirSync(join(cwd, 'site', 'img'), { recursive: true }); mkdirSync(folder);
  execFileSync('python3', ['-c', `from PIL import Image
import random,sys,os
r=random.Random(7); cwd=sys.argv[1]
pages=[]
for i in range(24):
  im=Image.frombytes('RGB',(1600,1200),r.randbytes(5760000)); im.save(os.path.join(cwd,'grid',f'{i}.jpg'),quality=84)
  if i<20: pages.append(im)
pages[0].save(os.path.join(cwd,'doc.pdf'),save_all=True,append_images=pages[1:])`, cwd]);
  for (let i = 0; i < 6; i++) copyFileSync(join(cwd, 'grid', `${i}.jpg`), join(cwd, 'site', 'img', `${i}.jpg`));
  writeFileSync(join(cwd, 'site', 'style.css'), 'body{font:14px sans-serif;background:url(img/5.jpg)}\nimg{width:200px}\n');
  writeFileSync(join(cwd, 'site', 'index.html'), `<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><h1>Report</h1>${Array.from({ length: 5 }, (_, i) => `<img src="img/${i}.jpg">`).join('')}<p>${'text '.repeat(20000)}</p></body></html>`);
  if (want('download')) for (const [name, mb] of [['50.bin', 50], ['500.bin', 500]] as const) {
    const fd = openSync(join(cwd, name), 'w'); const block = randomBytes(1024 * 1024);
    for (let i = 0; i < mb; i++) writeSync(fd, block); closeSync(fd);
  }
  for (let i = 0; i < 1000; i++) writeFileSync(join(folder, `entry-${String(i).padStart(4, '0')}.txt`), String(i));
  return { cwd, folder };
}

async function freePort() {
  const server = createServer(); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port; await new Promise<void>(resolve => server.close(() => resolve())); return port;
}

async function start(root: string, local: boolean) {
  const coordDir = join(root, 'coordinator'), state = join(root, 'state'), cwd = join(root, 'work');
  const fresh = !existsSync(coordDir); mkdirSync(coordDir, { recursive: true, mode: 0o700 }); mkdirSync(state, { recursive: true, mode: 0o700 });
  const port = await freePort(), origin = `http://127.0.0.1:${port}`;
  const app = createCoordinator({ dir: coordDir, origin, port, heartbeatMs: 1500, ...(local ? { localAgentDir: state, localAgentOrigin: origin } : {}) });
  await app.listen();
  const configFile = join(root, 'config.json');
  let config: { machine: string; privateKey: string; publicKey: string; token: string; url: string };
  if (fresh) {
    const output = join(coordDir, randomUUID()); app.store.enrollmentToken(output);
    const token = readFileSync(output, 'utf8').trim(); const keys = generateKeyPairSync('ed25519');
    const publicKey = keys.publicKey.export({ format: 'pem', type: 'spki' }).toString();
    const response = await fetch(origin + '/api/enroll', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, label: 'bench', publicKey }) });
    assert.equal(response.status, 201);
    config = { machine: ((await response.json()) as { machine: string }).machine, privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(), publicKey, token, url: origin };
  } else config = JSON.parse(readFileSync(configFile, 'utf8'));
  config.url = origin; writeFileSync(configFile, JSON.stringify(config));
  writeFileSync(join(state, 'machine.json'), JSON.stringify({ url: config.url, machine: config.machine, privateKey: config.privateKey }), { mode: 0o600 });
  const files = new SessionFiles(state, cwd, 'bench'); if (fresh) { files.exportFolder(join(root, 'listing')); files.exportFolder(join(cwd, 'grid')); }
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  const client = new AgentClient({ config, runtime: randomUUID(), content: true, largeFileReads: true, largeFiles: true, imageThumbnails: true, localFileImport: local, localFileState: sha(`${state}\0${realpathSync(state)}`), localFileProof: id => sha(readFileSync(join(state, 'incoming', `probe-${id}`), 'utf8')), summary: () => ({ localId: 'bench', cwd, state: 'idle', pending: false }), execute: () => { throw Error('Unexpected command'); }, status: () => {}, files: op => op.kind === 'thumbnail' ? files.imageThumbnail(op.path, op.digest, op.version) : files.execute(op) } as ConstructorParameters<typeof AgentClient>[0]);
  client.start();
  await until(() => app.inventory().sessions.some(row => row.files), 10000);
  if (local) { await until(() => { try { return readdirSync(join(state, 'incoming')).length === 0; } catch { return false; } }, 10000); await sleep(60); }
  const login = await fetch(origin + '/api/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: readFileSync(join(coordDir, 'admin-token'), 'utf8').trim() }) });
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const session = app.inventory().sessions[0].id;
  const request = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) => fetch(origin + path, { ...init, headers: { Origin: origin, Cookie: cookie, 'Sec-Fetch-Site': 'same-origin', ...init.headers } });
  return { session, request, cwd, origin, cookie, async stop() { client.stop(); await app.close(); files.dispose(); } };
}
type Env = Awaited<ReturnType<typeof start>>;

async function pool<T>(items: T[], width: number, run: (item: T) => Promise<void>) {
  const queue = [...items]; await Promise.all(Array.from({ length: width }, async () => { for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item); }));
}

// Browser-like: six connections per origin, If-None-Match from a prior pass when given.
async function thumbGrid(env: Env, tags: Map<string, string>, conditional: boolean) {
  const t = now(); const done: number[] = []; let bytes = 0, notModified = 0;
  await pool(Array.from({ length: 24 }, (_, i) => i), 6, async i => {
    const url = '/api/folder-image?' + new URLSearchParams({ session: env.session, path: join(env.cwd, 'grid', `${i}.jpg`) }) + '&thumb=1';
    const tag = conditional ? tags.get(String(i)) : undefined; // Sessions get new ids after a restart.
    const r = await env.request(url, { headers: tag ? { 'If-None-Match': tag } : {} });
    assert.ok(r.status === 200 || r.status === 304, `thumb ${r.status}`);
    if (r.status === 304) notModified++; bytes += (await r.arrayBuffer()).byteLength; tags.set(String(i), r.headers.get('etag')!); done.push(now() - t);
  });
  done.sort((a, b) => a - b); return { first: round(done[0]), all: round(done.at(-1)!), notModified, bytes };
}

// The dashboard's folder view: list the exported grid, then load every tile with a
// browser-like HTTP cache. An immutable response is reused without a request; any
// other cached response is revalidated with If-None-Match. Keys leave out the session,
// which gets a new id after a restart.
type Cached = { tag: string; immutable: boolean };
async function gallery(env: Env, cache: Map<string, Cached>) {
  const t = now(); const done: number[] = []; let requests = 0, notModified = 0, fromCache = 0, bytes = 0;
  const r = await env.request('/api/files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: env.session, operation: { kind: 'list_folder', path: join(env.cwd, 'grid'), offset: 0 } }) });
  assert.equal(r.status, 200); const entries = (await r.json() as { entries: { name: string; version?: string }[] }).entries; assert.equal(entries.length, 24);
  const listed = now() - t;
  await pool(entries, 6, async entry => {
    const query = new URLSearchParams({ path: join(env.cwd, 'grid', entry.name), ...(entry.version ? { v: entry.version } : {}) });
    const key = query.toString(), saved = cache.get(key);
    if (saved?.immutable) { fromCache++; done.push(now() - t); return; }
    requests++;
    const response = await env.request(`/api/folder-image?session=${encodeURIComponent(env.session)}&${key}&thumb=1`, { headers: saved ? { 'If-None-Match': saved.tag } : {} });
    assert.ok(response.status === 200 || response.status === 304, `gallery ${response.status}`);
    if (response.status === 304) notModified++; bytes += (await response.arrayBuffer()).byteLength;
    cache.set(key, { tag: response.headers.get('etag')!, immutable: /\bimmutable\b/.test(response.headers.get('cache-control') ?? '') }); done.push(now() - t);
  });
  done.sort((a, b) => a - b); return { listed: round(listed), all: round(done.at(-1)!), requests, notModified, fromCache, bytes };
}

async function listing(env: Env, folder: string) {
  const t = now(); let count = 0, pages = 0, first = 0;
  for (;;) {
    const r = await env.request('/api/files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: env.session, operation: { kind: 'list_folder', path: folder, offset: count } }) });
    assert.equal(r.status, 200); const page = await r.json() as { entries: unknown[]; more: boolean };
    count += page.entries.length; pages++; if (pages === 1) first = now() - t; if (!page.more) break;
  }
  assert.equal(count, 1000); return { first: round(first), complete: round(now() - t), pages };
}

// curl consumes the body in another process, so CPU time here is the coordinator and host.
async function download(env: Env, name: string) {
  const url = env.origin + '/api/download?' + new URLSearchParams({ session: env.session, path: join(env.cwd, name) });
  const cpu = process.cpuUsage();
  const curl = spawn('curl', ['-sS', '-o', '/dev/null', '-w', '%{http_code} %{time_starttransfer} %{time_total} %{size_download}', '-H', `Cookie: ${env.cookie}`, '-H', `Origin: ${env.origin}`, '-H', 'Sec-Fetch-Site: same-origin', url]);
  let out = ''; curl.stdout.on('data', chunk => { out += chunk; }); await once(curl, 'close');
  const [status, ttfb, total, bytes] = out.trim().split(' ').map(Number); assert.equal(status, 200);
  const used = process.cpuUsage(cpu);
  return { ttfb: round(ttfb * 1000), total: round(total * 1000), MBps: round(bytes / 1048576 / total), cpuMs: round((used.user + used.system) / 1000) };
}

// Dashboard probe (16 KiB JSON read) then pdf.js: full GET for headers, tail range, head range.
async function pdfStart(env: Env) {
  const path = join(env.cwd, 'doc.pdf'); const t = now();
  const probe = await env.request('/api/files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: env.session, operation: { kind: 'read', path, offset: 0, length: 16384 } }) });
  const info = await probe.json() as { version: string; total: number }; const probed = now() - t;
  const url = '/api/pdf?' + new URLSearchParams({ session: env.session, path, version: info.version });
  const abort = new AbortController(); const head = await env.request(url, { signal: abort.signal }); assert.equal(head.status, 200); abort.abort(); await head.body?.cancel().catch(() => {});
  const chunk = 256 * 1024;
  for (const range of [`bytes=${info.total - chunk}-${info.total - 1}`, `bytes=0-${chunk - 1}`]) {
    const r = await env.request(url, { headers: { Range: range } }); assert.equal(r.status, 206); assert.equal((await r.arrayBuffer()).byteLength, chunk);
  }
  return { probe: round(probed), firstPages: round(now() - t) };
}

async function htmlPreview(env: Env) {
  const t = now(); const doc = '/api/html-doc/' + encodeURIComponent(env.session) + join(env.cwd, 'site', 'index.html').split('/').map(encodeURIComponent).join('/');
  const r = await env.request(doc, { headers: { 'Sec-Fetch-Dest': 'document' } }); assert.equal(r.status, 200); const html = await r.text(); const docMs = now() - t;
  const assets = [...html.matchAll(/(?:src|href)="(\/api\/html-asset\/[^"]+)"/g)].map(m => m[1].replaceAll('&amp;', '&'));
  let count = 0;
  await Promise.all(assets.map(async url => {
    const style = url.endsWith('.css'); const a = await env.request(url, { headers: { Origin: 'null', 'Sec-Fetch-Dest': style ? 'style' : 'image' } }); assert.equal(a.status, 200, url);
    const body = Buffer.from(await a.arrayBuffer()); count++;
    if (style) for (const m of body.toString().matchAll(/url\(["']?(\/api\/html-asset\/[^"')]+)/g)) { const b = await env.request(m[1], { headers: { Origin: 'null', 'Sec-Fetch-Dest': 'image' } }); assert.equal(b.status, 200); await b.arrayBuffer(); count++; }
  }));
  return { document: round(docMs), withAssets: round(now() - t), assets: count };
}

async function measure(mode: string) {
  const local = mode === 'local'; const root = temp(); const { folder } = fixture(root);
  const env = await start(root, local); const tags = new Map<string, string>(); const galleryCache = new Map<string, Cached>();
  try {
    const result: Record<string, unknown> = { mode };
    if (want('listing')) { result.listingCold = await listing(env, folder); result.listingWarm = await listing(env, folder); }
    if (want('gallery')) { result.galleryCold = await gallery(env, galleryCache); result.galleryWarm = await gallery(env, galleryCache); }
    if (want('thumb')) {
      result.thumbCold = await thumbGrid(env, tags, false);
      result.thumbWarm = await thumbGrid(env, tags, true);
      result.thumbWarmNoCache = await thumbGrid(env, new Map(), false);
    }
    if (want('pdf')) result.pdf = await pdfStart(env);
    if (want('html')) result.html = await htmlPreview(env);
    if (want('download')) { result.download50 = await download(env, '50.bin'); result.download500 = await download(env, '500.bin'); }
    writeFileSync(join(root, 'tags.json'), JSON.stringify([...tags])); writeFileSync(join(root, 'gallery.json'), JSON.stringify([...galleryCache]));
    await env.stop();
    if (want('thumb') || want('gallery')) {
      const restarted = spawnSync(process.execPath, ['--import', 'tsx', process.argv[1], mode], { env: { ...process.env, BENCH_STATE: root }, encoding: 'utf8' });
      if (restarted.status !== 0) throw new Error(restarted.stderr);
      Object.assign(result, JSON.parse(restarted.stdout.trim().split('\n').at(-1)!));
    }
    console.log(JSON.stringify(result));
  } finally { rmSync(root, { recursive: true, force: true }); }
}

async function afterRestart(root: string, mode: string) {
  const env = await start(root, mode === 'local'); const tags = new Map<string, string>(JSON.parse(readFileSync(join(root, 'tags.json'), 'utf8')));
  try {
    const result: Record<string, unknown> = {};
    if (want('thumb')) { result.thumbRestartRevalidate = await thumbGrid(env, tags, true); result.thumbRestartNoCache = await thumbGrid(env, new Map(), false); }
    if (want('gallery')) result.galleryRestart = await gallery(env, new Map(JSON.parse(readFileSync(join(root, 'gallery.json'), 'utf8'))));
    console.log(JSON.stringify(result));
  } finally { await env.stop(); }
}

if (child) await afterRestart(child, modes[0]);
else for (const mode of modes) await measure(mode);
process.exit(0);
