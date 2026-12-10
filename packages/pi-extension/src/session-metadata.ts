import { execFile } from 'node:child_process';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { uuid, type Summary } from '../../protocol/src/index.ts';

export function bindLaunch(localId: string, env = process.env) {
  // Process-scoped identity survives factory reloads without following forks or /new.
  if (uuid.safeParse(env.STARCHOIR_LAUNCH_ID).success && !env.STARCHOIR_LAUNCH_SESSION) env.STARCHOIR_LAUNCH_SESSION = localId;
}
let tmuxName: string | undefined;
let tmuxChecked = 0;
let tmuxChecking = false;
export function tmuxSessionName(env = process.env): string | undefined {
  if (!env.TMUX || !env.TMUX_PANE || !/^%\d+$/.test(env.TMUX_PANE)) return undefined;
  if (!tmuxChecking && Date.now() - tmuxChecked > 30_000) {
    tmuxChecking = true;
    execFile(env.STARCHOIR_TMUX_EXECUTABLE ?? 'tmux', ['display-message', '-p', '-t', env.TMUX_PANE, '#{session_name}'], { timeout: 2000, maxBuffer: 4096 }, (error, stdout) => {
      const name = stdout.trim();
      tmuxName = !error && name.length > 0 && name.length <= 256 && !/[\x00-\x1f\x7f]/.test(name) ? name : undefined;
      tmuxChecked = Date.now(); tmuxChecking = false;
    });
  }
  return tmuxName;
}
export function sessionMetadata(ctx: ExtensionContext, env = process.env): Pick<Summary, 'createdAt' | 'launchId' | 'tmuxSession'> {
  const metadata: Pick<Summary, 'createdAt' | 'launchId' | 'tmuxSession'> = {};
  const tmuxSession = tmuxSessionName(env);
  if (tmuxSession) metadata.tmuxSession = tmuxSession;
  try {
    const timestamp = ctx.sessionManager.getHeader?.()?.timestamp;
    const createdAt = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
    if (Number.isSafeInteger(createdAt) && createdAt >= 0) metadata.createdAt = createdAt;
  } catch { /* Some session adapters do not expose a header. */ }
  const launch = uuid.safeParse(env.STARCHOIR_LAUNCH_ID);
  if (launch.success && env.STARCHOIR_LAUNCH_SESSION === ctx.sessionManager.getSessionId()) metadata.launchId = launch.data;
  return metadata;
}
