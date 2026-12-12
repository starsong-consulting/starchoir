import '../protocol/src/legacy-env.ts';
import { host } from './host.ts';
import { recordExit } from './exit-log.ts';
import { agy } from './agy.ts';
import { claude } from './claude.ts';
import { codex } from './codex.ts';
import { gemini } from './gemini.ts';
import { vibe } from './vibe.ts';
import { nativeHarness, nativeSessionId } from '../protocol/src/native-harness.ts';
import { resolveHostEnvironment } from '@starsong/agentic-toolkit/host-env';
// Launched from a service with a minimal PATH. The harness CLIs and the commands they run
// inherit the owner's login shell environment (version-manager shims, toolchain variables).
Object.assign(process.env, resolveHostEnvironment());
const [choice, executable, name, resume, expectedMachine] = process.argv.slice(2);
// A closed tmux pane (SIGHUP) or an outside kill leaves no other trace once the pane is gone.
// SIGTERM and SIGINT keep the host's graceful close; SIGHUP has no handler, so it is re-raised after logging.
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => recordExit({ harness: choice, session: resume, bridgeSignal: signal }));
process.once('SIGHUP', () => { recordExit({ harness: choice, session: resume, bridgeSignal: 'SIGHUP' }); process.kill(process.pid, 'SIGHUP'); });
// A crash inside the bridge closes the pane before anyone can read it; keep the reason.
process.on('uncaughtException', error => { recordExit({ harness: choice, session: resume, uncaught: String(error?.stack ?? error).slice(0, 4000) }); process.exit(1); });
process.on('unhandledRejection', reason => { recordExit({ harness: choice, session: resume, unhandledRejection: String((reason as Error)?.stack ?? reason).slice(0, 4000) }); process.exit(1); });
process.on('exit', code => { if (code) recordExit({ harness: choice, session: resume, exitCode: code }); });
const kind = nativeHarness.parse(choice);
const execve = process.execve;
// A fresh replacement carries its navigation receipt; the original launch ID stays with the source.
const replace = execve && ((machine: string, id: string, title?: string, navigation?: { command: string; source: string }) => {
  const env = { ...process.env };
  if (navigation) { env.STARCHOIR_NATIVE_NAVIGATION = JSON.stringify(navigation); delete env.STARCHOIR_LAUNCH_ID; } else delete env.STARCHOIR_NATIVE_NAVIGATION;
  return execve(process.execPath, [process.execPath, process.argv[1], kind, executable, title ?? '', id, machine], env);
});
await host(kind, { claude, codex, agy, gemini, vibe }[kind], executable, process.cwd(), name || undefined, resume ? nativeSessionId.parse(resume) : undefined, { replace, expectedMachine }).catch(() => {
  if (kind === 'claude') console.error('Check Claude Code auth status and stream-json CLI compatibility on the launch host.');
  console.error('Native harness could not start. Check installation, session identity and host enrollment.'); process.exitCode = 1;
});
