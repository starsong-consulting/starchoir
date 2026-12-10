// Run with node_modules/.bin/tsx scripts/bench-folder.ts (Python with Pillow required).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs, { mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, sep } from 'node:path';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { SessionFiles } from '../packages/pi-extension/src/files.ts';
import { harness, sleep, temp, until } from '../packages/test-fixtures/fakes.ts';

const clock = () => performance.now();
const ms = (t:number) => Math.round((clock()-t)*10)/10;
for (const local of [false,true]) {
  const dir=temp(), cwd=join(dir,'work'), state=join(dir,'state'), folder=join(dir,'photos'); mkdirSync(cwd); mkdirSync(folder);
  execFileSync('python3',['-c',`from PIL import Image
import sys,random,os
r=random.Random(42)
for i in range(8): Image.frombytes('RGB',(1600,1200),r.randbytes(1600*1200*3)).save(os.path.join(sys.argv[1],f'{i}.jpg'),quality=84)
im=Image.new('RGB',(320,240),'steelblue')
for i in range(1200): im.save(os.path.join(sys.argv[1],f'tile-{i}.jpg'))`,folder]);
  let scans=0,stats=0;
  const scan=fs.readdirSync, stat=fs.lstatSync;
  fs.readdirSync=((...args:Parameters<typeof scan>)=>{if(args[0]===folder)scans++;return scan(...args);}) as typeof scan;
  fs.lstatSync=((...args:Parameters<typeof stat>)=>{if(String(args[0]).startsWith(folder+sep))stats++;return stat(...args);}) as typeof stat;
  syncBuiltinESMExports();
  const files=new SessionFiles(state,cwd,'bench'); files.exportFolder(folder);
  const h=await harness(1000, local ? {localAgentDir:state, localAgentLoopback:true}:{}), config=await h.enroll();
  writeFileSync(join(state,'machine.json'),JSON.stringify({url:config.url,machine:config.machine,privateKey:config.privateKey}),{mode:0o600});
  const sha=(s:string)=>createHash('sha256').update(s).digest('hex'); let reads=0, hostBytes=0;
  const client=new AgentClient({config,runtime:randomUUID(),content:true,largeFileReads:true,imageThumbnails:true,localFileImport:local,localFileState:sha(`${state}\0${realpathSync(state)}`), localFileProof:id=>sha(readFileSync(join(state,'incoming',`probe-${id}`),'utf8')),summary:()=>({localId:'bench',cwd,state:'idle',pending:false}),execute:()=>{throw Error('Unexpected command');},status:()=>{},files:op=>{if(op.kind==='thumbnail')return files.imageThumbnail(op.path,op.digest).then(r=>{reads++;hostBytes+=Buffer.byteLength(r.data??'','base64');return r;});const result=files.execute(op); if(op.kind==='read'){reads++;hostBytes+=Buffer.byteLength(result.data??'','base64');} return result;}});
  try {
    client.start(); await until(()=>h.app.inventory().sessions.some(row=>row.files)); if(local){await until(()=>{try{return readdirSync(join(state,'incoming')).length===0;}catch{return false;}});await sleep(60);} await h.login(); const session=h.app.inventory().sessions[0].id;
    const tags=new Map<string,string>();
    for(const warm of [false,true]) {
      scans=0;stats=0;let pages=0,count=0, first=0,firstCount=0,listBytes=0;const start=clock();
      while(true){const r=await h.request('/api/files',{session,operation:{kind:'list_folder',path:folder,offset:count}});assert.equal(r.status,200);const text=await r.text(),page=JSON.parse(text);listBytes+=Buffer.byteLength(text);count+=page.entries.length;pages++;if(pages===1){first=ms(start);firstCount=count;}if(!page.more)break;}
      assert.equal(count,1208); const listing={first,firstCount,complete:ms(start),pages,listBytes,scans,stats};
      reads=0;hostBytes=0;let httpBytes=0,thumbBytes=0; const request=async(n:number,thumb:boolean)=>{const url='/api/folder-image?'+new URLSearchParams({session,path:join(folder,n+'.jpg'),...(thumb?{thumb:'1'}:{})});const tag=tags.get(url);const t=clock();const r=await h.request(url,undefined,tag?{'If-None-Match':tag}:{});assert.equal(r.status,warm?304:200);const firstByte=ms(t);tags.set(url,r.headers.get('etag')!);const bytes=(await r.arrayBuffer()).byteLength;httpBytes+=bytes;if(thumb)thumbBytes+=bytes;return {firstByte,done:ms(t)};};
      const thumbs=[0,1,2].map(n=>request(n,true));await sleep(3);const preview=await request(3,false);const thumbTimes=await Promise.all(thumbs);
      console.log(JSON.stringify({local,warm,listing,thumbTimes,preview,httpRequests:4,httpBytes,thumbBytes,relayReads:reads,relayFileBytes:hostBytes}));
      if(local)assert.equal(reads,0);
    }
  } finally {fs.readdirSync=scan;fs.lstatSync=stat;syncBuiltinESMExports();client.stop();await h.close();files.dispose();rmSync(dir,{recursive:true,force:true});}
}
