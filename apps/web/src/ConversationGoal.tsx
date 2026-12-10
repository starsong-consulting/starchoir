import { CommandButton, CommandTextarea, DialogActions } from './CommandControls.tsx';
import React from 'react';
import type { Summary } from '../../../packages/protocol/src/index.ts';
export function ConversationGoal({goal,ready,run,objective,setObjective}: {objective:string;setObjective:(value:string)=>void;goal:Summary['goal'];ready:boolean;run:(command:string)=>Promise<boolean>}) {
  return <div className="dialog-stack">
    {goal && <><strong>{goal.objective}</strong><p>Set by {goal.source === 'agent' ? 'the agent' : 'you'} · {goal.status}</p>{goal.note && <p>{goal.note}</p>}</>}
    <label>Objective and acceptance criteria <CommandTextarea rows={4} placeholder="What should the session achieve?" value={objective} maxLength={1990} onChange={e=>setObjective(e.target.value)} /></label>
    <DialogActions>
      {goal?.status==='active' && <CommandButton disabled={!ready} onClick={()=>void run('/goal pause')}>Pause goal</CommandButton>}
      {(goal?.status==='paused'||goal?.status==='blocked') && <CommandButton disabled={!ready} onClick={()=>void run('/goal resume')}>Resume goal</CommandButton>}
      <CommandButton variant="primary" disabled={!ready || !objective.trim()} onClick={()=>void run('/goal set '+objective.trim())}>{goal ? 'Replace goal' : 'Set goal'}</CommandButton>
    </DialogActions>
    {!ready && <small>Goal commands are available when the conversation is idle.</small>}
  </div>;
}
