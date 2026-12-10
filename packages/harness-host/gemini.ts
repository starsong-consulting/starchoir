import { randomUUID } from 'node:crypto';
import { geminiAuth, readGeminiCredential } from '../protocol/src/gemini-credentials.ts';
import type { ProviderFailure } from '../protocol/src/usage.ts';
import { AcpAuthError, agy, type AcpFlavor } from './agy.ts';
import type { Events } from './codex.ts';

export function geminiIssue(detail: string): ProviderFailure['kind'] | undefined {
  if (/no longer supported for Gemini Code Assist|API key (?:is )?(?:not valid|missing|not configured)|API_KEY_INVALID|Authentication required|PERMISSION_DENIED|UNAUTHENTICATED|invalid_grant/i.test(detail)) return 'authentication';
  if (/Rate limit exceeded|RESOURCE_EXHAUSTED|\b429\b/i.test(detail)) return 'rate_limit';
  if (/quota/i.test(detail)) return 'usage_limit';
}

// Google API errors arrive as JSON nested inside escaped JSON strings; the innermost message is the readable one.
export function geminiMessage(detail: string) {
  const messages = [...detail.matchAll(/message\\*"\s*:\s*\\*"([^"\\]{2,})/g)];
  return messages.at(-1)?.[1].trim() || detail;
}

export const geminiFlavor = (dir?: string): AcpFlavor => ({
  provider: 'gemini', label: 'Gemini CLI', quota: false, issue: geminiIssue, summarize: geminiMessage,
  // A Starchoir launch is the operator's choice of workspace. Without trust Gemini refuses
  // every mode except Default and Plan.
  args: () => ['--acp', '--skip-trust'],
  auth: () => geminiAuth(readGeminiCredential(dir)),
  defaultMode: modes => modes.includes('yolo') ? 'yolo' : undefined,
  modeMarker: /^\[MODE_UPDATE\] ([A-Za-z0-9_-]{1,40})$/,
  syntheticHistory: /^<session_context>/,
});

export async function gemini(executable: string, cwd: string, events: Events, resume?: string) {
  try { return await agy(executable, cwd, events, resume, false, geminiFlavor()); }
  catch (error) {
    if (!(error instanceof AcpAuthError)) throw error;
    // Keep the conversation visible with Google's reason instead of a launch that never connects.
    events.telemetry({ providerIssue: { provider: 'gemini', model: 'unknown', kind: 'authentication', at: Date.now() } });
    events.notice?.(`Gemini CLI could not authenticate on this host: ${error.detail || 'no details'} Store a Gemini API key or Vertex AI credentials with Provider login for Gemini CLI, then ${resume ? 'resume this conversation' : 'start a new session'}.`);
    let closed = false;
    return { id: resume ?? randomUUID(), resumable: !!resume, exited: Promise.resolve(), activeTurnId: undefined as string | undefined,
      close() { if (!closed) { closed = true; events.lost(); } },
      async prompt() { events.notice?.('Not sent: Gemini CLI has no usable credentials in this process.'); events.settled(true); },
      abort: async () => false,
    };
  }
}
