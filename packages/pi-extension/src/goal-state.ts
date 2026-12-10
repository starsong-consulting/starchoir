import { z } from 'zod';

export const goalValue = z.object({ objective: z.string().min(1).max(2000), status: z.enum(['active', 'paused', 'complete', 'blocked']), source: z.enum(['user', 'agent']).default('user'), note: z.string().max(800), remaining: z.number().int().min(0).max(5) });
export type Goal = z.infer<typeof goalValue>;

export const GOAL_COMMAND_DESCRIPTION = 'Conversation goal: set <objective>, status, pause, or resume';
export const SET_GOAL_DESCRIPTION = 'Set a bounded goal for this conversation within the current user request. Include verifiable acceptance criteria. Cannot replace an unfinished goal or resume a paused goal. Use goal_checkpoint to report progress, completion or a blocker.';
export const GOAL_CHECKPOINT_DESCRIPTION = 'Report progress, a blocker, or verified completion for the current conversation goal. Does not create or resume goals.';

/**
 * Conversation goal rules shared by Pi and native harness hosts. A goal continues the
 * run at most five times, and only after a checkpoint reports new progress. The host
 * persists every saved state and restores it paused.
 */
export function goalMachine(save: (goal: Goal) => void) {
  let goal: Goal | undefined, armed = false, progress = false, assignedThisRequest = false;
  function put(next: Goal) { goal = next; save(next); }
  function pause(note: string) { armed = false; progress = false; if (goal?.status === 'active') put({ ...goal, status: 'paused', note }); }
  function describe() { return goal ? `${goal.status}: ${goal.objective}\n${goal.note}` : 'No conversation goal. Use /goal set <objective and acceptance criteria>.'; }
  return {
    get goal() { return goal; },
    describe,
    restore(value: Goal | undefined) { armed = false; progress = false; goal = value; pause('Session restored; use /goal resume to continue.'); },
    userMessage() { assignedThisRequest = false; },
    stop() { armed = false; progress = false; },
    /** The /goal command. A started goal returns the message that begins the run. */
    command(args: string): { warning: string } | { message: string; start: boolean } {
      const input = args.trim(); let start = false;
      if (input.startsWith('set ')) {
        const objective = input.slice(4).trim();
        if (!objective || objective.length > 2000) return { warning: 'Use 1 to 2000 characters.' };
        put({ objective, source: 'user', status: 'active', remaining: 5, note: '' }); start = true;
      } else if (input === 'resume' && goal && ['paused', 'blocked'].includes(goal.status)) { put({ ...goal, status: 'active', remaining: 5 }); start = true; }
      else if (input === 'pause') pause('Paused by user.');
      else if (input && input !== 'status') return { warning: 'Use /goal set <objective>, /goal status, /goal pause, or /goal resume.' };
      armed = start || armed; if (start) progress = false;
      return { start, message: start ? `Conversation goal set by the user: ${goal!.objective}\nPrevious checkpoint: ${goal!.note || 'none'}. Work toward the objective within existing permissions. Verify acceptance criteria. Use goal_checkpoint before finishing: complete with evidence, blocked when input or permission is needed, or progress with a concrete advance and next step. Do not repeat failed actions.` : describe() };
    },
    set(rawObjective: string) {
      if (assignedThisRequest || (goal && goal.status !== 'complete')) throw new Error('An unfinished goal cannot be replaced by the agent.');
      const objective = rawObjective.trim(); if (!objective || objective.length > 2000) throw new Error('Provide an objective and acceptance criteria.');
      put({ source: 'agent', objective, status: 'active', remaining: 5, note: '' }); assignedThisRequest = true; armed = true; progress = false;
      return describe();
    },
    checkpoint(status: 'progress' | 'blocked' | 'complete', rawNote: string) {
      if (!armed || !goal || goal.status !== 'active') throw new Error('No active goal in this conversation.');
      const note = rawNote.trim(); if (!note || note.length > 800) throw new Error('Provide a concrete checkpoint.');
      if (status === 'complete') assignedThisRequest = true;
      progress = status === 'progress' && note !== goal.note; put({ ...goal, status: status === 'progress' ? 'active' : status, note }); if (status !== 'progress') armed = false;
      return describe();
    },
    /** At a run boundary: the continuation message, or undefined after pausing. */
    boundary(canContinue: boolean): string | undefined {
      if (!armed || !goal || goal.status !== 'active') return;
      if (!canContinue || !progress || !goal.remaining) { pause('Paused at the run boundary. ' + goal.note.slice(0, 740)); return; }
      progress = false; put({ ...goal, remaining: goal.remaining - 1 });
      return `Continue the conversation goal within the user's request: ${goal.objective}\nCheckpoint: ${goal.note}. Verify the result and report the next goal_checkpoint.`;
    },
    settled() { pause('Run ended. ' + (goal?.note ?? '').slice(0, 760)); },
    snapshot() { return goal ? { objective: goal.objective, status: goal.status, source: goal.source, note: goal.note, remaining: goal.remaining } : undefined; },
  };
}
export type GoalMachine = ReturnType<typeof goalMachine>;
