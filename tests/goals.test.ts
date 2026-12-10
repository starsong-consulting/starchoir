import test from 'node:test';
import assert from 'node:assert/strict';
import {conversationGoals} from '../packages/pi-extension/src/goals.ts';

test('goals continue only on new progress, pause at budget, and never replay across restore or fork',async()=>{
  let command:any,tool:any,id='first';const events=new Map<string,Function>();const branch:any[]=[];const messages:any[]=[];
  conversationGoals({on:(k:string,f:Function)=>events.set(k,f),registerCommand:(_k:string,c:any)=>command=c,registerTool:(t:any)=>tool=t,sendMessage:(...m:any[])=>messages.push(m),appendEntry:(customType:string,data:any)=>branch.push({type:'custom',customType,data})} as any);
  const ctx={sessionManager:{getBranch:()=>branch,getSessionId:()=>id},hasPendingMessages:()=>false,ui:{notify(){}}};const report=(status:string,note:string)=>tool.execute('id',{status,note},undefined,undefined,ctx);const boundary=()=>events.get('agent_before_settle')!({outcome:'completed',entries:[],context:{canContinue:true}},ctx);
  events.get('session_start')!({},ctx);await command.handler('set Verify a fixture',ctx);for(let n=0;n<5;n++){await report('progress',`checked ${n}`);assert.equal(boundary().continue,true);}await report('progress','one more');assert.equal(boundary(),undefined);assert.equal(branch.at(-1).data.status,'paused');
  await command.handler('resume',ctx);events.get('session_start')!({},ctx);assert.equal(messages.length,2);assert.equal(branch.at(-1).data.status,'paused');await command.handler('resume',ctx);await report('complete','all checks pass');assert.equal(boundary(),undefined);id='fork';events.get('session_start')!({},ctx);await assert.rejects(report('progress','new'));
});
