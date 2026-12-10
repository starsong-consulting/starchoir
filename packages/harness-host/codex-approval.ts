import type { ApprovalMode } from '../protocol/src/approval-mode.ts';
import type { rpc } from './rpc.ts';

type CodexMode = keyof typeof policies;
const policies = {
  'on-request': { approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  untrusted: { approvalPolicy: 'untrusted', approvalsReviewer: 'user' },
  'auto-review': { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' },
  never: { approvalPolicy: 'never', approvalsReviewer: 'user' },
};
export function codexPolicy(mode: ApprovalMode = 'on-request') {
  if (!Object.hasOwn(policies, mode)) throw Error('Unsupported saved Codex approval mode');
  return policies[mode as CodexMode];
}
// Asking modes write inside the workspace and escalate the rest; never has no one to ask.
export function codexSandbox(mode: ApprovalMode = 'on-request') {
  return mode === 'never'
    ? { mode: 'danger-full-access', policy: { type: 'dangerFullAccess' } }
    : { mode: 'workspace-write', policy: { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false } };
}

export function codexApproval(pipe: ReturnType<typeof rpc>, thread: string, cwd: string, initial: ApprovalMode, changed: () => void) {
  let current = initial, choices: ApprovalMode[] = [];
  let observe: ((mode: ApprovalMode) => void) | undefined;
  return {
    async discover() {
      try {
        const { requirements } = await pipe.call('configRequirements/read', {}, AbortSignal.timeout(3000));
        if (requirements === undefined) return;
        await pipe.call('thread/settings/update', { threadId: thread }, AbortSignal.timeout(3000));
        choices = (Object.keys(policies) as CodexMode[]).filter(key => requirements?.allowedApprovalPolicies == null || requirements.allowedApprovalPolicies.includes(policies[key].approvalPolicy));
      } catch { /* Older app-server: keep its verified policy without a live control. */ }
    },
    get current() { return current; },
    get modes() { return choices.includes(current) ? { current, choices } : undefined; },
    updated(value: Record<string, any>) {
      const key = (Object.keys(policies) as CodexMode[]).find(k => value?.approvalPolicy === policies[k].approvalPolicy && value.approvalsReviewer === policies[k].approvalsReviewer);
      if (!key || value.cwd !== cwd || value.sandboxPolicy?.type !== codexSandbox(key).policy.type) { pipe.close(); return; }
      current = key; observe?.(key); changed();
    },
    async select(mode: ApprovalMode) {
      if (!choices.includes(mode) || observe) return false;
      if (mode === current) return true;
      const observed = new Promise<void>(resolve => { observe = key => { if (key === mode) resolve(); }; });
      const timer = setTimeout(pipe.close, 5000);
      try {
        await pipe.call('thread/settings/update', { threadId: thread, ...codexPolicy(mode), sandboxPolicy: codexSandbox(mode).policy });
        // An empty ACK alone is not effective-policy readback. A settings
        // notification can arrive on either side of the RPC response.
        await Promise.race([observed, pipe.exited]);
        if (current !== mode) throw Error('Codex policy not confirmed');
        return true;
      } catch (error) { pipe.close(); throw error; }
      finally { clearTimeout(timer); observe = undefined; }
    },
  };
}
