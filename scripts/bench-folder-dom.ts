// JSDOM mount/interaction benchmark; fetch stubs have no image decode or layout cost.
import { JSDOM } from 'jsdom';
import React from 'react';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionFiles } from '../packages/pi-extension/src/files.ts';
const dir=mkdtempSync(join(tmpdir(),'folder-dom-')), cwd=join(dir,'work'), folder=join(dir,'photos'); mkdirSync(cwd); mkdirSync(folder);
for(let n=0;n<608;n++)writeFileSync(join(folder,`${n}.jpg`),'');
const files=new SessionFiles(join(dir,'state'),cwd,'s');files.exportFolder(folder);
const dom=new JSDOM('<body/>',{url:'https://example.test'});Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement});
const sleep=(n:number)=>new Promise(r=>setTimeout(r,n));
const until=async(f:()=>unknown)=>{const t=Date.now();while(!f()){if(Date.now()-t>30000)throw Error('Timed out');await sleep(1);}};
let thumbs=0;
Object.assign(globalThis,{IntersectionObserver:class {constructor(private cb:(r:unknown[])=>void){} observe(node:Element){const index=Number(node.closest('button')?.textContent?.replace('.jpg','')); if(index>=0&&index<12)this.cb([{isIntersecting:true,target:node}]);} unobserve(){} disconnect(){} }});
globalThis.fetch=async(url,init)=>{if(url==='/api/files'){await sleep(5);return Response.json(files.execute(JSON.parse(String(init?.body)).operation));}thumbs++;await sleep(10);return new Response('thumb',{headers:{ETag:String(url)}});};
const {FolderLink}=await import('../apps/web/src/FolderBrowser.tsx');const {FileContext}=await import('../apps/web/src/FileAttachment.tsx');const {render,fireEvent,cleanup}=await import('@testing-library/react');
try {for(const warm of [false,true]){thumbs=0; const ui=render(React.createElement(FileContext.Provider,{value:{session:'s',available:true}},React.createElement(FolderLink,{path:folder,children:'Photos'})));
 const now=()=>performance.now(), elapsed=(t:number)=>Math.round(now()-t);const t=now();fireEvent.click(ui.getByText('Photos'));await until(()=>document.querySelector('.folder-item'));const first=elapsed(t);await until(()=>document.querySelectorAll('.folder-item').length===608);const complete=elapsed(t);
 await until(()=>document.querySelectorAll('.folder-item img[src]').length===12);const before=thumbs;const click=now();fireEvent.click(document.querySelector('.folder-item button')!);await until(()=>document.querySelector('.image-zoom img[src]'));const dialog=elapsed(click);await sleep(150);console.log(JSON.stringify({warm,first,complete,clickToImg:dialog,gridThumbs:before,extraThumbs:thumbs-before,stripButtons:document.querySelectorAll('.file-filmstrip button').length}));cleanup();await sleep(50);
}}finally{cleanup();dom.window.close();files.dispose();rmSync(dir,{recursive:true,force:true});}
