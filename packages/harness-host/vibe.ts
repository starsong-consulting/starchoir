import { AcpAuthError, agy, unauthenticatedAcp, type AcpFlavor } from './agy.ts';
import type { Events } from './codex.ts';

const vibeFlavor: AcpFlavor = {
  provider: 'vibe', label: 'Mistral Vibe', quota: false, saveOnFirstTurn: true,
  args: () => [],
  defaultMode: () => undefined,
  issue(detail) {
    if (/Sign in to Mistral|Missing API key|Authentication required/i.test(detail)) return 'authentication';
    if (/out of Vibe allowance/i.test(detail)) return 'usage_limit';
    if (/Rate limit exceeded/i.test(detail)) return 'rate_limit';
    if (/Context too long/i.test(detail)) return 'context_limit';
  },
};

export async function vibe(executable: string, cwd: string, events: Events, resume?: string) {
  try { return await agy(executable, cwd, events, resume, false, vibeFlavor); }
  catch (error) {
    if (!(error instanceof AcpAuthError)) throw error;
    return unauthenticatedAcp(events, 'vibe', 'Mistral Vibe', `Sign in to Mistral Vibe through Settings > Providers > Provider login for the launch machine, or run vibe --setup there, then ${resume ? 'resume this conversation' : 'start a new session'}.`, resume);
  }
}
