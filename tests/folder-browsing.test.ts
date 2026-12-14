import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, linkSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionFiles } from '../packages/pi-extension/src/files.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import { randomUUID } from 'node:crypto';
const modified = (path: string) => Math.round(statSync(path).mtimeMs);

test('folder browsing is scoped to exported directories and lists dotfiles, hardlinks and links that resolve inside them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-folder-')); const cwd = join(dir, 'work'); const folder = join(dir, 'output'); const state = join(dir, 'state');
  mkdirSync(cwd); mkdirSync(folder); mkdirSync(join(folder, 'nested')); writeFileSync(join(folder, 'photo.png'), 'photo'); writeFileSync(join(folder, '.env'), 'secret'); writeFileSync(join(dir, 'outside'), 'secret');
  symlinkSync(join(dir, 'outside'), join(folder, 'symlink')); linkSync(join(dir, 'outside'), join(folder, 'hardlink'));
  const files = new SessionFiles(state, cwd, 'conversation'); const local = new SessionFiles(state, cwd, 'conversation', () => [], true);
  try {
    assert.equal(local.listFolder(folder, 0).error, 'denied'); files.exportFolder(folder);
    assert.deepEqual(local.listFolder(folder, 0).entries, [{ name: 'nested', kind: 'folder', modified: modified(join(folder, 'nested')) }, { name: '.env', kind: 'file', modified: modified(join(folder, '.env')) }, { name: 'hardlink', kind: 'file', modified: modified(join(folder, 'hardlink')) }, { name: 'photo.png', kind: 'file', modified: modified(join(folder, 'photo.png')) }]);
    symlinkSync(join(folder, 'nested'), join(folder, 'inner')); assert.deepEqual(local.listFolder(folder, 0).entries?.slice(0, 2), [{ name: 'inner', kind: 'folder', modified: modified(join(folder, 'nested')) }, { name: 'nested', kind: 'folder', modified: modified(join(folder, 'nested')) }]);
    assert.deepEqual(local.listFolder(join(folder, 'inner'), 0).entries, []);
    assert.deepEqual(files.execute({ kind: 'list_folder', path: join(folder, 'nested'), offset: 0 }).entries, []);
    for (const path of [dir, cwd, join(folder, '..'), join(folder, '.env'), join(folder, 'symlink')]) assert.equal(local.listFolder(path, 0).error, 'denied');
    files.exportFolder(folder, true); assert.equal(local.listFolder(folder, 0).error, 'denied');
  } finally { local.dispose(); files.dispose(); rmSync(dir, { recursive: true, force: true }); }
});

test('dashboard folder approval inside a dot directory covers its dotfiles and links across sessions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-hidden-')); const cwd = join(dir,'workspace'); const folder = join(dir,'.cache','review'); mkdirSync(folder,{recursive:true}); mkdirSync(cwd);
  const file = join(folder,'.notes'); writeFileSync(file,'ok'); writeFileSync(join(folder,'.env'),'private'); symlinkSync(file,join(folder,'alias'));
  const a = new SessionFiles(join(dir,'state'),cwd,'a'); const b = new SessionFiles(join(dir,'state'),cwd,'b');
  try { assert.equal(b.execute({kind:'read',path:file,offset:0}).error,'denied'); assert.equal(a.execute({kind:'grant',path:file,folder}).complete,true); assert.equal(b.execute({kind:'read',path:file,offset:0}).complete,true); assert.deepEqual(b.listFolder(folder,0).entries,[{name:'.env',kind:'file',modified:modified(join(folder,'.env'))},{name:'.notes',kind:'file',modified:modified(file)},{name:'alias',kind:'file',modified:modified(file)}]); assert.equal(b.execute({kind:'read',path:join(folder,'.env'),offset:0}).complete,true); assert.equal(b.execute({kind:'read',path:join(folder,'alias'),offset:0}).path,file); }
  finally { a.dispose(); b.dispose(); rmSync(dir,{recursive:true,force:true}); }
});

test('folder browsing and image streams use authenticated file transport without model messages', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-folder-http-')); const cwd = join(dir, 'work'); const folder = join(dir, 'output'); mkdirSync(cwd); mkdirSync(folder);
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]); writeFileSync(join(folder, 'image.png'), png); writeFileSync(join(folder, 'file.txt'), 'text');
  const files = new SessionFiles(join(dir, 'state'), cwd, 'session'); files.exportFolder(folder);
  const h = await harness(); const config = await h.enroll();
  const client = new AgentClient({ config, runtime: randomUUID(), content: true, summary: () => ({ localId: 'session', cwd, state: 'idle', pending: false }), execute: () => 'invoked', status: () => {}, files: operation => files.execute(operation) });
  try {
    client.start(); await until(() => h.app.inventory().sessions.length === 1); const session = h.app.inventory().sessions[0].id;
    const list = { session, operation: { kind: 'list_folder', path: folder, offset: 0 } };
    const image = `/api/folder-image?${new URLSearchParams({ session, path: join(folder, 'image.png') })}`;
    assert.equal((await h.request('/api/files', list)).status, 401); assert.equal((await h.request(image)).status, 401); await h.login();
    const response = await h.request('/api/files', list); assert.equal(response.status, 200); assert.deepEqual((await response.json() as { entries: unknown }).entries, [{ name: 'file.txt', kind: 'file', modified: modified(join(folder, 'file.txt')) }, { name: 'image.png', kind: 'file', modified: modified(join(folder, 'image.png')) }]);
    const images = await Promise.all(Array.from({ length: 6 }, () => h.request(image).then(async r => ({ status: r.status, type: r.headers.get('content-type'), bytes: Buffer.from(await r.arrayBuffer()) }))));
    for (const result of images) { assert.equal(result.status, 200); assert.equal(result.type, 'image/png'); assert.deepEqual(result.bytes, png); }
    assert.equal((await h.request(`/api/folder-image?${new URLSearchParams({ session, path: join(folder, 'file.txt') })}`)).status, 415);
    const legacy = new FakeAgent(config, randomUUID(), { content: true, files: true }); await until(() => legacy.registered);
    const old = h.app.inventory().sessions.find(row => row.runtime === legacy.runtime)!;
    assert.equal((await h.request('/api/files', { ...list, session: old.id })).status, 409); assert.equal(legacy.closed, false); legacy.close();
  } finally { client.stop(); await h.close(); files.dispose(); rmSync(dir, { recursive: true, force: true }); }
});

test('paged candidates resume across local readers but never retain export approval', () => {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-pages-')); const folder=join(dir,'photos'), state=join(dir,'state'); mkdirSync(folder);
  const files=new SessionFiles(state,dir,'a'); const local=(id:string)=>new SessionFiles(state,dir,id,undefined,true);
  try {
    for(let i=0;i<1024;i++) writeFileSync(join(folder,`${String(i).padStart(4,'0')}.jpg`),'img');
    files.exportFolder(folder); const first=local('a').listFolder(folder,0);
    assert.ok(first.more && first.entries!.length<200);
    const names=first.entries!.map(e=>e.name);
    for(let more=true;more;) { const page=local('a').listFolder(folder,names.length); assert.ok(page.entries!.length); names.push(...page.entries!.map(e=>e.name)); more=!!page.more; }
    assert.equal(names.length,1024); assert.equal(new Set(names).size,1024);
    assert.equal(local('b').listFolder(folder,48).error,'denied'); files.exportFolder(folder,true); assert.equal(local('a').listFolder(folder,48).error,'denied');
    files.exportFolder(folder); mkdirSync(join(folder,'new-directory')); assert.equal(local('a').listFolder(folder,0).entries![0].name,'new-directory');
  } finally {files.dispose();rmSync(dir,{recursive:true,force:true});}
});

test('negotiated host thumbnails honor revalidation, changed versions and revoked exports without full reads',async t=>{
  const {spawnSync}=await import('node:child_process');
  if(spawnSync('python3',['-I','-c','from PIL import Image,WebPImagePlugin']).status!==0){t.skip('encoder not installed');return;}
  const dir=mkdtempSync(join(tmpdir(),'starchoir-thumb-grants-'));const cwd=join(dir,'work'),folder=join(dir,'exports');mkdirSync(cwd);mkdirSync(folder);
  const path=join(folder,'photo.png');const draw=(color:string)=>assert.equal(spawnSync('python3',['-I','-c',`from PIL import Image;import sys;Image.new('RGB',(640,480),sys.argv[2]).save(sys.argv[1])`,path,color]).status,0);draw('blue');
  const files=new SessionFiles(join(dir,'state'),cwd,'s');files.exportFolder(folder);const h=await harness(); const ops:string[]=[];
  const client=new AgentClient({config:await h.enroll(),runtime:randomUUID(),content:true,largeFileReads:true,imageThumbnails:true,summary:()=>({localId:'s',cwd,state:'idle',pending:false}),execute:()=>{throw Error('Unexpected command');},status:()=>{},files:op=>{ops.push(op.kind);return op.kind==='thumbnail'?files.imageThumbnail(op.path,op.digest):files.execute(op);}});
  try{client.start();await until(()=>h.app.inventory().sessions.some(row=>row.files));await h.login();const session=h.app.inventory().sessions[0].id;const url=`/api/folder-image?${new URLSearchParams({session,path,thumb:'1'})}`;
    const first=await h.request(url);assert.equal(first.status,200);assert.equal(first.headers.get('content-type'),'image/webp');const etag=first.headers.get('etag')!;assert.equal(Buffer.from(await first.arrayBuffer()).subarray(8,12).toString(),'WEBP');
    const conditional=()=>h.request(url,undefined,{'If-None-Match':etag});assert.equal((await conditional()).status,304);draw('red');const changed=await conditional();assert.equal(changed.status,200);assert.notEqual(changed.headers.get('etag'),etag);await changed.arrayBuffer();
    files.exportFolder(folder,true);assert.equal((await conditional()).status,403);assert.equal((await h.request('/api/files',{session,operation:{kind:'thumbnail',path}})).status,403);assert.deepEqual(ops,Array(4).fill('thumbnail'));
  } finally {client.stop();await h.close();files.dispose();rmSync(dir,{recursive:true,force:true});}
});

for (const local of [false, true]) test(`version-bound image URLs are immutable only while the token names the file and never bypass authorization (${local ? 'same host' : 'relayed'})`, async t => {
  const { spawnSync } = await import('node:child_process'); const { createHash } = await import('node:crypto'); const { readFileSync, readdirSync, realpathSync } = await import('node:fs');
  if (spawnSync('python3', ['-I', '-c', 'from PIL import Image,WebPImagePlugin']).status !== 0) { t.skip('encoder not installed'); return; }
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-image-versions-')); const cwd = join(dir, 'work'), folder = join(dir, 'exports'), state = join(dir, 'state'); mkdirSync(cwd); mkdirSync(folder);
  const path = join(folder, 'photo.png'), outside = join(dir, 'outside.png');
  const draw = (target: string, color: string) => assert.equal(spawnSync('python3', ['-I', '-c', 'from PIL import Image;import sys;Image.new("RGB",(640,480),sys.argv[2]).save(sys.argv[1])', target, color]).status, 0);
  draw(path, 'blue'); draw(outside, 'green');
  const files = new SessionFiles(state, cwd, 's'); files.exportFolder(folder);
  const h = await harness(500, local ? { localAgentDir: state, localAgentLoopback: true } : {}); const config = await h.enroll();
  writeFileSync(join(state, 'machine.json'), JSON.stringify({ url: config.url, machine: config.machine, privateKey: config.privateKey }), { mode: 0o600 });
  const sha = (value: string) => createHash('sha256').update(value).digest('hex');
  const client = new AgentClient({ config, runtime: randomUUID(), content: true, largeFileReads: true, imageThumbnails: true, localFileImport: local, localFileState: sha(`${state}\0${realpathSync(state)}`), localFileProof: id => sha(readFileSync(join(state, 'incoming', `probe-${id}`), 'utf8')), summary: () => ({ localId: 's', cwd, state: 'idle', pending: false }), execute: () => { throw Error('Unexpected command'); }, status: () => {}, files: op => { ops.add(op.kind); return op.kind === 'thumbnail' ? files.imageThumbnail(op.path, op.digest, op.version) : files.execute(op); } });
  const ops = new Set<string>();
  try {
    client.start(); await until(() => h.app.inventory().sessions.some(row => row.files));
    if (local) await until(() => { try { return readdirSync(join(state, 'incoming')).length === 0; } catch { return false; } });
    await h.login(); const session = h.app.inventory().sessions[0].id;
    const versions = async (paths: string[]) => { const response = await h.request('/api/files', { session, operation: { kind: 'versions', paths } }); assert.equal(response.status, 200); return (await response.json()).versions as (string | null)[]; };
    const get = async (target: string, v: string, thumb: boolean) => { const response = await h.request(`/api/folder-image?${new URLSearchParams({ session, path: target, v, ...(thumb ? { thumb: '1' } : {}) })}`); await response.arrayBuffer(); return response; };
    const listed = await h.request('/api/files', { session, operation: { kind: 'list_folder', path: folder, offset: 0 } });
    const [entry] = (await listed.json()).entries; assert.equal(entry.name, 'photo.png'); assert.match(entry.version, /^[a-f0-9]{32}$/);
    const [token, denied] = await versions([path, outside]); assert.equal(token, entry.version); assert.equal(denied, null);
    const read = (offset: number, version?: string) => h.request('/api/files', { session, operation: { kind: 'read', path, offset, length: 8, version } });
    const first = await (await read(0)).json();
    assert.deepEqual(Buffer.from(first.data, 'base64'), readFileSync(path).subarray(0, 8));
    assert.equal(first.offset, 8); assert.equal(first.complete, false);
    const second = await (await read(8, first.version)).json();
    assert.deepEqual(Buffer.from(second.data, 'base64'), readFileSync(path).subarray(8, 16));
    assert.equal(ops.has('read'), !local);
    for (const thumb of [true, false]) { const response = await get(path, token!, thumb); assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, max-age=31536000, immutable'); assert.equal(response.headers.get('vary'), 'Cookie'); }
    // A token is never a credential: a path outside the session's scope stays denied.
    assert.equal((await get(outside, token!, true)).status, 403); assert.equal((await get(outside, token!, false)).status, 403);
    draw(path, 'red'); const [next] = await versions([path]); assert.match(next!, /^[a-f0-9]{32}$/); assert.notEqual(next, token);
    assert.equal((await read(8, first.version)).status, 403);
    for (const thumb of [true, false]) {
      const stale = await get(path, token!, thumb); assert.equal(stale.status, 200); assert.equal(stale.headers.get('cache-control'), 'private, no-cache, must-revalidate');
      assert.equal((await get(path, next!, thumb)).headers.get('cache-control'), 'private, max-age=31536000, immutable');
    }
    files.exportFolder(folder, true); assert.equal((await read(0)).status, 403); assert.equal((await get(path, next!, true)).status, 403); assert.equal((await get(path, next!, false)).status, 403); assert.deepEqual(await versions([path]), [null]);
    assert.deepEqual([...ops].sort(), local ? [] : ['list_folder', 'read', 'thumbnail', 'versions']);
  } finally { client.stop(); await h.close(); files.dispose(); rmSync(dir, { recursive: true, force: true }); }
});

test('hosts without version support keep plain listings and reject version lookups', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-image-versions-old-')); const cwd = join(dir, 'work'), folder = join(dir, 'exports'); mkdirSync(cwd); mkdirSync(folder); writeFileSync(join(folder, 'photo.png'), 'x');
  const files = new SessionFiles(join(dir, 'state'), cwd, 's'); files.exportFolder(folder); const h = await harness(); const ops: unknown[] = [];
  // An older host advertises neither thumbnails nor versions and would reject unknown fields.
  const client = new AgentClient({ config: await h.enroll(), runtime: randomUUID(), content: true, largeFileReads: true, summary: () => ({ localId: 's', cwd, state: 'idle', pending: false }), execute: () => { throw Error('Unexpected command'); }, status: () => {}, files: op => { ops.push(op); return files.execute(op); } });
  try {
    client.start(); await until(() => h.app.inventory().sessions.some(row => row.files)); await h.login(); const session = h.app.inventory().sessions[0].id;
    const listed = await h.request('/api/files', { session, operation: { kind: 'list_folder', path: folder, offset: 0 } }); assert.deepEqual((await listed.json()).entries, [{ name: 'photo.png', kind: 'file', modified: modified(join(folder, 'photo.png')) }]);
    assert.deepEqual(ops, [{ kind: 'list_folder', path: folder, offset: 0 }]);
    assert.equal((await h.request('/api/files', { session, operation: { kind: 'versions', paths: [join(folder, 'photo.png')] } })).status, 409); assert.equal(ops.length, 1);
  } finally { client.stop(); await h.close(); files.dispose(); rmSync(dir, { recursive: true, force: true }); }
});
