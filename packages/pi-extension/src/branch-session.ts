import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { SessionManager, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { launchPi } from '../../protocol/src/launch.ts';
import { sessionName, type Command, type Outcome } from '../../protocol/src/index.ts';
import { Ledger } from './ledger.ts';
import { canResumeSessions } from './resume.ts';
export async function branchSession(frame: Command, context: ExtensionContext, scope: { runtime: string; localId: string; stateDir: string }, options: { tmuxExecutable?: string; piExecutable?: string; enabled?: boolean } = {}): Promise<Outcome> {
  const control = frame.control;
  if (!(options.enabled ?? canResumeSessions()) || control.kind !== 'branch_session' || !control.tmuxName.endsWith(frame.id)) return 'rejected_scope';
  const source = context.sessionManager.getSessionFile(); const target = control.target ?? context.sessionManager.getLeafId();
  if (!source || !target || !context.sessionManager.getEntry(target)) return 'rejected_scope';
  const ledger = new Ledger(join(scope.stateDir, 'launches'));
  try {
    return await ledger.executeAsync(frame, scope.runtime, scope.localId, async () => {
      // An independent reader forks the persisted branch; the running manager is never switched.
      const reader = SessionManager.open(source, context.sessionManager.getSessionDir());
      if (!reader.getEntry(target)) return 'rejected_scope';
      const file = reader.createBranchedSession(target);
      if (!file || !existsSync(file)) return 'failed';
      const name = sessionName.parse(`${context.sessionManager.getSessionName() || 'Session'} (branch)`.slice(0, 120));
      reader.appendSessionInfo(name); chmodSync(file, 0o600);
      await launchPi(context.cwd, control.tmuxName, { tmuxExecutable: options.tmuxExecutable ?? process.env.STARCHOIR_TMUX_EXECUTABLE, piExecutable: options.piExecutable ?? process.env.STARCHOIR_PI_EXECUTABLE, launchId: frame.id, sessionFile: file });
      return 'invoked';
    });
  } finally { ledger.close(); }
}
