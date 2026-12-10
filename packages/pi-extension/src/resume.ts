import { join } from 'node:path';
import { launchPi, LaunchDirectoryError, LaunchExecutableError, LaunchSessionExistsError, resumeTmuxSession } from '../../protocol/src/launch.ts';
import type { Command, Outcome } from '../../protocol/src/index.ts';
import { Ledger } from './ledger.ts';

export function canResumeSessions(env = process.env) { return process.platform !== 'win32' && env.STARCHOIR_LAUNCH_SESSIONS !== 'off'; }

export async function resumeSession(frame: Command, scope: { runtime: string; localId: string; machine: string; stateDir: string }, options: { tmuxExecutable?: string; piExecutable?: string; enabled?: boolean } = {}): Promise<Outcome> {
  if (!(options.enabled ?? canResumeSessions()) || !['resume_session', 'launch_session'].includes(frame.control.kind) || frame.control.kind === 'resume_session' && frame.control.targetId === scope.localId) return 'rejected_scope';
  const control = frame.control;
  if (control.kind !== 'resume_session' && control.kind !== 'launch_session') return 'rejected_scope';
  if (control.tmuxName && (control.kind === 'resume_session' ? !control.tmuxName.endsWith(resumeTmuxSession(scope.machine, control.targetId).slice(-32)) : !control.tmuxName.endsWith(frame.id))) return 'rejected_scope';
  const ledger = new Ledger(join(scope.stateDir, 'launches'));
  try {
    return await ledger.executeAsync(frame, scope.runtime, scope.localId, async () => {
      try { await launchPi(control.cwd, control.tmuxName ?? (control.kind === 'resume_session' ? resumeTmuxSession(scope.machine, control.targetId) : `starchoir-${frame.id}`), {
        tmuxExecutable: options.tmuxExecutable ?? process.env.STARCHOIR_TMUX_EXECUTABLE,
        piExecutable: options.piExecutable ?? process.env.STARCHOIR_PI_EXECUTABLE,
        launchId: frame.id, lockStateDir: scope.stateDir, ...(control.kind === 'resume_session' ? { localId: control.targetId, ...(control.sessionFile ? { sessionFile: control.sessionFile } : {}), ...(control.tmuxName ? { legacyResumeName: resumeTmuxSession(scope.machine, control.targetId) } : {}) } : { sessionName: control.name, harness: control.harness }),
      }); } catch (error) { if (error instanceof LaunchDirectoryError || error instanceof LaunchExecutableError || error instanceof LaunchSessionExistsError) return 'failed'; throw error; }
      return 'invoked';
    });
  } finally { ledger.close(); }
}
