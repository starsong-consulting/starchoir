import { toolName, type QuestionResponse } from '../protocol/src/index.ts';
import { approvalText, displayJson } from './approval-text.ts';
import { claudeQuestion } from './question-form.ts';
import type { Events } from './codex.ts';

type Frame = Record<string, any>;
type Pending = { id: string; turn: string; tool: string; use: string; input: Frame; description: string; full?: string; question?: NonNullable<ReturnType<typeof claudeQuestion>> };
function description(tool: string, cwd: string, input: Frame) {
  return approvalText(`Allow ${tool} once in ${displayJson(cwd)}?`, displayJson(input), displayJson({ tool, cwd, input }));
}

// can_use_tool carries the authoritative input; stdout tool snapshots may arrive later.
// Keep the original request object private and bind every answer to its request and turn.
export function claudePermissions(cwd: string, events: Events, write: (f: Frame) => void, turn: () => string, observed: (use: string) => string | undefined, close: () => void, yolo: () => boolean = () => false) {
  const pending = new Map<string, Pending>(), seen = new Set<string>();
  let active: Pending | undefined;
  function respond(id: string, tool: string, use: string, reason: string, input?: Frame, linked = true) {
    const response = input ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: `Starchoir denied: ${reason}` };
    write({ type: 'control_response', response: { request_id: id, subtype: 'success', response } });
    events.permissionReceipt?.({ tool, use, request: id, outcome: input ? 'allow' : 'deny', reason }, linked);
  }
  function next() {
    if (active) return;
    const p: Pending | undefined = pending.values().next().value;
    if (!p) return;
    active = p;
    if (p.question) {
      // AskUserQuestion is answered through the dashboard question form, not an approval.
      if (events.question) { events.question(p.question.request, p.question.full); return; }
      active = undefined; pending.delete(p.id); respond(p.id, p.tool, p.use, 'question forms unavailable'); next(); return;
    }
    let reason = 'approval unavailable';
    void events.approve(p.description, undefined, value => { reason = value; }, p.full).then(yes => {
      if (active !== p) return;
      active = undefined; pending.delete(p.id);
      const name = observed(p.use);
      const valid = turn() === p.turn && (!name || name === p.tool);
      respond(p.id, p.tool, p.use, !valid ? 'request no longer matches this turn' : yes === true ? 'operator confirmed this request' : reason, valid && yes === true ? p.input : undefined, valid);
      next();
    }).catch(close);
  }
  function cancel(id: string, reason: string, deny: boolean) {
    const p = pending.get(id); if (!p) return;
    pending.delete(id);
    if (active === p) { active = undefined; if (p.question) events.question?.(null); else events.cancelApproval?.(); }
    if (deny) respond(id, p.tool, p.use, reason);
    else events.permissionReceipt?.({ tool: p.tool, use: p.use, request: id, outcome: 'unsent', reason }, true);
  }
  return {
    request(id: string, r: Frame) {
      if (pending.has(id)) throw Error('Duplicate Claude permission request ID');
      const tool = toolName.safeParse(r.tool_name).data, use = typeof r.tool_use_id === 'string' && /^[\w.:-]{1,200}$/.test(r.tool_use_id) ? r.tool_use_id : '';
      const current = turn(), name = observed(use);
      const desc = tool && r.input && typeof r.input === 'object' && !Array.isArray(r.input) ? description(tool, cwd, r.input) : undefined;
      const question = tool === 'AskUserQuestion' && desc ? claudeQuestion(r.input) : undefined;
      const reason = !current ? 'no acknowledged active turn' : !tool || !use || name && name !== tool || !desc ? 'invalid or unsafe permission request' : tool === 'AskUserQuestion' && !question ? 'question format not supported by the dashboard form' : seen.has(use) ? 'duplicate tool request' : '';
      if (reason || !tool || !desc) { respond(id, tool ?? 'unknown tool', use || 'unknown ID', reason, undefined, false); return; }
      // Claude Code keeps some safety prompts even in bypass mode. In Starchoir's YOLO nothing waits on the operator:
      // allow them, and record Claude's stated reason. Questions and plan approval are real questions and still come through.
      if (yolo() && !question && tool !== 'ExitPlanMode') {
        const why = [typeof r.blocked_path === 'string' ? `path ${r.blocked_path}` : '', typeof r.decision_reason === 'string' ? r.decision_reason : r.decision_reason ? JSON.stringify(r.decision_reason).slice(0, 200) : '', r.requires_user_interaction ? 'Claude wanted user interaction' : ''].filter(Boolean).join('; ');
        seen.add(use); respond(id, tool, use, `allowed automatically in YOLO${why ? ` (Claude asked because: ${why})` : ''}`, r.input); return;
      }
      seen.add(use); pending.set(id, { id, turn: current, tool, use, input: r.input, ...desc, question }); next();
    },
    answer(response: QuestionResponse) {
      const p = active, result = p?.question?.encode(response);
      if (!p || !result) return;
      active = undefined; pending.delete(p.id); events.question?.(null);
      const valid = turn() === p.turn;
      respond(p.id, p.tool, p.use, !valid ? 'request no longer matches this turn' : result === 'declined' ? 'operator declined to answer' : 'operator answered the question', valid && result !== 'declined' ? result : undefined, valid);
      next();
    },
    cancelled(id: string) { cancel(id, 'cancelled by Claude', false); next(); },
    completed(use: string) { for (const p of pending.values()) if (p.use === use) cancel(p.id, 'tool already completed', true); next(); },
    clear(reason: string, deny = true) { for (const id of pending.keys()) cancel(id, reason, deny); },
    end() { seen.clear(); },
  };
}
