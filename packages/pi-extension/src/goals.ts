import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { z } from 'zod';
import { isCustomType } from '../../protocol/src/messages.ts';
import { GOAL_CHECKPOINT_DESCRIPTION, GOAL_COMMAND_DESCRIPTION, SET_GOAL_DESCRIPTION, goalMachine, goalValue } from './goal-state.ts';
const kind = 'starchoir-conversation-goal';
const state = goalValue.extend({ session: z.string() });
export function conversationGoals(pi: ExtensionAPI, changed:()=>void = ()=>{}) {
  let session = '';
  const goals = goalMachine(goal => { pi.appendEntry(kind, { session, ...goal }); changed(); });
  function restore(ctx:ExtensionContext) {
    session = ctx.sessionManager.getSessionId(); let found;
    for(const row of [...ctx.sessionManager.getBranch()].reverse()) {
      if(row.type!=='custom'||!isCustomType(row.customType, kind)) continue; const parsed=state.safeParse(row.data);
      if(parsed.success && parsed.data.session===session) { const { session: _, ...goal } = parsed.data; found = goal; break; }
    }
    goals.restore(found);
  }
  pi.on('message_start', e => { if(e.message.role==='user') goals.userMessage(); });
  pi.on('session_start',(_,ctx)=>restore(ctx)); pi.on('session_tree',(_,ctx)=>restore(ctx));
  pi.on('session_shutdown',()=>goals.stop());
  pi.registerCommand('goal',{description:GOAL_COMMAND_DESCRIPTION,handler:async(args,ctx)=>{
    session = ctx.sessionManager.getSessionId();
    const result = goals.command(args);
    if ('warning' in result) { ctx.ui.notify(result.warning,'warning'); return; }
    pi.sendMessage({customType:kind,display:true,content:result.message}, {triggerTurn:result.start});
  }});
  pi.registerTool?.({name:'set_goal',label:'Set conversation goal',description:SET_GOAL_DESCRIPTION,parameters:Type.Object({objective:Type.String({minLength:1,maxLength:2000})}),async execute(_id,p,signal,_update,ctx){
    if(signal?.aborted) throw new Error('An unfinished goal cannot be replaced by the agent.');
    session = ctx.sessionManager.getSessionId();
    return {content:[{type:'text',text:goals.set(p.objective)}],details:{status:'active'}};
  }});
  pi.registerTool?.({name:'goal_checkpoint',label:'Goal checkpoint',description:GOAL_CHECKPOINT_DESCRIPTION,parameters:Type.Object({status:Type.Union([Type.Literal('progress'),Type.Literal('blocked'),Type.Literal('complete')]),note:Type.String({minLength:1,maxLength:800})}),async execute(_id,p,_signal,_update,ctx){
    if(session!==ctx.sessionManager.getSessionId()) throw new Error('No active goal in this conversation.');
    const text = goals.checkpoint(p.status, p.note);
    return {content:[{type:'text',text}],details:{status:goals.goal!.status}};
  }});
  pi.on('agent_before_settle',(event,ctx)=>{
    const next = goals.boundary(event.outcome==='completed' && !!event.context.canContinue && !ctx.hasPendingMessages() && !event.continue);
    if (next === undefined) return;
    return {entries:[...event.entries,{type:'custom_message',customType:kind,display:true,content:next}],continue:true};
  });
  pi.on('agent_settled',()=>goals.settled());
  return () => goals.snapshot();
}
