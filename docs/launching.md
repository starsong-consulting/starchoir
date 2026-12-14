# Launching sessions

Sessions you start in a terminal connect to the dashboard on their own. The
dashboard can also start sessions itself: new ones in a directory you choose,
ended ones resumed where they ran, and Pi sessions moved to another machine.
Sessions started this way run in tmux on the chosen machine, as the user who
enrolled it, and keep running when the coordinator stops.

## Turn on launching

Launching is off until you set `STARCHOIR_LAUNCH_SESSIONS=on` in the
coordinator's environment and restart it. Launching lets the dashboard start
processes on your machines, and through them run commands, so it is off by
default. Threads and the Dispatcher also need it.

Then make each machine able to launch:

- The machine is [enrolled](machines.md) and has tmux. Linux and macOS work;
  Windows does not.
- Something on the machine accepts launch requests: the coordinator itself on
  its own host, the [standalone launcher](#the-standalone-launcher), or a
  connected Pi session.
- The harness CLIs you want are installed and signed in for that user. See
  [harnesses](harnesses.md).

For launches on the coordinator host, enroll that host as a machine as well,
against the same origin the coordinator is configured with. The coordinator then
starts sessions there itself. Set `STARCHOIR_LOCAL_LAUNCH_SESSIONS=off` to
launch only on other machines, for example when the coordinator runs in a
container with nothing else installed.

A machine accepts launch and resume requests by default once it is connected.
Set `STARCHOIR_LAUNCH_SESSIONS=off` in an agent machine's environment to refuse
them there.

## The standalone launcher

`starchoir-launcher`, from the agent package, connects with the machine's
identity and accepts only requests to start or resume sessions, and to sign in
to providers. It needs no Pi and does not appear in the session list.

```sh
npm install -g @starsong/starchoir-agent
starchoir-launcher
```

It offers each harness whose CLI it finds:

| Harness | CLI | Override |
| --- | --- | --- |
| Claude Code | `claude` | `STARCHOIR_CLAUDE_BIN` |
| Codex | `codex` | `STARCHOIR_CODEX_BIN` |
| Gemini CLI | `gemini` | `STARCHOIR_GEMINI_BIN` |
| Mistral Vibe | `vibe-acp` | `STARCHOIR_VIBE_BIN` |
| Antigravity | `agy` | `STARCHOIR_AGY_BIN` |
| Pi | `pi` | `STARCHOIR_PI_EXECUTABLE` |

It looks in the absolute directories on its `PATH`, then next to the Node.js it
runs on, then in `~/.local/bin`. An override takes an absolute path to an
executable, for example to choose one of several installations, and replaces the
search for that harness. Pi is always listed; launching it fails if `pi` cannot be
found. Restart the launcher after you install or remove a CLI.

The coordinator and connected Pi sessions find CLIs the same way. To keep the
launcher running, use the [service template](service.md#launcher-on-agent-machines).

## Start a session

Allow at least five seconds between dashboard launches. The coordinator accepts
at most 25 in a rolling three-minute window. If it rejects a launch because of
this limit, wait before trying again.

Select **New session** beside the sidebar search. The form asks for:

- **Start on**: the coordinator host or a connected machine.
- **Harness**: Pi, or one of the native harnesses that machine offers.
- **Working directory**: an absolute path, `~` or `~/path`, resolved on that
  machine. The form checks that it exists when you leave the field, and offers
  to create missing directories after you confirm. **Recent paths** lists the
  last ten directories you launched in.
- **Session name**, **Label** and **Workspace**, all optional.

![The New session dialog with the harness list open](assets/screens/new-session.webp)
Starting a session on build-server. The harness list shows the CLIs found on that machine.

**Start in tmux** sends the request. The new conversation appears at the top of
the session list, marked New, as soon as it connects. A successful launch means
that tmux started the process. A harness that needs a login or a trust prompt
can still be waiting in its terminal. The dashboard shows the tmux
session name, so you can attach with `tmux attach -t <name>`.

Session templates save a machine, directory, name and label for reuse; pick one
under **Session template** at the top of the form. Choosing a template only fills
in the form.

Starchoir never retries a launch request. If the response is lost, check tmux on
that machine before starting another session.

## Resume an ended session

An ended or offline conversation offers **Resume now** above its composer when
its machine can launch. Starchoir starts the same harness with the same
conversation in its original directory: Pi with `--session`, Claude Code with
`--resume`, and the native resume of Codex, Gemini CLI, Mistral Vibe and Antigravity.
Vibe can resume a conversation once it has saved the first turn.
Check that the original process has exited first; offline can also mean the
network dropped. When the machine cannot launch, **More info** shows the
command to resume it by hand.

## Move a Pi session to another machine

**Session details > Move session** copies an idle Pi session, with the workspace files
you select, to a new directory on another machine and starts it there. You
prepare the move, review a preview that lists the files and any that are skipped
(symbolic links, `node_modules`, `.venv`, caches), then start it. You can also
move only the conversation history.

The original session and its files stay as they were. End the original once the
copy runs. Credentials, global Pi settings and browser drafts are not copied.
Both machines need a connected Pi session with content sharing on.

## Resource limits

On Linux with a systemd user manager, each launched session runs in its own systemd
scope in `starchoir-agents.slice`. The session and everything it starts (builds,
tests, browsers) can use at most 80% of the machine's CPU and memory, so a runaway
process slows the machine but does not take the coordinator or other sessions down
with it. `STARCHOIR_AGENT_SHARE` changes the percentage and `STARCHOIR_AGENT_LIMITS=off`
turns the limit off. Machines without `systemd-run` launch without a limit.

## What launching can and cannot do

The dashboard chooses a machine, a directory, a harness and a few names. It never
sends shell commands, executable paths or other arguments. Tools that run in a
launched session use that machine user's permissions, and harness configuration
and project files in the chosen directory can run code under the harness's own
trust rules, so the chosen directory provides no sandbox. See the
[security model](security.md).
