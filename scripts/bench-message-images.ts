// JSDOM Conversation + real coordinator/host. For native <img> requests, drive the GET
// explicitly (JSDOM doesn't decode images). 'Full' ends at complete bytes, not paint.
import assert from 'node:assert/strict';
import React from 'react';
import { JSDOM } from 'jsdom';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { SessionFiles } from '../packages/pi-extension/src/files.ts';
import { harness, sleep, temp, until } from '../packages/test-fixtures/fakes.ts';
const dom=new JSDOM('<body/>',{url:'https://coordinator.test'}); Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement});
Object.defineProperty(dom.window.document,'scrollingElement',{value:dom.window.document.documentElement});
const {render,fireEvent,cleanup}=await import('@testing-library/react'); const {FileContext}=await import('../apps/web/src/FileAttachment.tsx');const {Conversation}=await import('../apps/web/src/SessionTimeline.tsx');const native=globalThis.fetch;
for(const local of [true,false]) {
 const dir=temp(),cwd=join(dir,'work'),state=join(dir,'state');mkdirSync(cwd);execFileSync('python3',['-c',`from PIL import Image
import random,sys,os
r=random.Random(460)
for i in range(5):Image.frombytes('RGB',(1600,1200),r.randbytes(5760000)).save(os.path.join(sys.argv[1],f'{i}.jpg'),quality=84)`,cwd]);
 const files=new SessionFiles(state,cwd,'message');const h=await harness(1500,local?{localAgentDir:state,localAgentLoopback:true}:{}),config=await h.enroll();writeFileSync(join(state,'machine.json'),JSON.stringify({url:config.url,machine:config.machine,privateKey:config.privateKey}),{mode:0o600});
 const sha=(s:string)=>createHash('sha256').update(s).digest('hex');let hostReads=0,hostBytes=0;
 const client=new AgentClient({config,runtime:randomUUID(),content:true,largeFileReads:true,imageThumbnails:true,localFileImport:local,localFileState:sha(`${state}\0${realpathSync(state)}`),localFileProof:id=>sha(readFileSync(join(state,'incoming',`probe-${id}`),'utf8')),summary:()=>({localId:'message',cwd,state:'idle',pending:false}),execute:()=>{throw Error('Unexpected command');},status:()=>{},files:op=>{if(op.kind==='thumbnail')return files.imageThumbnail(op.path,op.digest,op.version).then(r=>{hostReads++;hostBytes+=Buffer.byteLength(r.data??'','base64');return r;});const r=files.execute(op);if(op.kind==='read'){hostReads++;hostBytes+=Buffer.byteLength(r.data??'','base64');}return r;}});
 try {client.start();await until(()=>h.app.inventory().sessions.some(row=>row.files));if(local){await until(()=>{try{return readdirSync(join(state,'incoming')).length===0;}catch{return false;}});await sleep(60);}await h.login();const session=h.app.inventory().sessions[0].id;
 const cache=new Map<string,{tag:string;bytes:ArrayBuffer;type:string;immutable:boolean}>();
 for(const warm of [false,true]){let httpBytes=0,readPosts=0,versionPosts=0,fullGets=0,cacheHits=0;hostReads=0;hostBytes=0; const starts:number[][]=[[],[],[],[],[]],paint:number[]=[];const t=performance.now(), elapsed=()=>Math.round(performance.now()-t);
 globalThis.fetch=async(url,init)=>{const path=String(url);if(!path.startsWith('/'))return native(url,init); const src=new URL(path,h.origin);const original=src.searchParams.get('path')??'';const i=Number(original.split('/').pop()?.split('.')[0]);const thumb=src.searchParams.has('thumb');
 const saved=cache.get(path);if(saved?.immutable&&init?.cache!=='no-cache'&&init?.cache!=='reload'){cacheHits++;return new Response(saved.bytes,{headers:{etag:saved.tag,'content-type':saved.type}});}
 if(thumb)starts[i].push(elapsed());else if(path==='/api/files'){if(String(init?.body).includes('"kind":"versions"'))versionPosts++;else readPosts++;}else fullGets++;const r=await native(src,{...init,headers:{Origin:h.origin,Cookie:h.cookie,...init?.headers,...(saved?{'If-None-Match':saved.tag}:{})}});const bytes=await r.arrayBuffer();httpBytes+=bytes.byteLength;
 if(r.status===304 && saved)return new Response(saved.bytes,{headers:{etag:saved.tag,'content-type':saved.type}});
 const tag=r.headers.get('etag');if(tag&&r.ok)cache.set(path,{tag,bytes,type:r.headers.get('content-type')!,immutable:/\bimmutable\b/.test(r.headers.get('cache-control')??'')});return new Response(bytes,{status:r.status,headers:r.headers});};
 const content={generation:randomUUID(),since:Date.now(),mode:'live' as const,connected:true,gaps:0,evicted:0,rows:[{at:Date.now(),row:{id:randomUUID(),kind:'message' as const,role:'assistant' as const,text:Array.from({length:5},(_,i)=>`[Photo ${i}](${i}.jpg)`).join(' '),state:'complete' as const,truncated:false}}]};
 const observer=new dom.window.MutationObserver(()=>{document.querySelectorAll<HTMLImageElement>('.message-row img[src]').forEach(img=>{const i=Number(img.alt.split('.')[0]);paint[i]??=elapsed();});});observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['src']});
 const ui=render(React.createElement(FileContext.Provider,{value:{session,available:true,largeFileReads:true}},React.createElement(Conversation,{content,confirmed:true,sessionId:session})));
 const results=[];await until(()=>paint[0]!==undefined,30000);const gridAtClick=paint.filter(v=>v!==undefined).length;
 for(let i=0;i<2;i++){const click=elapsed();fireEvent.click(i?ui.getByLabelText('Next file'):document.querySelector('.message-row .file-link')!);let visible:number|undefined;
 await until(()=>{if(document.querySelector('.image-zoom-placeholder[src]'))visible??=elapsed()-click;return !!document.querySelector(`.image-zoom img[alt="${i}.jpg"][src]`);},30000);
 const src=document.querySelector(`.image-zoom img[alt="${i}.jpg"]`)!.getAttribute('src')!;
 if(src.startsWith('/')){const response=await fetch(src);assert.equal(response.status,200);assert.equal((await response.arrayBuffer()).byteLength,readFileSync(join(cwd,`${i}.jpg`)).length);}
 const full=elapsed()-click;results.push({visible:visible??full,full});}
 await until(()=>paint.filter(v=>v!==undefined).length===5,30000);await sleep(100);observer.disconnect();assert.ok(!document.querySelector('.folder-grid'));cleanup();
 const remount=performance.now(),before=starts.flat().length;render(React.createElement(FileContext.Provider,{value:{session,available:true,largeFileReads:true}},React.createElement(Conversation,{content,confirmed:true,sessionId:session})));
 await until(()=>document.querySelectorAll('.message-row img[src^="blob:"]').length===5,30000);const remountTiles=Math.round(performance.now()-remount),remountRequests=starts.flat().length-before;
 // Returning to the tab rechecks the mounted tiles.
 const posts=()=>readPosts+versionPosts,beforeFocus=[starts.flat().length,posts()];window.dispatchEvent(new dom.window.Event('focus'));await sleep(400);const focusRequests=starts.flat().length-beforeFocus[0]+posts()-beforeFocus[1];cleanup();
 // Then remount 61 s later (shifted clock; one heartbeat refreshes the session first).
 const clock=Date.now;Date.now=()=>clock()+61_000;await sleep(1700);
 const later=performance.now(),beforeLater=[starts.flat().length,posts()];render(React.createElement(FileContext.Provider,{value:{session,available:true,largeFileReads:true}},React.createElement(Conversation,{content,confirmed:true,sessionId:session})));
 await until(()=>document.querySelectorAll('.message-row img[src^="blob:"]').length===5,30000);const laterTiles=Math.round(performance.now()-later);await sleep(200);const laterRequests=starts.flat().length-beforeLater[0]+posts()-beforeLater[1];Date.now=clock;
 console.log(JSON.stringify({local,warm,thumbRequestStarts:starts,thumbDOM:paint,gridAtClick,previews:results,remountTiles,remountRequests,focusRequests,laterTiles,laterRequests,readPosts,versionPosts,fullGets,cacheHits,httpBytes,hostReads,hostBytes}));cleanup();await sleep(100);
 }
 }finally{cleanup();globalThis.fetch=native;client.stop();await h.close();files.dispose();rmSync(dir,{recursive:true,force:true});}
}
dom.window.close();
